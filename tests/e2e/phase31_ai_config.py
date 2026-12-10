"""Phase 31: P1-3A1-3 AI provider configuration UI.

Uses local Vite servers, the Mock Supabase auth/REST server from
phase1_fixes.py, and Playwright ``context.route`` for the isolated UI cases.
The final bridge case runs the real A1-2 Pages Functions through Vite's dev
bridge without intercepting ``/api/ai/**``. No real Supabase or AI provider is
called.
"""

import json
import re
import sys
import threading
import time
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))

from phase1_fixes import (  # noqa: E402
    MockHandler,
    QuietServer,
    STATE,
    free_port,
    login,
    new_page,
    reset_state,
    start_vite,
    stop_process,
    valid_project,
    wait_app,
)

AI_USER = "ai-user"
AI_TOKEN = f"token-{AI_USER}"
AI_SECRET = "sk-e2e-secret-1234"
AI_SECRET_2 = "sk-e2e-replacement-9876"
AI_BRIDGE_USER = "11111111-1111-4111-8111-111111111111"
AI_PATTERN = re.compile(r".*/api/ai/.*")
KEYRING = json.dumps({"v1": "AwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwM="})


class AiStoreHandler(MockHandler):
    """Mock Supabase REST only; the AI Functions themselves run for real."""

    ai_rows: list[dict] = []

    @classmethod
    def reset_ai_rows(cls):
        cls.ai_rows = []

    def _ai_matches(self, row: dict) -> bool:
        query = parse_qs(urlsplit(self.path).query)
        for key in ("user_id", "id", "is_default", "enabled", "provider_config_id"):
            values = query.get(key)
            if not values:
                continue
            expression = values[-1]
            if not expression.startswith("eq."):
                continue
            expected = expression[3:]
            actual = row.get(key)
            if isinstance(actual, bool):
                actual = "true" if actual else "false"
            if str(actual) != expected:
                return False
        return True

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == "/rest/v1/ai_provider_configs":
            self._send(200, [dict(row) for row in self.ai_rows if self._ai_matches(row)])
            return
        if path in ("/rest/v1/ai_usage_events", "/rest/v1/ai_usage_daily", "/rest/v1/ai_usage_rollup_days"):
            self._send(200, [])
            return
        super().do_GET()

    def do_POST(self):
        path = urlsplit(self.path).path
        if path != "/rest/v1/ai_provider_configs":
            super().do_POST()
            return
        length = int(self.headers.get("Content-Length", "0"))
        payload = json.loads(self.rfile.read(length).decode("utf-8")) if length else []
        inserted = []
        now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        for item in payload if isinstance(payload, list) else [payload]:
            row = {
                "last_test_status": "untested",
                "last_test_at": None,
                "last_test_error": None,
                "last_test_latency_ms": None,
                "created_at": now,
                "updated_at": now,
                "key_updated_at": now,
            }
            row.update(item)
            self.ai_rows.append(row)
            inserted.append(dict(row))
        self._send(201, inserted)

    def do_PATCH(self):
        path = urlsplit(self.path).path
        if path != "/rest/v1/ai_provider_configs":
            self._send(405, {"message": "PATCH not mocked"})
            return
        length = int(self.headers.get("Content-Length", "0"))
        patch = json.loads(self.rfile.read(length).decode("utf-8")) if length else {}
        updated = []
        for row in self.ai_rows:
            if not self._ai_matches(row):
                continue
            row.update(patch)
            row["updated_at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
            updated.append(dict(row))
        self._send(200, updated)

    def do_DELETE(self):
        path = urlsplit(self.path).path
        if path != "/rest/v1/ai_provider_configs":
            self._send(405, {"message": "DELETE not mocked"})
            return
        self.ai_rows[:] = [row for row in self.ai_rows if not self._ai_matches(row)]
        self._send(204)



def config(
    cid: str,
    name: str,
    *,
    is_default: bool = False,
    last_test_status: str = "untested",
    key_last4: str = "1234",
) -> dict:
    return {
        "id": cid,
        "userId": AI_USER,
        "name": name,
        "protocol": "openai_compatible",
        "baseUrl": "https://api.example.com/v1",
        "defaultModelId": "deepseek-chat",
        "isDefault": is_default,
        "enabled": True,
        "lastTestStatus": last_test_status,
        "lastTestAt": "2026-12-09T08:00:00.000Z" if last_test_status != "untested" else None,
        "lastTestError": None,
        "lastTestLatencyMs": 120 if last_test_status == "ok" else None,
        "hasKey": True,
        "keyLast4": key_last4,
        "keyUpdatedAt": "2026-12-09T08:00:00.000Z",
        "createdAt": "2026-12-09T08:00:00.000Z",
        "updatedAt": "2026-12-09T08:00:00.000Z",
    }


def ai_state(configs: list | None = None) -> dict:
    return {
        "configs": list(configs or []),
        "calls": [],
        "responses": [],
        "list_status": 200,
        "create_status": 201,
        "create_error": "新增服务失败",
        "test_status": 200,
        "test_body": {"ok": True, "status": "ok", "latencyMs": 42, "modelCount": 3},
        "models_status": 200,
        "models_error": "模型服务暂不可用",
        "delete_failures": 0,
        "bad_token": False,
    }


def json_route(route, status: int, payload: dict, state: dict) -> None:
    body = json.dumps(payload, ensure_ascii=False)
    state["responses"].append(body)
    route.fulfill(status=status, content_type="application/json", body=body)


def install_ai_mock(context, state: dict) -> None:
    def handle(route, request):
        path = urlsplit(request.url).path
        method = request.method
        auth = request.headers.get("authorization") or ""
        try:
            body = request.post_data_json or {}
        except Exception:
            body = {}
        state["calls"].append({"method": method, "path": path, "body": body, "auth": auth})

        expected = f"Bearer {AI_TOKEN}"
        if state["bad_token"] or auth != expected:
            json_route(route, 401, {"error": "登录状态已失效", "code": "invalid_token"}, state)
            return

        if path == "/api/ai/configs" and method == "GET":
            if state["list_status"] != 200:
                json_route(route, state["list_status"], {"error": "配置列表加载失败", "code": "list_failed"}, state)
                return
            json_route(route, 200, {"configs": state["configs"]}, state)
            return

        if path == "/api/ai/configs" and method == "POST":
            if state["create_status"] >= 400:
                json_route(route, state["create_status"], {"error": state["create_error"], "code": "create_failed"}, state)
                return
            item = config("cfg-created", body.get("name", "未命名"), is_default=bool(body.get("isDefault")))
            item.update({
                "baseUrl": body.get("baseUrl", item["baseUrl"]),
                "defaultModelId": body.get("defaultModelId", ""),
                "enabled": body.get("enabled", True),
            })
            state["configs"].append(item)
            json_route(route, 201, {"config": item}, state)
            return

        match = re.fullmatch(r"/api/ai/configs/([^/]+)(?:/(default|test|models))?", path)
        if not match:
            json_route(route, 404, {"error": "未知 AI 路由", "code": "not_found"}, state)
            return
        cid, action = match.group(1), match.group(2)
        item = next((cfg for cfg in state["configs"] if cfg["id"] == cid), None)
        if item is None:
            json_route(route, 404, {"error": "AI 服务不存在", "code": "not_found"}, state)
            return

        if not action and method == "PATCH":
            for field in ("name", "baseUrl", "defaultModelId", "enabled"):
                if field in body:
                    item[field] = body[field]
            if body.get("apiKey"):
                item["keyLast4"] = str(body["apiKey"])[-4:]
            json_route(route, 200, {"config": item}, state)
            return

        if not action and method == "DELETE":
            if state["delete_failures"] > 0:
                state["delete_failures"] -= 1
                json_route(route, 503, {"error": "删除暂时失败", "code": "delete_failed"}, state)
                return
            state["configs"] = [cfg for cfg in state["configs"] if cfg["id"] != cid]
            json_route(route, 200, {"deleted": True, "defaultConfigId": None}, state)
            return

        if action == "default" and method == "POST":
            for cfg in state["configs"]:
                cfg["isDefault"] = cfg["id"] == cid
            json_route(route, 200, {"config": item}, state)
            return

        if action == "test" and method == "POST":
            if state["test_status"] != 200:
                json_route(route, state["test_status"], {"error": "连接测试失败", "code": "test_failed"}, state)
                return
            result = dict(state["test_body"])
            item["lastTestStatus"] = result.get("status", "untested")
            item["lastTestLatencyMs"] = result.get("latencyMs")
            json_route(route, 200, result, state)
            return

        if action == "models" and method == "GET":
            if state["models_status"] != 200:
                json_route(route, state["models_status"], {"error": state["models_error"], "code": "models_failed"}, state)
                return
            json_route(route, 200, {
                "models": [{"id": "deepseek-chat", "name": "DeepSeek Chat"}, {"id": "deepseek-reasoner"}],
            }, state)
            return

        json_route(route, 405, {"error": "方法不允许", "code": "method_not_allowed"}, state)

    context.route(AI_PATTERN, handle)


def seed_cloud(projects=None):
    reset_state()
    STATE["data"][AI_USER] = projects or [valid_project("ai-project", "AI 配置测试项目")]


def goto_ai(page, cloud_url):
    page.goto(f"{cloud_url}/#ai", wait_until="domcontentloaded")
    wait_app(page)


def login_and_settings(page, cloud_url):
    seed_cloud()
    goto_ai(page, cloud_url)
    login(page, f"{AI_USER}@test.com")
    page.locator('[data-ai-tab="services"]').click()
    panel = page.locator('[data-ai-page]')
    panel.wait_for(timeout=10000)
    return panel


def open_add(page, panel):
    panel.locator('[data-ai-action="add"]').first.click()
    modal = page.locator("[data-ai-service-modal]")
    modal.wait_for(timeout=5000)
    return modal


def fill_create_form(page, modal, *, name="我的 DeepSeek", model="deepseek-chat", make_default=True):
    modal.locator("[data-ai-config-name]").fill(name)
    modal.locator("[data-ai-base-url]").fill("https://api.example.com/v1")
    modal.locator("[data-ai-key-input]").fill(AI_SECRET)
    modal.locator("[data-ai-model-input]").fill(model)
    if make_default:
        modal.locator(".check-row").filter(has_text="设为默认服务").locator("input").check()


def assert_no_secret(page):
    html = page.content()
    assert AI_SECRET not in html, "API key leaked into the DOM"
    assert AI_SECRET_2 not in html, "replacement key leaked into the DOM"
    storage = page.evaluate("""() => {
      const out = {}
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i); out['local:' + k] = localStorage.getItem(k)
      }
      for (let i = 0; i < sessionStorage.length; i++) {
        const k = sessionStorage.key(i); out['session:' + k] = sessionStorage.getItem(k)
      }
      return JSON.stringify(out)
    }""")
    assert AI_SECRET not in storage and AI_SECRET_2 not in storage, "API key leaked into browser storage"


def assert_checkbox_layout(modal, width):
    labels = modal.locator(".ai-check-row .check-row")
    assert labels.count() == 1 or labels.count() == 2
    boxes = [labels.nth(index).bounding_box() for index in range(labels.count())]
    assert all(box is not None for box in boxes)
    for box in boxes:
        assert box["x"] >= -1 and box["x"] + box["width"] <= width + 1, (width, box)
    if labels.count() == 2 and width >= 360:
        assert abs(boxes[0]["y"] - boxes[1]["y"]) < 1, (width, boxes)
    if labels.count() == 2 and width <= 359:
        assert abs(boxes[0]["y"] - boxes[1]["y"]) < 1 or boxes[1]["y"] >= boxes[0]["y"] + boxes[0]["height"], boxes


def test_local_mode_requires_login(browser, url):
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    calls = []
    context.route(AI_PATTERN, lambda route, request: (calls.append(request.url), route.fulfill(status=500, body="{}")))
    try:
        page.goto(f"{url}/#ai", wait_until="domcontentloaded")
        wait_app(page)
        page.locator(".ai-demo-badge").first.wait_for(timeout=10000)
        assert "演示数据" in page.locator(".ai-page").inner_text()
        page.get_by_role("button", name="登录账号").first.click()
        page.wait_for_selector("text=登录 PlanFlow", timeout=5000)
        assert calls == [], calls
        assert not errors, errors
        print("PASS local AI demo is explicit, read-only and makes no AI calls")
    finally:
        context.close()


def test_create_with_manual_model_and_key_protection(browser, cloud_url):
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    state = ai_state()
    install_ai_mock(context, state)
    try:
        panel = login_and_settings(page, cloud_url)
        panel.locator('[data-ai-state="empty"]').wait_for(timeout=10000)
        assert "还没有 AI 服务" in panel.inner_text()

        modal = open_add(page, panel)
        assert page.evaluate("document.activeElement?.hasAttribute('data-ai-config-name')") is True
        assert modal.locator("[data-ai-model-input]").get_attribute("placeholder") == "例如：deepseek-chat"
        assert_checkbox_layout(modal, 1440)
        fill_create_form(page, modal)
        modal.locator('[data-ai-action="save"]').click()
        modal.wait_for(state="detached", timeout=10000)

        card = panel.locator('[data-ai-config-id="cfg-created"]')
        card.wait_for(timeout=10000)
        text = card.inner_text()
        assert "我的 DeepSeek" in text
        assert "deepseek-chat" in text
        assert "•••• 1234" in text
        assert "默认" in text
        assert card.get_attribute("data-ai-default") == "true"

        create = next(call for call in state["calls"] if call["method"] == "POST" and call["path"] == "/api/ai/configs")
        assert create["auth"] == f"Bearer {AI_TOKEN}"
        assert create["body"]["protocol"] == "openai_compatible"
        assert create["body"]["apiKey"] == AI_SECRET
        assert create["body"]["defaultModelId"] == "deepseek-chat"
        assert create["body"]["isDefault"] is True
        assert_no_secret(page)
        for response in state["responses"]:
            assert AI_SECRET not in response and AI_SECRET_2 not in response
        ai_console_errors = [item for item in console_errors if "/api/ai/" in item]
        assert not ai_console_errors, ai_console_errors
        assert not errors, errors
        print("PASS manual model creation, default flag and API key protection")
    finally:
        context.close()


def test_edit_blank_key_and_model_list(browser, cloud_url):
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    state = ai_state([config("cfg-edit", "原服务", key_last4="1234")])
    install_ai_mock(context, state)
    try:
        panel = login_and_settings(page, cloud_url)
        card = panel.locator('[data-ai-config-id="cfg-edit"]')
        card.wait_for(timeout=10000)
        assert "•••• 1234" in card.inner_text()

        card.locator('[data-ai-action="edit"]').click()
        modal = page.locator("[data-ai-service-modal]")
        modal.wait_for(timeout=5000)
        key_input = modal.locator("[data-ai-key-input]")
        assert key_input.input_value() == ""
        assert key_input.get_attribute("placeholder") == "留空不修改已保存的 Key"
        assert "不会回显明文" in modal.inner_text()

        modal.locator('[data-ai-action="models"]').click()
        modal.locator('[data-ai-model-option="deepseek-reasoner"]').wait_for(timeout=5000)
        modal.locator('[data-ai-model-option="deepseek-reasoner"]').click()
        assert modal.locator("[data-ai-model-input]").input_value() == "deepseek-reasoner"
        modal.locator("[data-ai-config-name]").fill("改名服务")
        modal.locator('[data-ai-action="save"]').click()
        modal.wait_for(state="detached", timeout=10000)

        card = panel.locator('[data-ai-config-id="cfg-edit"]')
        card.wait_for(timeout=10000)
        assert "改名服务" in card.inner_text()
        assert "deepseek-reasoner" in card.inner_text()
        assert "•••• 1234" in card.inner_text()
        patch = next(call for call in state["calls"] if call["method"] == "PATCH")
        assert patch["path"] == "/api/ai/configs/cfg-edit"
        assert patch["body"]["defaultModelId"] == "deepseek-reasoner"
        assert "apiKey" not in patch["body"], "blank key must not overwrite the saved key"
        assert_no_secret(page)

        card.locator('[data-ai-action="edit"]').click()
        modal = page.locator("[data-ai-service-modal]")
        modal.wait_for(timeout=5000)
        modal.locator("[data-ai-key-input]").fill(AI_SECRET_2)
        modal.locator('[data-ai-action="save"]').click()
        modal.wait_for(state="detached", timeout=10000)
        card.wait_for(timeout=8000)
        assert "•••• 9876" in card.inner_text()
        patches = [call for call in state["calls"] if call["method"] == "PATCH"]
        assert patches[-1]["body"]["apiKey"] == AI_SECRET_2
        assert_no_secret(page)
        for response in state["responses"]:
            assert AI_SECRET not in response and AI_SECRET_2 not in response
        assert not errors, errors
        print("PASS editing leaves the key blank, fetches models and replaces key only when typed")
    finally:
        context.close()


def test_model_failure_still_allows_manual_save(browser, cloud_url):
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    state = ai_state([config("cfg-model-fail", "模型失败服务")])
    state["models_status"] = 503
    install_ai_mock(context, state)
    try:
        panel = login_and_settings(page, cloud_url)
        card = panel.locator('[data-ai-config-id="cfg-model-fail"]')
        card.wait_for(timeout=10000)
        card.locator('[data-ai-action="edit"]').click()
        modal = page.locator("[data-ai-service-modal]")
        modal.wait_for(timeout=5000)
        modal.locator('[data-ai-action="models"]').click()
        modal.locator(".ai-inline-error").wait_for(timeout=5000)
        assert "模型服务暂不可用" in modal.locator(".ai-inline-error").inner_text()
        modal.locator("[data-ai-model-input]").fill("manual-model-7b")
        modal.locator('[data-ai-action="save"]').click()
        modal.wait_for(state="detached", timeout=10000)
        assert "manual-model-7b" in panel.locator('[data-ai-config-id="cfg-model-fail"]').inner_text()
        patch = next(call for call in state["calls"] if call["method"] == "PATCH")
        assert patch["body"]["defaultModelId"] == "manual-model-7b"
        assert not errors, errors
        print("PASS model-list failure shows an inline error and manual model save still works")
    finally:
        context.close()


def test_test_connection_default_and_delete(browser, cloud_url):
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    state = ai_state([
        config("cfg-a", "服务 A", is_default=True, last_test_status="ok"),
        config("cfg-b", "服务 B", key_last4="9999"),
    ])
    install_ai_mock(context, state)
    try:
        panel = login_and_settings(page, cloud_url)
        card_b = panel.locator('[data-ai-config-id="cfg-b"]')
        card_b.wait_for(timeout=10000)

        card_b.locator('[data-ai-action="test"]').click()
        page.wait_for_selector(".toast:has-text('连接成功')", timeout=5000)
        page.wait_for_selector('[data-ai-config-id="cfg-b"] [data-ai-test-status="ok"]', timeout=5000)
        assert "连接正常" in card_b.inner_text()

        card_b.locator('[data-ai-action="default"]').click()
        page.wait_for_selector('.ai-service-card[data-ai-config-id="cfg-b"][data-ai-default="true"]', timeout=8000)
        assert panel.locator('[data-ai-config-id="cfg-a"]').get_attribute("data-ai-default") == "false"

        # Cancel keeps the config.
        panel.locator('[data-ai-config-id="cfg-a"] [data-ai-action="delete"]').click()
        dialog = page.locator(".modal")
        dialog.wait_for(timeout=5000)
        assert "服务 A" in dialog.inner_text()
        dialog.get_by_role("button", name="取消").click()
        dialog.wait_for(state="detached", timeout=5000)
        assert panel.locator('[data-ai-config-id="cfg-a"]').count() == 1

        # First delete fails with a structured error; retry succeeds.
        state["delete_failures"] = 1
        panel.locator('[data-ai-config-id="cfg-a"] [data-ai-action="delete"]').click()
        dialog = page.locator(".modal")
        dialog.locator('[data-ai-action="confirm-delete"]').click()
        dialog.locator("[data-ai-delete-error]").wait_for(timeout=5000)
        assert "删除暂时失败" in dialog.locator("[data-ai-delete-error]").inner_text()
        assert panel.locator('[data-ai-config-id="cfg-a"]').count() == 1
        dialog.locator('[data-ai-action="confirm-delete"]').click()
        dialog.wait_for(state="detached", timeout=8000)
        panel.locator('[data-ai-config-id="cfg-a"]').wait_for(state="detached", timeout=8000)
        assert panel.locator('[data-ai-config-id="cfg-b"]').count() == 1
        assert not errors, errors
        print("PASS test connection, default switch, delete cancel/failure/retry")
    finally:
        context.close()


def test_api_error_states(browser, cloud_url):
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    state = ai_state([config("cfg-err", "错误服务")])
    state["list_status"] = 429
    install_ai_mock(context, state)
    try:
        seed_cloud()
        goto_ai(page, cloud_url)
        login(page, f"{AI_USER}@test.com")
        page.locator('[data-ai-tab="services"]').click()
        panel = page.locator('[data-ai-page]')
        panel.locator(".ai-demo-notice").wait_for(timeout=10000)
        assert "配置列表加载失败" in panel.locator(".ai-demo-notice").inner_text()
        state["list_status"] = 200
        page.locator(".page-actions .secondary-btn").first.click()
        panel.locator('[data-ai-config-id="cfg-err"]').wait_for(timeout=10000)
        assert panel.locator(".ai-demo-notice").count() == 0

        # Create failure keeps the form open and never echoes the key.
        state["create_status"] = 429
        state["create_error"] = "请求过于频繁，请稍后再试"
        modal = open_add(page, panel)
        fill_create_form(page, modal, name="限流服务", make_default=False)
        modal.locator('[data-ai-action="save"]').click()
        modal.locator("[data-ai-form-error]").wait_for(timeout=5000)
        assert "请求过于频繁" in modal.locator("[data-ai-form-error]").inner_text()
        assert AI_SECRET not in modal.inner_text()
        assert modal.locator("[data-ai-key-input]").input_value() == AI_SECRET
        page.locator(".modal [data-modal-close]").click()
        modal.wait_for(state="detached", timeout=5000)

        # Test-connection failure is shown in the panel, not in the key UI.
        state["test_status"] = 503
        page.locator('[data-ai-config-id="cfg-err"] [data-ai-action="test"]').click()
        panel.locator("[data-ai-action-error]").wait_for(timeout=5000)
        assert "连接测试失败" in panel.locator("[data-ai-action-error]").inner_text()
        assert_no_secret(page)
        assert not errors, errors
        print("PASS list/create/test structured errors without key leakage")
    finally:
        context.close()


def test_expired_token_requires_relogin(browser, cloud_url):
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    state = ai_state()
    state["bad_token"] = True
    install_ai_mock(context, state)
    try:
        panel = login_and_settings(page, cloud_url)
        panel.locator('[data-ai-state="login"]').wait_for(timeout=10000)
        assert "登录状态已失效" in panel.inner_text()
        state["bad_token"] = False
        panel.get_by_role("button", name="重试").click()
        panel.locator('[data-ai-state="empty"]').wait_for(timeout=8000)
        assert panel.locator(".ai-settings").get_by_role("button", name="登录账号").count() == 0
        assert not errors, errors
        print("PASS expired token shows relogin state and retry recovers")
    finally:
        context.close()


def test_modal_keyboard_and_backdrop(browser, cloud_url):
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    state = ai_state()
    install_ai_mock(context, state)
    try:
        panel = login_and_settings(page, cloud_url)
        panel.locator('[data-ai-state="empty"]').wait_for(timeout=10000)
        modal = open_add(page, panel)
        page.keyboard.press("Escape")
        modal.wait_for(state="detached", timeout=5000)
        assert page.locator(".modal").count() == 0
        assert page.evaluate("document.activeElement?.hasAttribute('data-ai-action')") is True

        modal = open_add(page, panel)
        page.locator(".modal [data-modal-close]").click()
        modal.wait_for(state="detached", timeout=5000)

        modal = open_add(page, panel)
        page.locator(".modal-backdrop").click(position={"x": 4, "y": 4})
        modal.wait_for(state="detached", timeout=5000)
        assert not errors, errors
        print("PASS add-service modal closes by Escape, close button and backdrop with focus restored")
    finally:
        context.close()


def assert_panel_fits(page, panel, width):
    box = panel.bounding_box()
    assert box is not None
    assert box["x"] >= -1 and box["x"] + box["width"] <= width + 1, (width, box)
    modal_box = page.locator(".modal").bounding_box()
    assert modal_box is not None
    assert modal_box["x"] >= -1 and modal_box["x"] + modal_box["width"] <= width + 1, (width, modal_box)
    overflow = page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
    assert overflow <= 1, (width, overflow)


def responsive_check(browser, cloud_url, width, height):
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    page.set_viewport_size({"width": width, "height": height})
    state = ai_state([config("cfg-mobile", "移动服务", is_default=True, last_test_status="ok")])
    install_ai_mock(context, state)
    try:
        seed_cloud()
        page.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page)
        if width <= 767:
            page.locator('.mobile-bottom-nav [data-page="more"]').click()
            page.locator('.mobile-account-panel').get_by_role("button", name="登录", exact=True).click()
            page.wait_for_selector("text=登录 PlanFlow", timeout=8000)
            page.locator("input[type=email]").fill(f"{AI_USER}@test.com")
            page.locator("input[type=password]").fill("password1")
            page.locator(".modal").get_by_role("button", name="登录", exact=True).click()
            page.wait_for_selector("text=登录 PlanFlow", state="detached", timeout=10000)
            page.locator('.mobile-more-list [data-page="ai"]').click()
        else:
            login(page, f"{AI_USER}@test.com")
            page.locator('.sidebar .nav-item[data-nav="AI 管理"]').click()
        page.locator('[data-ai-tab="services"]').click()
        panel = page.locator('[data-ai-page]')
        panel.wait_for(timeout=10000)
        card = panel.locator('[data-ai-config-id="cfg-mobile"]')
        card.wait_for(timeout=10000)
        assert "移动服务" in panel.inner_text()
        assert "•••• 1234" in card.inner_text()
        card.locator('[data-ai-action="edit"]').click()
        page.locator("[data-ai-service-modal]").wait_for(timeout=5000)
        assert_panel_fits(page, panel, width)
        page.keyboard.press("Escape")
        page.locator("[data-ai-service-modal]").wait_for(state="detached", timeout=5000)
        modal = open_add(page, panel)
        assert_checkbox_layout(modal, width)
        page.keyboard.press("Escape")
        page.locator("[data-ai-service-modal]").wait_for(state="detached", timeout=5000)
        assert not errors, errors
        print(f"PASS AI settings responsive layout at {width}x{height}")
    finally:
        context.close()


