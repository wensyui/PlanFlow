"""Phase 34: P1-3 A3-2.6 AI read-only test workbench.

Runs the real frontend (Vite dev) against a Mock Supabase server and
Playwright-intercepted /api/ai/** responses. No real Supabase row is written
and no real AI provider is called.
"""

import json
import re
import sys
import threading
import time
from pathlib import Path
from urllib.parse import urlsplit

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

AI_PATTERN = re.compile(r".*/api/ai/.*")
USER_EMAIL = "ai-user@test.com"


def config_payload():
    return {
        "id": "cfg-1",
        "userId": "ai-user",
        "name": "Mock 服务",
        "protocol": "openai_compatible",
        "baseUrl": "https://api.example.com/v1",
        "defaultModelId": "mock-model",
        "isDefault": True,
        "enabled": True,
        "lastTestStatus": "ok",
        "lastTestAt": None,
        "lastTestError": None,
        "lastTestLatencyMs": None,
        "hasKey": True,
        "keyLast4": "1234",
        "keyUpdatedAt": "2026-12-01T00:00:00Z",
        "createdAt": "2026-12-01T00:00:00Z",
        "updatedAt": "2026-12-01T00:00:00Z",
    }


def json_route(route, payload, status=200):
    route.fulfill(
        status=status,
        content_type="application/json",
        body=json.dumps(payload, ensure_ascii=False),
    )


def install_ai_routes(context, state):
    def handle(route, request):
        path = urlsplit(request.url).path
        if path == "/api/ai/configs" and request.method == "GET":
            json_route(route, {"configs": [config_payload()]})
            return
        if path == "/api/ai/status" and request.method == "GET":
            json_route(route, {
                "chatEnabled": True,
                "protocols": ["openai_compatible"],
                "keyStorage": "encrypted",
                "requestId": "req-status",
            })
            return
        if path == "/api/ai/configs/cfg-1/models" and request.method == "GET":
            json_route(route, {"models": [{"id": "mock-model", "name": "Mock Model"}]})
            return
        if path == "/api/ai/chat" and request.method == "POST":
            state["chat_requests"].append(json.loads(request.post_data or "{}"))
            json_route(route, {
                "reply": "这是来自 Mock Provider 的只读回答。",
                "model": "mock-model",
                "finishReason": "stop",
                "usage": {
                    "inputTokens": 100,
                    "cachedInputTokens": 20,
                    "outputTokens": 50,
                    "totalTokens": 150,
                },
                "requestId": "req-e2e-chat-1",
                "readOnly": True,
                "usageRecorded": state.get("usage_recorded", True),
            })
            return
        json_route(route, {"error": "未知 AI 路由", "code": "not_found"}, 404)

    context.route(AI_PATTERN, handle)


def open_lab(page, url):
    page.goto(f"{url}/#ai-lab")
    wait_app(page)
    page.wait_for_selector(".ai-lab-page", timeout=15000)
    page.wait_for_selector("text=AI 测试工作台", timeout=8000)


def send_question(page, question):
    page.locator(".ai-lab-composer textarea").fill(question)
    page.locator(".ai-lab-composer button[type=submit]").click()
    page.wait_for_selector("text=这是来自 Mock Provider 的只读回答。", timeout=15000)


def assert_request_shape(state, expected_command):
    assert state["chat_requests"], "chat request was not captured"
    body = state["chat_requests"][-1]
    messages = body.get("messages") or []
    assert messages, "messages missing"
    assert all(message.get("role") in ("user", "assistant") for message in messages), messages
    assert not any(message.get("role") == "system" for message in messages), "client sent a system message"
    context = body.get("context") or {}
    assert context.get("version") == 1, context
    commands = [block.get("source") for block in context.get("commands") or []]
    assert expected_command in commands, commands
    serialized = json.dumps(context, ensure_ascii=False)
    for forbidden in ("description", "notes", "resources", "planflowMeta", "checkinRecords", "timeEntries"):
        assert forbidden not in serialized, forbidden
    assert "sk-" not in serialized
    return body, commands


