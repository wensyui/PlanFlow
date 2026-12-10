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
            if feature == "mutate":
                operation = state.get("operation")
                body_text = "".join([
                    sse("meta", {
                        "conversationId": "conv-1", "userMessageId": user_stream_id, "assistantMessageId": assistant_stream_id,
                        "requestId": "req-mutate", "model": "mock-model", "feature": "mutate", "replayed": False,
                    }),
                    sse("status", {"phase": "generating"}),
                    sse("operation", {"proposalId": "op-1", "operation": operation}),
                    sse("usage", {
                        "inputTokens": 100, "cachedInputTokens": 20, "outputTokens": 50,
                        "reasoningTokens": 0, "totalTokens": 150, "usageRecorded": True,
                    }),
                    sse("done", {"finishReason": "stop", "messageId": assistant_stream_id, "usageRecorded": True, "persisted": True}),
                ])
                state["messages"].append({
                    "id": user_stream_id, "role": "user", "status": "complete", "feature": "mutate",
                    "content": body.get("question", ""), "operation": None, "usage": None,
                    "model": "mock-model", "requestId": "req-mutate", "clientMessageId": body.get("clientMessageId"),
                    "finishReason": None, "errorCode": None, "createdAt": "2026-12-09T10:00:00Z",
                })
                state["messages"].append({
                    "id": assistant_stream_id, "role": "assistant", "status": "complete", "feature": "mutate",
                    "content": "", "operation": {"proposalId": "op-1", "operation": operation},
                    "usage": {"inputTokens": 100, "cachedInputTokens": 20, "outputTokens": 50, "reasoningTokens": 0, "totalTokens": 150, "usageRecorded": True},
                    "model": "mock-model", "requestId": "req-mutate", "clientMessageId": None,
                    "finishReason": "stop", "errorCode": None, "createdAt": "2026-12-09T10:00:00Z",
                })
            else:
                answer = state.get("answer", "这是 **流式回答**。\n\n| 列 | 值 |\n| --- | --- |\n| A | 1 |\n\n```js\nconsole.log(1)\n```")
                usage_recorded = state.get("usage_recorded", True)
                if state.get("error_mode"):
                    body_text = "".join([
                        sse("meta", {
                            "conversationId": "conv-1", "userMessageId": user_stream_id, "assistantMessageId": assistant_stream_id,
                            "requestId": "req-error", "model": "mock-model", "feature": "query", "replayed": False,
                        }),
                        sse("status", {"phase": "generating"}),
                        sse("error", {
                            "code": "provider_error", "message": "AI 服务请求失败",
                            "retryable": True, "partial": False,
                        }),
                    ])
                else:
                    body_text = "".join([
                        sse("meta", {
                            "conversationId": "conv-1", "userMessageId": user_stream_id, "assistantMessageId": assistant_stream_id,
                            "requestId": "req-query", "model": "mock-model", "feature": "query", "replayed": False,
                        }),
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
                    "id": user_stream_id, "role": "user", "status": "complete", "feature": "query",
                    "content": body.get("question", ""), "operation": None, "usage": None,
                    "model": "mock-model", "requestId": "req-query", "clientMessageId": body.get("clientMessageId"),
                    "finishReason": None, "errorCode": None, "createdAt": "2026-12-09T10:00:00Z",
                })
                state["messages"].append({
                    "id": assistant_stream_id, "role": "assistant",
                    "status": "error" if state.get("error_mode") else "complete", "feature": "query",
                    "content": "" if state.get("error_mode") else answer,
                    "operation": None,
                    "usage": None if state.get("error_mode") else {
                        "inputTokens": 100, "cachedInputTokens": 20, "outputTokens": 50,
                        "reasoningTokens": 0, "totalTokens": 150, "usageRecorded": usage_recorded,
                    },
                    "model": "mock-model", "requestId": "req-query", "clientMessageId": None,
                    "finishReason": None if state.get("error_mode") else "stop",
                    "errorCode": "provider_error" if state.get("error_mode") else None,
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
        request = state["chat_requests"][-1]
        assert request["feature"] == "query", request
        assert request["question"] == "查询今天任务", request
        assert "messages" not in request, "formal assistant must not send client history"
        assert re.match(r"^[0-9a-f-]{36}$", request["clientMessageId"], re.I), request
        assert page.locator(".ai-assistant-message.user").last.inner_text().find("查询今天任务") >= 0
        overflow = page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
        assert overflow <= 1, f"desktop horizontal overflow: {overflow}"

        page.reload()
        wait_app(page)
        page.wait_for_selector(".ai-assistant-page", timeout=15000)
        page.wait_for_selector("text=这是", timeout=15000)
        assert page.locator(".ai-assistant-message.user").last.inner_text().find("查询今天任务") >= 0
        assert page.locator(".ai-assistant-message").count() >= 3, "conversation did not survive reload"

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

        page.get_by_role("tab", name="任务操作").click()
        state["operation"] = {
            "type": "create_task", "projectId": "lab-p1", "stageId": "lab-p1-s1",
            "title": NEW_TITLE, "priority": "high", "status": "todo",
        }
        page.locator(".ai-assistant-composer textarea").fill("创建一个高优先级任务")
        page.get_by_role("button", name="生成候选").click()
        page.wait_for_selector(".ai-op-preview", timeout=15000)
        assert page.locator(".ai-op-preview").inner_text().find(NEW_TITLE) >= 0
        page.locator(".ai-op-preview").get_by_role("button", name="取消").click()
        page.wait_for_selector("text=已取消，不会写入任何数据。", timeout=8000)
        assert has_task(NEW_TITLE)(STATE["data"].get("ai-user") or []) is False

        page.get_by_role("tab", name="任务操作").click()
        page.locator(".ai-assistant-composer textarea").fill("再次创建任务")
        page.get_by_role("button", name="生成候选").click()
        page.wait_for_selector(".ai-op-preview", timeout=15000)
        page.locator(".ai-op-preview").get_by_role("button", name="确认应用").click()
        page.wait_for_selector("text=已应用到本地", timeout=10000)
        assert wait_cloud(has_task(NEW_TITLE)), "confirmed task did not reach updateProjects"

        page.get_by_role("button", name="新建会话").click()
        page.wait_for_selector("text=确认清除并新建", timeout=8000)
        page.get_by_role("button", name="确认清除并新建").click()
        page.wait_for_selector("text=开始和 AI 助手对话", timeout=10000)
        assert wait_cloud(has_task(NEW_TITLE)), "clearing chat must not roll back executed operations"

        assert not errors, errors
        relevant_console = [item for item in console_errors if "realtime/v1/websocket" not in item and "[PlanFlow sync]" not in item]
        assert not relevant_console, relevant_console
        print("PASS desktop streaming, markdown sanitization, clear and task candidate")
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
        page.wait_for_selector("text=服务端已启用", timeout=10000)

        overflow = page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
        assert overflow <= 1, f"mobile horizontal overflow: {overflow}"
        font_size = page.locator(".ai-assistant-composer textarea").evaluate(
            "element => getComputedStyle(element).fontSize"
        )
        assert font_size == "16px", font_size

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
        STATE["data"]["ai-user"] = [valid_project("lab-p1", "测试项目", TASK_TITLE)]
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