def test_configs_cache_reentry_and_auth_clear(browser, cloud_url):
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    state = ai_state([config("cfg-cache", "缓存服务", is_default=True, last_test_status="ok")])
    install_ai_mock(context, state)
    try:
        panel = login_and_settings(page, cloud_url)
        panel.locator('[data-ai-config-id="cfg-cache"]').wait_for(timeout=10000)
        gets_before = len([call for call in state["calls"] if call["method"] == "GET" and call["path"] == "/api/ai/configs"])

        page.locator('.sidebar .nav-item[data-nav="总览"]').click()
        page.wait_for_selector(".welcome-row", timeout=8000)
        page.locator('.sidebar .nav-item[data-nav="AI 管理"]').click()
        page.wait_for_selector("[data-ai-page]", timeout=8000)
        page.locator('[data-ai-tab="services"]').click()
        cached_card = page.locator('[data-ai-config-id="cfg-cache"]')
        cached_card.wait_for(timeout=2500)
        page.wait_for_timeout(700)
        gets_after = len([call for call in state["calls"] if call["method"] == "GET" and call["path"] == "/api/ai/configs"])
        assert gets_after > gets_before, (gets_before, gets_after)

        state["bad_token"] = True
        page.locator('.sidebar .nav-item[data-nav="总览"]').click()
        page.wait_for_selector(".welcome-row", timeout=8000)
        page.locator('.sidebar .nav-item[data-nav="AI 管理"]').click()
        page.wait_for_selector("[data-ai-page]", timeout=8000)
        page.locator('[data-ai-tab="services"]').click()
        page.wait_for_selector('[data-ai-state="login"]', timeout=8000)
        assert "登录状态已失效" in page.locator('[data-ai-state="login"]').inner_text()
        assert page.locator('[data-ai-config-id="cfg-cache"]').count() == 0
        state["bad_token"] = False
        assert not errors, errors
        print("PASS AI management configs are cached on re-entry, refreshed, and cleared on auth failure")
    finally:
        context.close()