def run_desktop(browser, url, state):
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    try:
        install_ai_routes(context, state)
        open_lab(page, url)
        login(page, USER_EMAIL)
        page.wait_for_selector(".ai-lab-page", timeout=15000)
        page.wait_for_selector("text=服务端已启用", timeout=10000)
        assert page.locator(".ai-lab-badge").inner_text().strip() == "只读"
        page.wait_for_selector("text=开始一次只读测试", timeout=8000)

        send_question(page, "帮我看看今天的任务")
        body, commands = assert_request_shape(state, "query_tasks")
        assert body["messages"][-1]["content"] == "帮我看看今天的任务"
        assert page.locator(".ai-lab-context").inner_text().find("query_tasks") >= 0
        assert page.locator(".ai-lab-meta").inner_text().find("150 tokens") >= 0
        assert page.locator(".ai-lab-message.user").count() == 1
        assert page.locator(".ai-lab-message.assistant").count() == 1

        state["usage_recorded"] = False
        send_question(page, "再说一次今天的任务")
        page.wait_for_selector("text=回答已生成，但用量记录暂不可用", timeout=10000)
        state["usage_recorded"] = True

        page.get_by_role("button", name="清空对话").click()
        page.wait_for_selector("text=开始一次只读测试", timeout=8000)
        assert page.locator(".ai-lab-message").count() == 0
        desktop_overflow = page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
        assert desktop_overflow <= 1, f"desktop horizontal overflow: {desktop_overflow}"

        assert not errors, errors
        relevant_console = [item for item in console_errors if "realtime/v1/websocket" not in item and "[PlanFlow sync]" not in item]
        assert not relevant_console, relevant_console
        print("PASS desktop AI lab renders, sends context, records usage UI and clears")
    finally:
        context.close()


def run_mobile(browser, url, state):
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    try:
        install_ai_routes(context, state)
        open_lab(page, url)
        login(page, USER_EMAIL)
        page.set_viewport_size({"width": 390, "height": 844})
        page.goto(f"{url}/#more")
        wait_app(page)
        page.wait_for_selector(".mobile-more-grid", timeout=10000)
        assert page.get_by_role("button", name=re.compile("AI 测试")).count() == 1
        page.get_by_role("button", name=re.compile("AI 测试")).click()
        page.wait_for_selector(".ai-lab-page", timeout=15000)
        page.wait_for_selector("text=服务端已启用", timeout=10000)

        overflow = page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
        assert overflow <= 1, f"horizontal overflow: {overflow}"
        font_size = page.locator(".ai-lab-composer textarea").evaluate(
            "element => getComputedStyle(element).fontSize"
        )
        assert font_size == "16px", font_size

        send_question(page, "查询项目进度")
        _, commands = assert_request_shape(state, "query_projects")
        assert "query_projects" in commands
        overflow_after = page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
        assert overflow_after <= 1, f"horizontal overflow after reply: {overflow_after}"

        page.set_viewport_size({"width": 320, "height": 720})
        page.wait_for_timeout(150)
        overflow_320 = page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
        assert overflow_320 <= 1, f"horizontal overflow at 320px: {overflow_320}"
        font_size_320 = page.locator(".ai-lab-composer textarea").evaluate(
            "element => getComputedStyle(element).fontSize"
        )
        assert font_size_320 == "16px", font_size_320

        assert not errors, errors
        relevant_console = [item for item in console_errors if "realtime/v1/websocket" not in item and "[PlanFlow sync]" not in item]
        assert not relevant_console, relevant_console
        print("PASS mobile 390px AI lab has no horizontal overflow and sends context")
    finally:
        context.close()


def main():
    mock_port = free_port()
    server = QuietServer(("127.0.0.1", mock_port), MockHandler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    port = free_port()
    proc = None
    try:
        reset_state()
        STATE["data"]["ai-user"] = [valid_project("lab-p1", "测试项目", "今天的测试任务")]
        proc = start_vite(port, {
            "VITE_SUPABASE_URL": f"http://127.0.0.1:{mock_port}",
            "VITE_SUPABASE_ANON_KEY": "test-anon-key",
            "VITE_AI_LAB_ENABLED": "true",
        })
        url = f"http://localhost:{port}"
        state = {"chat_requests": [], "usage_recorded": True}
        with sync_playwright() as playwright:
            try:
                browser = playwright.chromium.launch(channel="chrome", headless=True)
            except Exception:
                browser = playwright.chromium.launch(headless=True)
            try:
                run_desktop(browser, url, state)
                run_mobile(browser, url, state)
            finally:
                browser.close()
    finally:
        if proc is not None:
            stop_process(proc)
        server.shutdown()
    print("ALL PHASE 34 AI LAB TESTS PASSED")


if __name__ == "__main__":
    main()
