"""Phase 36: P1-3 A3-4 formal AI assistant streaming chat.

Runs the real frontend against Mock Supabase and Playwright-intercepted
/api/ai/** responses. No real provider, Supabase row or migration is used.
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
TASK_TITLE = "今天的测试任务"
NEW_TITLE = "AI 正式助手任务"
MARKDOWN = """## 历史回答

| 项目 | 值 |
| --- | --- |
| 状态 | 进行中 |

> 这是引用。

[危险链接](javascript:alert(1))

```js
console.log("代码块")
```

<script>window.__ai_xss = true</script>
"""


def config_payload():
    return {
        "id": "cfg-1", "userId": "ai-user", "name": "Mock 服务", "protocol": "openai_compatible",
        "baseUrl": "https://api.example.com/v1", "defaultModelId": "mock-model", "isDefault": True,
        "enabled": True, "lastTestStatus": "ok", "lastTestAt": None, "lastTestError": None,
        "lastTestLatencyMs": None, "hasKey": True, "keyLast4": "1234",
        "keyUpdatedAt": "2026-12-01T00:00:00Z", "createdAt": "2026-12-01T00:00:00Z",
        "updatedAt": "2026-12-01T00:00:00Z",
    }


def sse(event, data):
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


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
        if path == "/api/ai/conversation" and request.method == "GET":
            json_route(route, {
                "conversation": {"id": "conv-1", "generation": state.get("generation", 1), "updatedAt": "2026-12-09T10:00:00Z"},
                "messages": state.get("messages", []),
            })
            return
        if path == "/api/ai/conversation" and request.method == "DELETE":
            state["messages"] = []
            state["generation"] = state.get("generation", 1) + 1
            state["cleared"] = state.get("cleared", 0) + 1
            json_route(route, {"cleared": True, "generation": state["generation"]})
            return
        if path == "/api/ai/chat/stream" and request.method == "POST":
            body = json.loads(request.post_data or "{}")
            state["chat_requests"].append(body)
            stream_seq = len(state["chat_requests"])
            user_stream_id = f"u-stream-{stream_seq}"
            assistant_stream_id = f"a-stream-{stream_seq}"
            feature = body.get("feature", "query")
            operation = state.get("operation")
            answer = state.get("answer", "这是 **流式回答**。\n\n| 列 | 值 |\n| --- | --- |\n| A | 1 |\n\n```js\nconsole.log(1)\n```")
            usage_recorded = state.get("usage_recorded", True)
            meta_feature = "mutate" if feature == "mutate" and operation is not None else "query"
            meta = sse("meta", {
                "conversationId": "conv-1", "userMessageId": user_stream_id, "assistantMessageId": assistant_stream_id,
                "requestId": "req-query", "model": "mock-model", "feature": meta_feature, "replayed": False,
            })
            if state.get("error_mode"):
                body_text = "".join([
                    meta,
                    sse("status", {"phase": "generating"}),
                    sse("error", {
                        "code": "provider_error", "message": "AI 服务请求失败",
                        "retryable": True, "partial": False,
                    }),
                ])
            elif state.get("invalid_action"):
                body_text = "".join([
                    meta,
                    sse("status", {"phase": "generating"}),
                    sse("error", {
                        "code": "invalid_ai_output", "message": "AI 返回的操作无效：action.type 无效",
                        "retryable": True, "partial": False,
                    }),
                ])
            elif feature in ("auto", "mutate") and operation is not None:
                body_text = "".join([
                    meta,
                    sse("status", {"phase": "generating"}),
                    sse("operation", {"proposalId": state.get("proposal_id") or f"op-{stream_seq}", "operation": operation}),
                    sse("usage", {
                        "inputTokens": 100, "cachedInputTokens": 20, "outputTokens": 50,
                        "reasoningTokens": 0, "totalTokens": 150, "usageRecorded": usage_recorded,
                    }),
                    sse("done", {"finishReason": "stop", "messageId": assistant_stream_id, "usageRecorded": usage_recorded, "persisted": True}),
                ])
                answer = ""
            else:
                body_text = "".join([
                    meta,
                    sse("status", {"phase": "generating"}),
                    sse("answer", {"delta": answer[:12]}),
                    sse("answer", {"delta": answer[12:]}),
                    sse("usage", {
                        "inputTokens": 100, "cachedInputTokens": 20, "outputTokens": 50,
                        "reasoningTokens": 0, "totalTokens": 150, "usageRecorded": usage_recorded,
                    }),
                    sse("done", {"finishReason": "stop", "messageId": assistant_stream_id, "usageRecorded": usage_recorded, "persisted": True}),
                ])
            state["messages"].append({
                "id": user_stream_id, "role": "user", "status": "complete", "feature": meta_feature,
                "content": body.get("question", ""), "operation": None, "usage": None,
                "model": "mock-model", "requestId": "req-query", "clientMessageId": body.get("clientMessageId"),
                "finishReason": None, "errorCode": None, "createdAt": "2026-12-09T10:00:00Z",
            })
            error_mode = state.get("error_mode") or state.get("invalid_action")
            state["messages"].append({
                "id": assistant_stream_id, "role": "assistant",
                "status": "error" if error_mode else "complete", "feature": meta_feature,
                "content": "" if error_mode else answer,
                "operation": {"proposalId": state.get("proposal_id") or f"op-{stream_seq}", "operation": operation}
                    if not error_mode and feature in ("auto", "mutate") and operation is not None else None,
                "usage": None if error_mode else {
                    "inputTokens": 100, "cachedInputTokens": 20, "outputTokens": 50,
                    "reasoningTokens": 0, "totalTokens": 150, "usageRecorded": usage_recorded,
                },
                "model": "mock-model", "requestId": "req-query", "clientMessageId": None,
                "finishReason": None if error_mode else "stop",
                "errorCode": "invalid_ai_output" if state.get("invalid_action") else "provider_error" if state.get("error_mode") else None,
                "createdAt": "2026-12-09T10:00:00Z",
            })
            route.fulfill(status=200, content_type="text/event-stream; charset=utf-8", body=body_text)
            return
        json_route(route, {"error": "未知 AI 路由", "code": "not_found"}, 404)

    context.route(AI_PATTERN, handle)


def open_assistant(page, url):
    page.goto(f"{url}/#assistant")
    wait_app(page)
    page.wait_for_selector(".ai-assistant-page", timeout=15000)
    page.wait_for_selector("text=AI 助手", timeout=8000)


def wait_cloud(predicate, timeout=10.0):
    deadline = time.time() + timeout
    while time.time() < deadline:
        if predicate(STATE["data"].get("ai-user") or []):
            return True
        time.sleep(0.15)
    return False


def wait_chat_requests(state, count, timeout=10.0):
    deadline = time.time() + timeout
    while time.time() < deadline:
        if len(state["chat_requests"]) >= count:
            return
        time.sleep(0.1)
    raise AssertionError(f"chat request did not arrive: {len(state['chat_requests'])} < {count}")


def has_task(title):
    return lambda projects: any(
        task.get("title") == title
        for project in projects
        for stage in project.get("stages") or []
        for task in stage.get("tasks") or []
    )


def task_due_date(title):
    def find(projects):
        for project in projects:
            for stage in project.get("stages") or []:
                for task in stage.get("tasks") or []:
                    if task.get("title") == title:
                        return task.get("dueDate", "")
        return ""
    return find


def find_checkin(title):
    def find(projects):
        for project in projects:
            if not project.get("isSystem"):
                continue
            for task in (project.get("planflowMeta") or {}).get("checkinTasks") or []:
                if task.get("title") == title:
                    return task
        return None
    return find


def has_checkin(title):
    return lambda projects: find_checkin(title)(projects) is not None


def run_desktop(browser, url, state):
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    try:
        install_ai_routes(context, state)
        open_assistant(page, url)
        login(page, USER_EMAIL)
        page.wait_for_selector(".ai-assistant-page", timeout=15000)
        page.wait_for_selector("text=服务端已启用", timeout=10000)
        page.wait_for_selector("text=历史回答", timeout=15000)

        thread = page.locator(".ai-assistant-thread")
        assert thread.locator("table").count() >= 1, "loaded markdown table missing"
        assert thread.locator("pre code").count() >= 1, "loaded markdown code block missing"
        assert thread.locator("blockquote").count() >= 1, "loaded markdown quote missing"
        assert page.evaluate("() => window.__ai_xss === undefined"), "raw HTML script executed"
        assert thread.locator("script").count() == 0, "raw script rendered"
        assert thread.locator('a[href^="javascript"]').count() == 0, "javascript link rendered"

        page.locator(".ai-assistant-composer textarea").fill("查询今天任务")
        page.locator(".ai-assistant-composer button[type=submit]").click()
        page.wait_for_selector("text=这是", timeout=15000)
        page.wait_for_selector(".ai-assistant-message.assistant .ai-md-table", timeout=10000)
        assert page.locator(".ai-op-preview").count() == 0, "normal chat must not render an operation card"
        request = state["chat_requests"][-1]
        assert request["feature"] == "auto", request
        assert request["question"] == "查询今天任务", request
        assert request.get("timeZone"), request
        assert "messages" not in request, "formal assistant must not send client history"
        assert re.match(r"^[0-9a-f-]{36}$", request["clientMessageId"], re.I), request
        context_sources = [block.get("source") for block in (request.get("context") or {}).get("commands", [])]
        assert "query_tasks" in context_sources, context_sources
        assert page.locator(".ai-assistant-message.user").last.inner_text().find("查询今天任务") >= 0

        request_count = len(state["chat_requests"])
        page.locator(".ai-assistant-composer textarea").fill("明天有哪些任务")
        page.get_by_role("button", name="发送").click()
        wait_chat_requests(state, request_count + 1)
        tomorrow_request = state["chat_requests"][-1]
        tomorrow_blocks = (tomorrow_request.get("context") or {}).get("commands", [])
        tomorrow_tasks = next(block for block in tomorrow_blocks if block.get("source") == "query_tasks")
        assert [task.get("taskId") for task in tomorrow_tasks["data"]["items"]] == ["lab-p1-t1"], tomorrow_tasks
        assert tomorrow_tasks["data"]["items"][0]["dueDate"] == "2026-12-11", tomorrow_tasks
        overflow = page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
        assert overflow <= 1, f"desktop horizontal overflow: {overflow}"
        page_overflow = page.evaluate("() => document.documentElement.scrollHeight - window.innerHeight")
        assert page_overflow <= 1, f"desktop page should not scroll vertically: {page_overflow}"

        page.reload()
        wait_app(page)
        page.wait_for_selector(".ai-assistant-page", timeout=15000)
        page.wait_for_selector("text=这是", timeout=15000)
        assert page.locator(".ai-assistant-message.user").last.inner_text().find("明天有哪些任务") >= 0
        assert page.locator(".ai-assistant-message").count() >= 5, "conversation did not survive reload"

        state["usage_recorded"] = False
        page.locator(".ai-assistant-composer textarea").fill("用量失败测试")
        page.locator(".ai-assistant-composer button[type=submit]").click()
        page.wait_for_selector("text=用量记录暂不可用", timeout=15000)
        state["usage_recorded"] = True

        state["error_mode"] = True
        page.locator(".ai-assistant-composer textarea").fill("错误测试")
        page.locator(".ai-assistant-composer button[type=submit]").click()
        page.wait_for_selector("text=AI 服务请求失败", timeout=15000)
        state["error_mode"] = False

        page.get_by_role("button", name="新建会话").click()
        page.wait_for_selector("text=确认清除并新建", timeout=8000)
        page.get_by_role("button", name="确认清除并新建").click()
        page.wait_for_selector("text=开始和 AI 助手对话", timeout=10000)
        assert state.get("cleared") == 1, state
        assert page.locator(".ai-assistant-message").count() == 0

        state["operation"] = {
            "type": "task.update", "target": {"taskTitle": TASK_TITLE},
            "changes": {"dueDate": "2026-12-15"},
        }
        page.locator(".ai-assistant-composer textarea").fill("把今天的测试任务的截止日期改为12/15")
        page.get_by_role("button", name="发送").click()
        page.wait_for_selector(".ai-op-preview", timeout=15000)
        preview_text = page.locator(".ai-op-preview").last.inner_text()
        assert "修改任务" in preview_text, preview_text
        assert TASK_TITLE in preview_text, preview_text
        assert "2026-12-15" in preview_text, preview_text
        page.locator(".ai-op-preview").last.get_by_role("button", name="取消").click()
        page.wait_for_selector("text=已取消，不会写入任何数据。", timeout=8000)
        assert task_due_date(TASK_TITLE)(STATE["data"].get("ai-user") or []) == "2026-12-11"

        state["operation"] = {
            "type": "task.update", "target": {"taskTitle": TASK_TITLE},
            "changes": {"dueDate": "2026-12-15"},
        }
        page.locator(".ai-assistant-composer textarea").fill("确认把截止日期改到12/15")
        page.get_by_role("button", name="发送").click()
        page.wait_for_selector(".ai-op-preview", timeout=15000)
        page.locator(".ai-op-preview").last.get_by_role("button", name="确认应用").click()
        page.locator(".ai-op-preview").last.get_by_text("已应用到本地").wait_for(timeout=10000)
        assert wait_cloud(lambda projects: task_due_date(TASK_TITLE)(projects) == "2026-12-15"), "confirmed due date did not persist"

        state["operation"] = {
            "type": "task.create", "target": {"projectTitle": "测试项目"},
            "changes": {"title": NEW_TITLE, "priority": "high", "status": "todo"},
        }
        page.locator(".ai-assistant-composer textarea").fill("创建一个高优先级任务")
        page.get_by_role("button", name="发送").click()
        page.wait_for_selector(".ai-op-preview", timeout=15000)
        assert page.locator(".ai-op-preview").last.inner_text().find(NEW_TITLE) >= 0
        page.locator(".ai-op-preview").last.get_by_role("button", name="确认应用").click()
        page.locator(".ai-op-preview").last.get_by_text("已应用到本地").wait_for(timeout=10000)
        assert wait_cloud(has_task(NEW_TITLE)), "confirmed task did not reach updateProjects"

        state["operation"] = {
            "type": "checkin_task.create",
            "changes": {"title": "洗澡"},
        }
        page.locator(".ai-assistant-composer textarea").fill("帮我创建一个常驻打卡，名为洗澡，没有开始和截止日期")
        page.get_by_role("button", name="发送").click()
        page.wait_for_selector(".ai-op-preview", timeout=15000)
        checkin_preview = page.locator(".ai-op-preview").last.inner_text()
        assert "创建常驻打卡" in checkin_preview, checkin_preview
        assert "洗澡" in checkin_preview, checkin_preview
        assert "未设置" in checkin_preview, checkin_preview
        page.locator(".ai-op-preview").last.get_by_role("button", name="确认应用").click()
        page.locator(".ai-op-preview").last.get_by_text("已应用到本地").wait_for(timeout=10000)
        assert wait_cloud(has_checkin("洗澡")), "confirmed check-in did not reach updateProjects"
        checkin = find_checkin("洗澡")(STATE["data"].get("ai-user") or [])
        assert checkin and checkin.get("startDate") == "" and checkin.get("endDate") == "", checkin
        assert has_task("洗澡")(STATE["data"].get("ai-user") or []) is False

        state["operation"] = {
            "type": "checkin_task.delete",
            "target": {"checkinTaskTitle": "洗澡"},
        }
        page.locator(".ai-assistant-composer textarea").fill("删除常驻打卡洗澡")
        page.get_by_role("button", name="发送").click()
        page.wait_for_selector(".ai-op-preview", timeout=15000)
        delete_preview = page.locator(".ai-op-preview").last.inner_text()
        assert "删除常驻打卡" in delete_preview, delete_preview
        assert "0 条" in delete_preview, delete_preview
        page.locator(".ai-op-preview").last.get_by_role("button", name="取消").click()
        page.wait_for_selector("text=已取消，不会写入任何数据。", timeout=8000)
        assert has_checkin("洗澡")(STATE["data"].get("ai-user") or []), "cancelled delete must keep the check-in"

        state["operation"] = None
        state["invalid_action"] = True
        page.locator(".ai-assistant-composer textarea").fill("执行一个无效操作")
        page.get_by_role("button", name="发送").click()
        page.wait_for_selector("text=AI 返回的操作无效", timeout=15000)
        assert page.locator(".ai-assistant-message.assistant").last.locator(".ai-op-preview").count() == 0, "invalid action must not render a candidate"
        state["invalid_action"] = False

        page.reload()
        wait_app(page)
        page.wait_for_selector(".ai-assistant-page", timeout=15000)
        page.wait_for_selector("text=已生成操作候选", timeout=15000)
        assert wait_cloud(has_task(NEW_TITLE)), "reload must keep executed operations"
        assert page.locator(".ai-assistant-mode").count() == 0, "manual mode switch must be removed"

        page.get_by_role("button", name="新建会话").click()
        page.wait_for_selector("text=确认清除并新建", timeout=8000)
        page.get_by_role("button", name="确认清除并新建").click()
        page.wait_for_selector("text=开始和 AI 助手对话", timeout=10000)
        assert wait_cloud(has_task(NEW_TITLE)), "clearing chat must not roll back executed operations"

        assert not errors, errors
        relevant_console = [item for item in console_errors if "realtime/v1/websocket" not in item and "[PlanFlow sync]" not in item]
        assert not relevant_console, relevant_console
        print("PASS desktop streaming, markdown sanitization, clear and task/check-in candidates")
    finally:
        context.close()


def run_mobile(browser, url, state):
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    try:
        install_ai_routes(context, state)
        open_assistant(page, url)
        login(page, USER_EMAIL)
        page.set_viewport_size({"width": 390, "height": 844})
        page.goto(f"{url}/#more")
        wait_app(page)
        page.wait_for_selector(".mobile-more-grid", timeout=10000)
        assert page.get_by_role("button", name=re.compile("AI 助手")).count() == 1
        page.get_by_role("button", name=re.compile("AI 助手")).click()
        page.wait_for_selector(".ai-assistant-page", timeout=15000)
        assert not page.locator(".ai-assistant-tools").is_visible(), "mobile low-frequency settings should be collapsed"
        page.get_by_role("button", name="设置").click()
        page.wait_for_selector("text=服务端已启用", timeout=10000)

        overflow = page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
        assert overflow <= 1, f"mobile horizontal overflow: {overflow}"
        font_size = page.locator(".ai-assistant-composer textarea").evaluate(
            "element => getComputedStyle(element).fontSize"
        )
        assert font_size == "16px", font_size
        composer_height = page.locator(".ai-assistant-composer textarea").evaluate("element => element.getBoundingClientRect().height")
        assert composer_height <= 60, f"composer should start as a single line: {composer_height}"
        mobile_page_overflow = page.evaluate("() => document.documentElement.scrollHeight - window.innerHeight")
        assert mobile_page_overflow <= 1, f"mobile page should not scroll vertically: {mobile_page_overflow}"

        page.locator(".ai-assistant-composer textarea").fill("手机流式问题")
        page.get_by_role("button", name="发送").click()
        page.wait_for_selector("text=这是", timeout=15000)
        page.wait_for_selector(".ai-assistant-message.assistant .ai-md-table", timeout=10000)
        overflow_after = page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
        assert overflow_after <= 1, f"mobile overflow after reply: {overflow_after}"
        table_overflow = page.locator(".ai-md-table").first.evaluate(
            "element => element.scrollWidth > element.clientWidth"
        )
        assert table_overflow, "narrow table should scroll inside its wrapper, not overflow the page"

        page.set_viewport_size({"width": 320, "height": 720})
        page.wait_for_timeout(150)
        overflow_320 = page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
        assert overflow_320 <= 1, f"mobile 320px overflow: {overflow_320}"
        font_320 = page.locator(".ai-assistant-composer textarea").evaluate(
            "element => getComputedStyle(element).fontSize"
        )
        assert font_320 == "16px", font_320

        assert not errors, errors
        relevant_console = [item for item in console_errors if "realtime/v1/websocket" not in item and "[PlanFlow sync]" not in item]
        assert not relevant_console, relevant_console
        print("PASS mobile layout, 16px composer and scrollable markdown table")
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
        fixture = valid_project("lab-p1", "测试项目", TASK_TITLE)
        fixture["stages"][0]["tasks"][0]["dueDate"] = "2026-12-11"
        STATE["data"]["ai-user"] = [fixture]
        proc = start_vite(port, {
            "VITE_SUPABASE_URL": f"http://127.0.0.1:{mock_port}",
            "VITE_SUPABASE_ANON_KEY": "test-anon-key",
            "VITE_AI_LAB_ENABLED": "true",
            "VITE_AI_WRITE_LAB_ENABLED": "true",
        })
        url = f"http://localhost:{port}"
        state = {
            "chat_requests": [],
            "messages": [
                {
                    "id": "m1", "role": "user", "status": "complete", "feature": "query",
                    "content": "历史问题", "operation": None, "usage": None,
                    "model": "mock-model", "requestId": "old-1", "clientMessageId": "old-c1",
                    "finishReason": None, "errorCode": None, "createdAt": "2026-12-09T09:00:00Z",
                },
                {
                    "id": "m2", "role": "assistant", "status": "complete", "feature": "query",
                    "content": MARKDOWN, "operation": None,
                    "usage": {"inputTokens": 1, "cachedInputTokens": 0, "outputTokens": 2, "reasoningTokens": 0, "totalTokens": 3, "usageRecorded": True},
                    "model": "mock-model", "requestId": "old-1", "clientMessageId": None,
                    "finishReason": "stop", "errorCode": None, "createdAt": "2026-12-09T09:00:00Z",
                },
            ],
            "generation": 1,
            "cleared": 0,
            "operation": None,
        }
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
    print("ALL PHASE 36 AI ASSISTANT TESTS PASSED")


if __name__ == "__main__":
    main()