def test_missing_service_role_is_not_404(browser, cloud_url):
    """The real Functions bridge must report missing server config as 503."""
    errors, console_errors = [], []
    AiStoreHandler.reset_ai_rows()
    reset_state()
    STATE["data"][AI_BRIDGE_USER] = [valid_project("missing-config-project", "缺少服务端配置")]
    context, page = new_page(browser, errors, console_errors)
    records = []

    def capture(response):
        if "/api/ai/" in response.url:
            try:
                body = response.text()
            except Exception:
                body = ""
            records.append({
                "status": response.status,
                "method": response.request.method,
                "path": urlsplit(response.url).path,
                "body": body,
            })

    page.on("response", capture)
    try:
        page.goto(f"{cloud_url}/#ai", wait_until="domcontentloaded")
        wait_app(page)
        login(page, f"{AI_BRIDGE_USER}@test.com")
        page.locator('[data-ai-tab="services"]').click()
        panel = page.locator('[data-ai-page]')
        panel.locator(".ai-demo-notice").wait_for(timeout=15000)
        error = panel.locator(".ai-demo-notice")
        assert "AI 服务端配置不完整" in error.inner_text()
        assert "SUPABASE_SERVICE_ROLE_KEY" not in error.inner_text()
        assert panel.get_by_text("还没有 AI 服务").count() == 0
        assert records, "no AI request observed"
        assert all(item["status"] != 404 for item in records), records
        assert any(item["status"] == 503 and '"code":"missing_config"' in item["body"] for item in records), records
        assert not errors, errors
        print("PASS missing service role returns a friendly 503, never a 404 or empty state")
    finally:
        context.close()


