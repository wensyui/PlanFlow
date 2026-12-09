"""Phase 35: P1-3 A3-3 AI write candidates (preview/cancel/confirm).

Runs the real frontend against Mock Supabase and Playwright-intercepted
/api/ai/** responses. The server mutate gate is covered by Node tests; this
script verifies the client preview, confirmation, delete double-confirm and
the real updateProjects call in the browser. No real provider or deployment.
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
    expand_first_stage,
    free_port,
    login,
    new_page,
    open_project,
    reset_state,
    start_vite,
    stop_process,
    valid_project,
    wait_app,
)

AI_PATTERN = re.compile(r".*/api/ai/.*")
USER_EMAIL = "ai-user@test.com"
TASK_TITLE = "今天的测试任务"
NEW_TITLE = "AI 新任务"


def config_payload():
    return {
        "id": "cfg-1", "userId": "ai-user", "name": "Mock 服务", "protocol": "openai_compatible",
        "baseUrl": "https://api.example.com/v1", "defaultModelId": "mock-model", "isDefault": True,
        "enabled": True, "lastTestStatus": "ok", "lastTestAt": None, "lastTestError": None,
        "lastTestLatencyMs": None, "hasKey": True, "keyLast4": "1234",
        "keyUpdatedAt": "2026-12-01T00:00:00Z", "createdAt": "2026-12-01T00:00:00Z",
        "updatedAt": "2026-12-01T00:00:00Z",
    }


def json_route(route, payload, status=200):
    route.fulfill(status=status, content_type="application/json", body=json.dumps(payload, ensure_ascii=False))


def install_ai_routes(context, state):
    def handle(route, request):
        path = urlsplit(request.url).path
        if path == "/api/ai/configs" and request.method == "GET":
            json_route(route, {"configs": [config_payload()]})
            return
        if path == "/api/ai/status" and request.method == "GET":
            json_route(route, {
                "chatEnabled": True, "protocols": ["openai_compatible"],
                "keyStorage": "encrypted", "requestId": "req-status",
            })
            return
        if path == "/api/ai/configs/cfg-1/models" and request.method == "GET":
            json_route(route, {"models": [{"id": "mock-model", "name": "Mock Model"}]})
            return
        if path == "/api/ai/chat" and request.method == "POST":
            body = json.loads(request.post_data or "{}")
            state["chat_requests"].append(body)
            operation = state.get("operation")
            json_route(route, {
                "mode": "mutate",
                "operation": operation,
                "model": "mock-model",
                "finishReason": "stop",
                "usage": {"inputTokens": 100, "cachedInputTokens": 20, "outputTokens": 50, "totalTokens": 150},
                "requestId": f"req-mutate-{len(state['chat_requests'])}",
                "applied": False,
                "usageRecorded": state.get("usage_recorded", True),
            })
            return
        json_route(route, {"error": "未知 AI 路由", "code": "not_found"}, 404)

    context.route(AI_PATTERN, handle)


def open_lab(page, url):
    page.goto(f"{url}/#ai-lab")
    wait_app(page)
    page.wait_for_selector(".ai-lab-page", timeout=15000)


def open_write_mode(page):
    page.get_by_role("tab", name="写候选").click()
    page.wait_for_selector(".ai-lab-write-intro", timeout=8000)


def request_candidate(page, state, question, operation):
    state["operation"] = operation
    page.locator(".ai-lab-composer textarea").fill(question)
    page.get_by_role("button", name="生成候选").click()
    page.wait_for_selector(".ai-op-preview", timeout=15000)


def wait_cloud(predicate, timeout=10.0):
    deadline = time.time() + timeout
    while time.time() < deadline:
        if predicate(STATE["data"].get("ai-user") or []):
            return True
        time.sleep(0.15)
    return False


def has_task(title):
    return lambda projects: any(
        task.get("title") == title
        for project in projects
        for stage in project.get("stages") or []
        for task in stage.get("tasks") or []
    )


def run_desktop(browser, url, state):
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    try:
        install_ai_routes(context, state)
        open_lab(page, url)
        login(page, USER_EMAIL)
        page.wait_for_selector(".ai-lab-page", timeout=15000)
        page.wait_for_selector("text=服务端已启用", timeout=10000)

        open_write_mode(page)
        assert page.get_by_role("tab", name="只读").count() == 1

        create_operation = {
            "type": "create_task", "projectId": "lab-p1", "stageId": "lab-p1-s1",
            "title": NEW_TITLE, "priority": "high", "status": "todo",
        }
        state["usage_recorded"] = False
        request_candidate(page, state, "帮我创建一个标题为 AI 新任务的高优先级任务", create_operation)
        assert page.get_by_text("候选已生成，但用量记录暂不可用。").count() >= 1
        assert page.locator(".ai-op-preview").inner_text().find("创建任务") >= 0
        assert page.locator(".ai-op-preview").inner_text().find(NEW_TITLE) >= 0
        page.locator(".ai-op-preview").get_by_role("button", name="取消").click()
        page.wait_for_selector("text=已取消，不会写入任何数据。", timeout=8000)
        state["usage_recorded"] = True
        page.goto(f"{url}/#projects")
        wait_app(page)
        open_project(page)
        expand_first_stage(page)
        assert page.get_by_text(NEW_TITLE).count() == 0

        page.goto(f"{url}/#ai-lab")
        wait_app(page)
        page.wait_for_selector(".ai-lab-page", timeout=15000)
        open_write_mode(page)
        request_candidate(page, state, "帮我创建 AI 新任务", create_operation)
        page.locator(".ai-op-preview").get_by_role("button", name="确认应用").click()
        page.wait_for_selector("text=已应用到本地", timeout=10000)
        assert wait_cloud(has_task(NEW_TITLE)), "created task did not reach updateProjects/save"

        page.goto(f"{url}/#projects")
        wait_app(page)
        open_project(page)
        expand_first_stage(page)
        assert page.get_by_text(NEW_TITLE).count() >= 1

        page.goto(f"{url}/#ai-lab")
        wait_app(page)
        page.wait_for_selector(".ai-lab-page", timeout=15000)
        open_write_mode(page)
        update_operation = {
            "type": "update_task", "projectId": "lab-p1", "stageId": "lab-p1-s1",
            "taskId": "lab-p1-t1", "title": "AI 修改标题",
        }
        request_candidate(page, state, f"把「{TASK_TITLE}」改名为 AI 修改标题", update_operation)
        page.locator(".ai-op-preview").get_by_role("button", name="取消").click()
        page.wait_for_selector("text=已取消，不会写入任何数据。", timeout=8000)
        assert wait_cloud(lambda projects: not any(
            task.get("title") == "AI 修改标题"
            for project in projects
            for stage in project.get("stages") or []
            for task in stage.get("tasks") or []
        ))

        delete_operation = {
            "type": "delete_task", "projectId": "lab-p1", "stageId": "lab-p1-s1",
            "taskId": "lab-p1-t1",
        }
        request_candidate(page, state, f"删除任务「{TASK_TITLE}」", delete_operation)
        confirm = page.locator(".ai-op-preview").get_by_role("button", name="确认删除")
        assert confirm.is_disabled(), "delete confirm must be disabled before second confirmation"
        page.locator(".ai-op-danger-check input").check()
        assert not confirm.is_disabled()
        confirm.click()
        page.wait_for_selector("text=已应用到本地", timeout=10000)
        assert wait_cloud(lambda projects: not any(
            task.get("id") == "lab-p1-t1"
            for project in projects
            for stage in project.get("stages") or []
            for task in stage.get("tasks") or []
        ))

        page.goto(f"{url}/#projects")
        wait_app(page)
        open_project(page)
        expand_first_stage(page)
        assert page.get_by_text(TASK_TITLE).count() == 0

        mutate_requests = [item for item in state["chat_requests"] if item.get("feature") == "mutate"]
        assert mutate_requests
        for item in mutate_requests:
            assert all(message.get("role") in ("user", "assistant") for message in item.get("messages") or [])
            assert not any(message.get("role") == "system" for message in item.get("messages") or [])

        assert not errors, errors
        relevant_console = [item for item in console_errors if "realtime/v1/websocket" not in item and "[PlanFlow sync]" not in item]
        assert not relevant_console, relevant_console
        print("PASS desktop write candidate preview, cancel, confirm, update cancel and delete double-confirm")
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
        page.goto(f"{url}/#ai-lab")
        wait_app(page)
        page.wait_for_selector(".ai-lab-page", timeout=15000)
        page.wait_for_selector("text=服务端已启用", timeout=10000)
        open_write_mode(page)

        operation = {
            "type": "create_task", "projectId": "lab-p1", "stageId": "lab-p1-s1",
            "title": "手机候选任务", "priority": "medium", "status": "todo",
        }
        request_candidate(page, state, "创建一个手机候选任务", operation)
        overflow = page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
        assert overflow <= 1, f"horizontal overflow: {overflow}"
        page.locator(".ai-op-preview").get_by_role("button", name="取消").click()
        page.wait_for_selector("text=已取消，不会写入任何数据。", timeout=8000)

        assert not errors, errors
        relevant_console = [item for item in console_errors if "realtime/v1/websocket" not in item and "[PlanFlow sync]" not in item]
        assert not relevant_console, relevant_console
        print("PASS mobile 390px write candidate preview has no horizontal overflow")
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
        STATE["data"]["ai-user"] = [valid_project("lab-p1", "测试项目", TASK_TITLE)]
        proc = start_vite(port, {
            "VITE_SUPABASE_URL": f"http://127.0.0.1:{mock_port}",
            "VITE_SUPABASE_ANON_KEY": "test-anon-key",
            "VITE_AI_LAB_ENABLED": "true",
            "VITE_AI_WRITE_LAB_ENABLED": "true",
        })
        url = f"http://localhost:{port}"
        state = {"chat_requests": [], "operation": None, "usage_recorded": True}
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
    print("ALL PHASE 35 AI WRITE TESTS PASSED")


if __name__ == "__main__":
    main()