def test_real_functions_bridge(browser, bridge_url):
    """No context.route: Vite's dev bridge must execute the real A1-2 Functions."""
    errors, console_errors = [], []
    AiStoreHandler.reset_ai_rows()
    reset_state()
    STATE["data"][AI_BRIDGE_USER] = [valid_project("bridge-project", "桥接测试项目")]
    context, page = new_page(browser, errors, console_errors)
    records = []

    def capture(response):
        if "/api/ai/" in response.url:
            try:
                body = response.text()
            except Exception:
                body = ""
            records.append({
                "status": response.status,
                "method": response.request.method,
                "path": urlsplit(response.url).path,
                "body": body,
            })

    page.on("response", capture)
    try:
        for asset in ("/src/main.tsx", "/src/lib/ai/configApi.ts"):
            source = page.request.get(f"{bridge_url}{asset}").text()
            assert "test-service-role" not in source
            assert "SUPABASE_SERVICE_ROLE_KEY" not in source
        page.goto(f"{bridge_url}/#ai", wait_until="domcontentloaded")
        wait_app(page)
        login(page, f"{AI_BRIDGE_USER}@test.com")
        page.locator('[data-ai-tab="services"]').click()
        panel = page.locator('[data-ai-page]')
        panel.locator('[data-ai-state="empty"]').wait_for(timeout=15000)

        modal = open_add(page, panel)
        fill_create_form(page, modal, name="真实桥接服务 A", model="bridge-model-1")
        modal.locator('[data-ai-action="save"]').click()
        modal.wait_for(state="detached", timeout=15000)
        card_a = panel.locator(".ai-service-card").filter(has_text="真实桥接服务 A")
        card_a.wait_for(timeout=15000)
        assert "•••• 1234" in card_a.inner_text()

        modal = open_add(page, panel)
        fill_create_form(page, modal, name="真实桥接服务 B", model="bridge-model-2", make_default=False)
        modal.locator('[data-ai-action="save"]').click()
        modal.wait_for(state="detached", timeout=15000)
        card_b = panel.locator(".ai-service-card").filter(has_text="真实桥接服务 B")
        card_b.wait_for(timeout=15000)

        card_a.locator('[data-ai-action="edit"]').click()
        modal = page.locator("[data-ai-service-modal]")
        modal.wait_for(timeout=10000)
        assert modal.locator("[data-ai-key-input]").input_value() == ""
        modal.locator("[data-ai-config-name]").fill("真实桥接服务 A2")
        modal.locator("[data-ai-model-input]").fill("bridge-model-1b")
        modal.locator('[data-ai-action="save"]').click()
        try:
            modal.wait_for(state="detached", timeout=15000)
        except Exception:
            print("BRIDGE RECORDS", json.dumps(records, ensure_ascii=False, indent=2))
            error = modal.locator("[data-ai-form-error]")
            print("BRIDGE FORM ERROR", error.inner_text() if error.count() else "none")
            raise
        card_a.wait_for(timeout=15000)

        card_b.locator('[data-ai-action="default"]').click()
        page.wait_for_selector(
            f'.ai-service-card[data-ai-config-id="{card_b.get_attribute("data-ai-config-id")}"][data-ai-default="true"]',
            timeout=15000,
        )

        card_a.locator('[data-ai-action="delete"]').click()
        dialog = page.locator(".modal")
        dialog.wait_for(timeout=10000)
        dialog.locator('[data-ai-action="confirm-delete"]').click()
        dialog.wait_for(state="detached", timeout=15000)
        card_a.wait_for(state="detached", timeout=15000)
        assert panel.locator(".ai-service-card").filter(has_text="真实桥接服务 B").count() == 1

        paths = [(item["method"], item["path"], item["status"]) for item in records]
        assert all(status < 400 for _, _, status in paths), paths
        assert ("GET", "/api/ai/configs", 200) in paths, paths
        assert ("POST", "/api/ai/configs", 201) in paths, paths
        assert any(method == "PATCH" and path.startswith("/api/ai/configs/") and status == 200 for method, path, status in paths), paths
        assert any(method == "POST" and path.endswith("/default") and status == 200 for method, path, status in paths), paths
        assert any(method == "DELETE" and path.startswith("/api/ai/configs/") and status == 200 for method, path, status in paths), paths

        assert len(AiStoreHandler.ai_rows) == 1
        encrypted = json.dumps(AiStoreHandler.ai_rows, ensure_ascii=False)
        assert AI_SECRET not in encrypted and AI_SECRET_2 not in encrypted
        assert AiStoreHandler.ai_rows[0]["api_key_last4"] == "1234"
        assert AiStoreHandler.ai_rows[0]["api_key_ciphertext"] != AI_SECRET
        for item in records:
            assert AI_SECRET not in item["body"] and AI_SECRET_2 not in item["body"]
        assert_no_secret(page)
        assert not errors, errors
        assert not [item for item in console_errors if "/api/ai/" in item]
        print("PASS real Pages Functions bridge: list/create/edit/default/delete without 404")
    finally:
        context.close()


def main():
    mock_port = free_port()
    server = QuietServer(("127.0.0.1", mock_port), AiStoreHandler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    port = free_port()
    cloud_port = free_port()
    bridge_port = free_port()
    local_proc = None
    cloud_proc = None
    bridge_proc = None
    try:
        local_proc = start_vite(port)
        cloud_proc = start_vite(cloud_port, {
            "VITE_SUPABASE_URL": f"http://127.0.0.1:{mock_port}",
            "VITE_SUPABASE_ANON_KEY": "test-anon-key",
            # Keep the missing-config case deterministic even if the developer
            # shell exports these server-only values.
            "SUPABASE_SERVICE_ROLE_KEY": "",
            "AI_CONFIG_KEYRING": "",
            "AI_CONFIG_ACTIVE_KEY_VERSION": "",
        })
        bridge_proc = start_vite(bridge_port, {
            "VITE_SUPABASE_URL": f"http://127.0.0.1:{mock_port}",
            "VITE_SUPABASE_ANON_KEY": "test-anon-key",
            "SUPABASE_URL": f"http://127.0.0.1:{mock_port}",
            "SUPABASE_ANON_KEY": "test-anon-key",
            "SUPABASE_SERVICE_ROLE_KEY": "test-service-role",
            "AI_CONFIG_KEYRING": KEYRING,
            "AI_CONFIG_ACTIVE_KEY_VERSION": "v1",
        })
        url = f"http://localhost:{port}"
        cloud_url = f"http://localhost:{cloud_port}"
        bridge_url = f"http://localhost:{bridge_port}"
        with sync_playwright() as playwright:
            try:
                browser = playwright.chromium.launch(channel="chrome", headless=True)
            except Exception:
                browser = playwright.chromium.launch(headless=True)
            try:
                test_local_mode_requires_login(browser, url)
                test_create_with_manual_model_and_key_protection(browser, cloud_url)
                test_edit_blank_key_and_model_list(browser, cloud_url)
                test_model_failure_still_allows_manual_save(browser, cloud_url)
                test_test_connection_default_and_delete(browser, cloud_url)
                test_api_error_states(browser, cloud_url)
                test_expired_token_requires_relogin(browser, cloud_url)
                test_modal_keyboard_and_backdrop(browser, cloud_url)
                responsive_check(browser, cloud_url, 1440, 900)
                responsive_check(browser, cloud_url, 390, 844)
                responsive_check(browser, cloud_url, 320, 700)
                test_configs_cache_reentry_and_auth_clear(browser, cloud_url)
                test_missing_service_role_is_not_404(browser, cloud_url)
                test_real_functions_bridge(browser, bridge_url)
            finally:
                browser.close()
        print("ALL PHASE 31 AI CONFIG UI TESTS PASSED")
    finally:
        if local_proc:
            stop_process(local_proc)
        if cloud_proc:
            stop_process(cloud_proc)
        if bridge_proc:
            stop_process(bridge_proc)
        server.shutdown()


if __name__ == "__main__":
    main()
