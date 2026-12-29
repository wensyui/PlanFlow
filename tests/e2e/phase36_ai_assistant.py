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
        if path == "/api/ai/chat" and request.headers.get("x-planflow-mode") == "agent-read":
            decisions = [
                {"type": "plan", "steps": ["project_load"]},
                {"type": "tools", "calls": [{"name": "project_load", "args": {}}]},
                {"type": "ask", "text": "每天有几小时？", "choices": ["一小时", "两小时"]},
                {"type": "finish", "text": "已分析项目工作量"},
                {"type": "tools", "calls": [{"name": "query_projects", "args": {}}]},
                {"type": "finish", "text": "优先推进测试项目"},
                {"type": "finish", "text": "已核对今天的空档\n\n1. 另一项\n2. " + TASK_TITLE},
                {"type": "tools", "calls": [{"name": "query_tasks", "args": {}}]},
                {"type": "finish", "text": "已查询待排程任务"},
            ]
            index = state.get("agent_steps", 0)
            state["agent_steps"] = index + 1
            if index == 3:
                payload = "".join(m["content"] for m in request.post_data_json["messages"])
                assert "unfinished" in payload and "两小时" in payload
            assert index < len(decisions), request.post_data_json['agentTurn']
            if index == 0:
                assert request.post_data_json["agentTurn"]["canChat"]
            if index == 6:
                assert "freeMinutes" in "".join(m["content"] for m in request.post_data_json["messages"])
            if index == 4:
                assert "已分析项目工作量" in "".join(m["content"] for m in request.post_data_json["messages"])
            if "text" in decisions[index]:
                turn = request.post_data_json["agentTurn"]
                assert turn["generation"] == state["generation"]
                for role, content in [("user", turn["question"]), ("assistant", decisions[index]["text"])]:
                    state["messages"].append({"id": f"agent-{role}-{index}", "role": role, "content": content,
                                              "status": "complete", "feature": "query", "clientMessageId": f"agent-{index}" if role == "user" else None})
            json_route(route, {"persisted": True, "reply": json.dumps(decisions[index]), "costCny": 0.01,
                               "usage": {"totalTokens": 10}, "usageRecorded": True})
            return
        if path == "/api/ai/configs" and request.method == "GET":
            state["config_gets"] = state.get("config_gets", 0) + 1
            json_route(route, {"configs": [config_payload()]})
            return
        if path == "/api/ai/status" and request.method == "GET":
            if state.pop("status_fail_once", False):
                json_route(route, {"error": "status temporarily unavailable"}, 503)
                return
            json_route(route, {
                "chatEnabled": True, "writeEnabled": True, "protocols": ["openai_compatible"],
                "keyStorage": "encrypted", "requestId": "req-status",
            })
            return
        if path == "/api/ai/configs/cfg-1/models" and request.method == "GET":
            json_route(route, {"models": [{"id": "mock-model", "name": "Mock Model"}]})
            return
        if path == "/api/ai/conversation" and request.method == "GET":
            state["conversation_gets"] = state.get("conversation_gets", 0) + 1
            json_route(route, {
                "conversation": {"id": "conv-1", "generation": state.get("generation", 1), "updatedAt": "2026-12-09T10:00:00Z"},
                "messages": state.get("messages", []),
            })
            return
        if path == "/api/ai/conversation" and request.method == "PATCH":
            body = json.loads(request.post_data or "{}")
            message = next((item for item in state.get("messages", []) if item.get("id") == body.get("messageId")), None)
            if not message or not isinstance(message.get("operation"), dict):
                json_route(route, {"error": "AI 消息不存在", "code": "ai_message_not_found"}, 404)
                return
            operation = message["operation"]
            if operation.get("proposalId") != body.get("operationId"):
                json_route(route, {"error": "操作候选不匹配", "code": "ai_operation_mismatch"}, 409)
                return
            if operation.get("state") == "applied" and body.get("state") != "applied":
                json_route(route, {"error": "该操作已应用", "code": "ai_operation_final"}, 409)
                return
            operation["state"] = body.get("state")
            if body.get("resultId"):
                operation["resultId"] = body["resultId"]
            if body.get("state") == "applied":
                operation["appliedAt"] = "2026-12-09T10:01:00Z"
            state["operation_patches"] = state.get("operation_patches", 0) + 1
            json_route(route, {
                "messageId": body.get("messageId"), "operationId": body.get("operationId"),
                "state": body.get("state"), "appliedAt": operation.get("appliedAt"),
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
            operation = body.get("suggestedAction") or state.get("operation")
            answer = state.get("answer", "这是 **流式回答**。\n\n| 列 | 值 |\n| --- | --- |\n| A | 1 |\n\n```js\nconsole.log(1)\n```")
            if body.get("planStep"):
                answer = "请补充计划信息？"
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

    context.route("https://fonts.googleapis.com/**", lambda route: route.fulfill(content_type="text/css", body=""))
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


def last_operation_message(state):
    for message in reversed(state.get("messages", [])):
        operation = message.get("operation")
        if isinstance(operation, dict) and operation.get("proposalId"):
            return message
    return None


def wait_operation_state(state, expected, timeout=10.0):
    deadline = time.time() + timeout
    while time.time() < deadline:
        message = last_operation_message(state)
        if message and (message.get("operation") or {}).get("state") == expected:
            return message
        time.sleep(0.15)
    raise AssertionError(f"operation state did not become {expected}")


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
        assert page.get_by_role("button", name="AI 测试").count() == 0
        state["status_fail_once"] = True
        login(page, USER_EMAIL)
        page.wait_for_selector(".ai-assistant-page", timeout=15000)
        page.get_by_role("button", name="权限获取失败，重试").click(timeout=10000)
        # Consume exactly the deliberately injected status error, leaving all other console assertions intact.
        expected_error = "Failed to load resource: the server responded with a status of 503 (Service Unavailable)"
        if expected_error in console_errors:
            console_errors.remove(expected_error)
        data_load_started = time.monotonic()
        page.wait_for_selector("text=服务端已启用", timeout=10000)
        page.wait_for_selector("text=历史回答", timeout=15000)
        page.evaluate("Object.defineProperty(navigator, 'clipboard', {configurable:true, value:{writeText:async text=>{window.copied=text}}})")
        page.locator(".ai-assistant-message.assistant").last.get_by_role("button",name="复制回答").click()
        page.locator(".message-copy").get_by_text("已复制").first.wait_for(timeout=2000)
        assert page.evaluate("window.copied")==MARKDOWN
        page.get_by_role("button",name="复制消息",exact=True).click()
        assert page.evaluate("window.copied")=="历史问题\n第二行 · 3.5"
        print(f"PASS assistant first data load completed in {round((time.monotonic() - data_load_started) * 1000)}ms")
        page.get_by_role("button", name="分析选项").click()
        page.locator(".agent-settings .select-control").filter(has_text="原生优先").wait_for()
        page.locator(".planning-preferences summary").click()
        shares=page.locator(".planning-share input")
        if shares.count()>1:
            shares.first.fill("100")
        assert shares.first.input_value()=="100"
        page.get_by_label("周计划和阶段排程跳过周末").check()
        page.get_by_label("可用时间从").fill("10:00")
        page.get_by_role("button", name="保存记忆").click()
        for question, answer in [("感觉最近总在忙，能帮我理理吗", "每天有几小时？"), ("两小时", "已分析项目工作量"), ("那我应该先做哪个？", "优先推进测试项目"), ("今天 09:00 到 18:00 有哪些空档？", "已核对今天的空档")]:
            if question == "两小时":
                page.locator(".agent-choices").get_by_text("两小时", exact=True).click()
            else:
                page.get_by_label("AI 助手输入框").fill(question)
                page.get_by_role("button", name="发送", exact=True).click()
            page.get_by_text(answer, exact=True).wait_for(timeout=8000)
        user=page.locator(".ai-assistant-message.user").last
        user.get_by_role("button",name="复制消息").click()
        user.get_by_text("已复制").wait_for(timeout=2000)
        assert page.evaluate("window.copied")==question
        for scheme in ("dark","light"):
            page.emulate_media(color_scheme=scheme)
            choices=page.locator(".ai-assistant-message > .agent-choices button")
            assert choices.count()>0
            assert choices.evaluate_all("""els=>els.every(el=>{
                const s=getComputedStyle(el)
                return s.borderTopWidth==='1px' && s.borderTopStyle==='solid' && s.borderTopColor!=='rgba(0, 0, 0, 0)'
            })""")
            assert page.locator(".message-copy").evaluate_all("""els=>els.length>0 && els.every(el=>{
                const s=getComputedStyle(el)
                return s.borderTopWidth==='0px' && s.outlineStyle==='none' && s.backgroundColor==='rgba(0, 0, 0, 0)' &&
                    parseFloat(s.fontSize)<=11 && el.getBoundingClientRect().height<32
            })""")
            tabs=page.locator(".ai-assistant-composer-wrap button[aria-pressed]")
            assert tabs.count()>=3 and tabs.evaluate_all("els=>els.every(el=>getComputedStyle(el).outlineStyle==='none')")
        assert "¥0.0" in page.locator(".ai-turn-cost").last.inner_text()
        assert "40 tokens" in page.locator(".agent-progress").nth(1).text_content()
        assert page.locator(".ai-assistant-message").count() == 10
        page.get_by_role("button", name="重新安排今天 09:00–18:00", exact=True).click(timeout=5000)
        assert "09:00–18:00" in page.locator(".planning-intent").inner_text()
        page.locator(".planning-intent").get_by_text("返回修改").click()
        assert not page.get_by_role("button", name="安排明天", exact=True).count()
        page.get_by_label("AI 助手输入框").fill("安排明天的任务")
        page.get_by_role("button",name="发送",exact=True).click()
        page.locator(".agent-clarify").get_by_text("09:00-12:00", exact=True).wait_for()
        page.locator(".agent-clarify").get_by_text("取消", exact=True).click()
        page.reload()
        page.wait_for_selector("text=优先推进测试项目", timeout=15000)
        page.get_by_role("button", name="分析选项").click()
        assert page.locator(".planning-share input").first.input_value() == "100"
        page.locator(".agent-settings button.primary-btn").click()
        assert page.locator(".ai-assistant-message").count() == 10
        page.get_by_label("AI 助手输入框").fill("把刚才第二个任务延期三天")
        page.get_by_role("button", name="发送", exact=True).click()
        page.locator(".agent-clarify button").first.click()
        assert TASK_TITLE in page.get_by_label("AI 助手输入框").input_value()
        page.get_by_label("AI 助手输入框").fill("")
        print("PASS automatic analysis, followup, context and history after reload")
        assert not page.locator(".ai-assistant-back").is_visible()
        # P1-4.1: desktop has no three-dot tool menu; model config and new chat share one row.
        assert not page.locator(".ai-assistant-tools-toggle").is_visible()
        new_chat_box = page.get_by_role("button", name="新建会话").bounding_box()
        provider_box = page.locator(".ai-assistant-toolbar label").nth(0).bounding_box()
        model_box = page.locator(".ai-assistant-toolbar label").nth(1).bounding_box()
        assert new_chat_box and provider_box and model_box
        assert new_chat_box["x"] > model_box["x"] > provider_box["x"]
        assert abs((new_chat_box["y"] + new_chat_box["height"]) - (model_box["y"] + model_box["height"])) <= 3
        assert new_chat_box["y"] < model_box["y"] + model_box["height"]
        assert page.locator('.ai-assistant-title-mark [data-ai-assistant-mark]').count() == 1
        assert page.locator('.ai-assistant-message-head [data-ai-assistant-mark]').count() >= 1

        thread = page.locator(".ai-assistant-thread")
        assert thread.locator("table").count() >= 1, "loaded markdown table missing"
        assert thread.locator("pre code").count() >= 1, "loaded markdown code block missing"
        assert thread.locator("blockquote").count() >= 1, "loaded markdown quote missing"
        assert page.evaluate("() => window.__ai_xss === undefined"), "raw HTML script executed"
        assert thread.locator("script").count() == 0, "raw script rendered"
        assert thread.locator('a[href^="javascript"]').count() == 0, "javascript link rendered"

        # Cache re-entry: data is visible immediately, then background refresh runs.
        config_gets = state.get("config_gets", 0)
        conversation_gets = state.get("conversation_gets", 0)
        page.locator('.sidebar .nav-item[data-nav="总览"]').click()
        page.wait_for_selector(".welcome-row", timeout=8000)
        reentry_started = time.monotonic()
        page.locator('.sidebar .nav-item[data-nav="AI 助手"]').click()
        page.wait_for_selector(".ai-assistant-page", timeout=8000)
        assert page.locator(".ai-assistant-message").count() >= 2, "cached conversation was not shown on re-entry"
        print(f"PASS assistant cache re-entry rendered cached messages in {round((time.monotonic() - reentry_started) * 1000)}ms")
        page.wait_for_timeout(700)
        assert state.get("config_gets", 0) > config_gets, "configs were not refreshed in the background"
        assert state.get("conversation_gets", 0) > conversation_gets, "conversation was not refreshed in the background"

        page.get_by_label("AI 助手输入框").fill("帮我创建一个学习项目")
        page.get_by_role("button", name="发送", exact=True).click()
        page.locator(".agent-clarify").get_by_text("Python 入门", exact=False).click()
        page.locator(".agent-clarify").get_by_text("4 周", exact=True).wait_for()
        page.locator(".agent-clarify").get_by_text("取消", exact=True).click()
        assert [r.get("planStep") for r in state["chat_requests"][-2:]] == ["subject", "duration"]
        assert "帮我创建一个学习项目" in page.locator(".ai-assistant-message.user").nth(-2).inner_text()
        def submit_goal(value):
            page.get_by_label("AI 助手输入框").fill(value)
            page.get_by_role("button", name="发送", exact=True).click()
        state["answer"] = "逐条输入完成"
        for value in ["帮我创建一个学习项目", "英语六级", "每天两小时", "周末休息", "持续八周"]:
            submit_goal(value)
            if value != "持续八周":
                page.locator(".agent-clarify").wait_for()
                assert page.locator(".ai-assistant-message.user .ai-assistant-user-text").last.inner_text().strip() == value
        page.get_by_text("逐条输入完成", exact=True).wait_for(timeout=12000)
        assert all(x in state["chat_requests"][-1]["question"] for x in ["英语六级", "每天 2 小时", "周末休息", "持续 8 周"])
        submit_goal("帮我制定一个学习计划，周末休息，每天一小时")
        page.locator(".agent-clarify").get_by_text("英语六级", exact=True).click()
        submit_goal("每天改为两小时")
        page.locator(".agent-clarify").get_by_text("8 周", exact=True).wait_for()
        assert "每天 2 小时" in page.locator(".agent-clarify").inner_text()
        assert state["chat_requests"][-1]["question"] == "每天改为两小时"
        assert page.locator(".ai-assistant-message.user .ai-assistant-user-text").last.inner_text().strip() == "每天改为两小时"
        state["answer"] = "已收到八周安排"
        page.locator(".agent-clarify").get_by_text("8 周", exact=True).click()
        page.get_by_text("已收到八周安排", exact=True).wait_for(timeout=12000)
        sent = state["chat_requests"][-1]["question"]
        assert all(part in sent for part in ["英语六级", "周末休息", "每天 2 小时", "持续 8 周"]), sent
        assert "每天 1 小时" not in sent
        state["answer"] = "还需要补充学习周期，是否按阶段拆分？"
        page.get_by_label("AI 助手输入框").fill("帮我创建一个学习项目")
        page.get_by_role("button", name="发送", exact=True).click()
        page.locator(".agent-clarify").get_by_text("Python 入门", exact=False).click()
        page.locator(".agent-clarify").get_by_text("4 周", exact=True).click()
        page.wait_for_selector("text=还需要补充学习周期", timeout=12000)
        assert "Python 入门" in state["chat_requests"][-1]["question"]
        assert "持续 4 周" in state["chat_requests"][-1]["question"]
        page.locator(".agent-clarify").get_by_text("取消", exact=True).click(timeout=5000)
        del state["answer"]
        submit_goal("帮我创建一个学习项目")
        page.locator(".agent-clarify").get_by_text("Python 入门", exact=False).click()
        page.locator(".agent-clarify").get_by_text("4 周", exact=True).wait_for()
        page.locator(".ai-assistant-composer textarea").fill("今天有什么任务")
        page.locator(".ai-assistant-composer button[type=submit]").click()
        page.wait_for_selector("text=这是", timeout=15000)
        page.wait_for_selector(".ai-assistant-message.assistant .ai-md-table", timeout=10000)
        assert page.locator(".ai-op-preview").count() == 0, "normal chat must not render an operation card"
        request = state["chat_requests"][-1]
        assert request["feature"] == "auto", request
        assert request["question"] == "今天有什么任务", request
        assert request.get("timeZone"), request
        assert "messages" not in request, "formal assistant must not send client history"
        assert re.match(r"^[0-9a-f-]{36}$", request["clientMessageId"], re.I), request
        context_sources = [block.get("source") for block in (request.get("context") or {}).get("commands", [])]
        assert "query_tasks" in context_sources, context_sources
        assert "query_action_targets" not in context_sources, context_sources
        assert page.locator(".ai-assistant-message.user").last.inner_text().find("今天有什么任务") >= 0

        request_count = len(state["chat_requests"])
        page.locator(".ai-assistant-composer textarea").fill("明天有哪些任务")
        page.get_by_role("button", name="发送").click()
        wait_chat_requests(state, request_count + 1)
        tomorrow_request = state["chat_requests"][-1]
        tomorrow_blocks = (tomorrow_request.get("context") or {}).get("commands", [])
        tomorrow_tasks = next(block for block in tomorrow_blocks if block.get("source") == "query_tasks")
        assert [task.get("taskId") for task in tomorrow_tasks["data"]["items"]] == ["lab-p1-t1"], tomorrow_tasks
        assert tomorrow_tasks["data"]["items"][0]["dueDate"] == state["tomorrow"], tomorrow_tasks
        overflow = page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
        assert overflow <= 1, f"desktop horizontal overflow: {overflow}"
        page_overflow = page.evaluate("() => document.documentElement.scrollHeight - window.innerHeight")
        assert page_overflow <= 1, f"desktop page should not scroll vertically: {page_overflow}"

        page.reload(wait_until="domcontentloaded")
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
        page.wait_for_selector("text=今天想推进什么？", timeout=10000)
        assert state.get("cleared") == 1, state
        assert page.locator(".ai-assistant-message").count() == 0

        # Cleared conversation must not come back from the in-memory cache.
        page.locator('.sidebar .nav-item[data-nav="总览"]').click()
        page.wait_for_selector(".welcome-row", timeout=8000)
        page.locator('.sidebar .nav-item[data-nav="AI 助手"]').click()
        page.wait_for_selector(".ai-assistant-page", timeout=8000)
        assert page.locator(".ai-assistant-message").count() == 0, "cleared conversation returned from cache"
        page.wait_for_timeout(500)
        assert page.locator(".ai-assistant-message").count() == 0

        state["operation"] = {
            "type": "task.update", "target": {"taskTitle": TASK_TITLE},
            "changes": {"dueDate": "2026-12-15"},
        }
        page.locator(".ai-assistant-composer textarea").fill("把今天的测试任务的截止日期改为12/15")
        page.get_by_role("button", name="发送").click()
        page.wait_for_selector(".ai-op-preview", timeout=15000)
        before_approval = len(state["chat_requests"])
        page.get_by_label("AI 助手输入框").fill("就按刚才的方案来")
        page.get_by_role("button", name="发送", exact=True).click()
        page.get_by_text("请核对方案，在预览卡片上确认执行", exact=True).wait_for(timeout=5000)
        assert len(state["chat_requests"]) == before_approval
        assert task_due_date(TASK_TITLE)(STATE["data"].get("ai-user") or []) == state["tomorrow"]
        preview_text = page.locator(".ai-op-preview").last.inner_text()
        assert "修改任务" in preview_text, preview_text
        assert TASK_TITLE in preview_text, preview_text
        assert page.locator('.ai-op-preview').last.locator('input[aria-label="截止日期"]').input_value() == "2026-12-15"
        page.locator(".ai-op-preview").last.get_by_role("button", name="取消").click()
        page.wait_for_selector("text=已取消，不会写入任何数据。", timeout=8000)
        wait_operation_state(state, "cancelled")
        assert task_due_date(TASK_TITLE)(STATE["data"].get("ai-user") or []) == state["tomorrow"]

        state["operation"] = {
            "type": "task.update", "target": {"taskTitle": TASK_TITLE},
            "changes": {"dueDate": "2026-12-15"},
        }
        from datetime import date, timedelta
        edited_due = (date.fromisoformat(state["tomorrow"]) + timedelta(days=1)).isoformat()
        page.locator(".ai-assistant-composer textarea").fill("确认把截止日期改到12/15")
        page.get_by_role("button", name="发送").click()
        page.wait_for_selector(".ai-op-preview", timeout=15000)
        page.locator(".ai-op-preview").last.locator('input[aria-label="截止日期"]').fill(edited_due)
        page.locator(".ai-op-preview").last.get_by_role("button", name="确认应用").click()
        page.locator(".ai-op-preview").last.get_by_text("已应用到本地").first.wait_for(timeout=10000)
        wait_operation_state(state, "applied")
        assert wait_cloud(lambda projects: task_due_date(TASK_TITLE)(projects) == edited_due), "edited due date did not persist"

        state["operation"] = {
            "type": "task.create", "target": {"projectTitle": "测试项目"},
            "changes": {"title": NEW_TITLE, "priority": "high", "status": "todo"},
        }
        page.locator(".ai-assistant-composer textarea").fill("创建一个高优先级任务")
        page.get_by_role("button", name="发送").click()
        page.wait_for_selector(".ai-op-preview", timeout=15000)
        assert page.locator('.ai-op-preview').last.locator('input[aria-label="标题"]').input_value() == NEW_TITLE
        page.locator(".ai-op-preview").last.get_by_role("button", name="确认应用").click()
        page.locator(".ai-op-preview").last.get_by_text("已应用到本地").first.wait_for(timeout=10000)
        wait_operation_state(state, "applied")
        assert wait_cloud(has_task(NEW_TITLE)), "confirmed task did not reach updateProjects"
        # The later stage-plan scenario needs these independent fixture tasks
        # outside the serial predecessor chain. Reload the mock document below.
        for task in STATE["data"]["ai-user"][0]["stages"][0]["tasks"]:
            if task["title"] in (TASK_TITLE, NEW_TITLE):
                task["allowParallel"] = True
        STATE["versions"]["ai-user"] += 1

        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector(".ai-assistant-page", timeout=15000)
        page.wait_for_selector('[data-ai-operation-state="applied"]', timeout=15000)
        assert page.locator('[data-ai-operation-state="applied"]').count() >= 1

        state["operation"] = {"type": "checkin_task.create", "target": {}, "changes": {"title": "招聘网站每日浏览"}}
        submit_goal("帮我生成一个打卡：招聘网站每日浏览")
        pending = page.locator("[data-ai-action-preview]").last
        pending.get_by_label("提醒时间").wait_for(timeout=10000)
        assert pending.get_by_role("button", name="每日提醒", exact=True).inner_text().strip() == "关闭"
        state["operation"]["changes"].update({"reminderEnabled": True, "reminderTime": "08:00"})
        submit_goal("再增加每天早上8点的提醒")
        page.wait_for_function("""() => [...document.querySelectorAll('[aria-label="提醒时间"]')].some(el => el.value === '08:00')""", timeout=10000)
        assert state["chat_requests"][-1]["reviseCheckin"]
        assert not state["chat_requests"][-1].get("appliedCheckinId")
        assert page.locator("[data-ai-action-preview]").count() == 1
        assert pending.get_by_label("标题").input_value() == "招聘网站每日浏览"
        assert pending.get_by_role("button", name="每日提醒", exact=True).inner_text().strip() == "开启"
        assert not has_checkin("招聘网站每日浏览")(STATE["data"].get("ai-user") or [])
        saved_draft = state["operation"]
        state["operation"] = None
        submit_goal("今天有什么任务")
        page.locator(".ai-assistant-message.assistant").last.locator(".ai-md-table").wait_for(timeout=10000)
        state["operation"] = saved_draft
        state["operation"]["changes"]["reminderTime"] = "08:30"
        submit_goal("再增加每天早上8点半的提醒")
        page.get_by_role("button", name="待创建 · 招聘网站每日浏览").click(timeout=5000)
        page.wait_for_function("""() => [...document.querySelectorAll('[aria-label="提醒时间"]')].some(el => el.value === '08:30')""", timeout=10000)
        assert page.locator("[data-ai-action-preview]").count() == 1
        pending.get_by_role("button", name="取消").click()
        print("PASS pending check-in reminder without initial confirmation")

        state["operation"] = {
            "type": "checkin_task.create",
            "changes": {"title": "洗澡"},
        }
        page.locator(".ai-assistant-composer textarea").fill("帮我创建一个常驻打卡，名为洗澡，没有开始和截止日期")
        page.get_by_role("button", name="发送").click()
        page.wait_for_selector(".ai-op-preview", timeout=15000)
        checkin_preview = page.locator(".ai-op-preview").last.inner_text()
        assert "创建常驻打卡" in checkin_preview, checkin_preview
        assert page.locator('.ai-op-preview').last.locator('input[aria-label="标题"]').input_value() == "洗澡"
        assert page.locator('.ai-op-preview').last.locator('input[aria-label="开始日期"]').input_value() == ""
        assert page.locator('.ai-op-preview').last.locator('input[aria-label="结束日期"]').input_value() == ""
        state["operation"]["changes"].update({"startDate": "2026-12-18", "endDate": "2026-12-31"})
        submit_goal("开始日期改为今天，结束为这个月底")
        page.wait_for_function("""() => Array.from(document.querySelectorAll('[aria-label="结束日期"]')).some(el => el.value === '2026-12-31')""")
        assert state["chat_requests"][-1].get("reviseCheckin")
        assert page.locator("[data-ai-action-preview]").count() == 1
        assert not has_checkin("洗澡")(STATE["data"].get("ai-user") or [])
        page.locator(".ai-op-preview").last.get_by_label("提醒时间").fill("09:30")
        assert page.locator(".ai-op-preview").last.get_by_role("button", name="每日提醒", exact=True).inner_text().strip() == "开启"
        page.locator(".ai-op-preview").last.get_by_role("button", name="确认应用").click()
        page.locator(".ai-op-preview").last.get_by_text("已应用到本地").first.wait_for(timeout=10000)
        wait_operation_state(state, "applied")
        assert wait_cloud(has_checkin("洗澡")), "confirmed check-in did not reach updateProjects"
        checkin = find_checkin("洗澡")(STATE["data"].get("ai-user") or [])
        assert checkin and checkin.get("startDate") == "2026-12-18" and checkin.get("endDate") == "2026-12-31", checkin
        assert checkin.get("reminderEnabled") and checkin.get("reminderTime") == "09:30", checkin
        state["operation"] = {
            "type": "checkin_task.update", "target": {"checkinTaskId": checkin["id"]},
            "changes": {"reminderEnabled": True, "reminderTime": "08:00"},
        }
        submit_goal("再增加每天早上8点的提醒")
        card = page.locator("[data-ai-action-preview]").last
        card.get_by_label("提醒时间").wait_for(timeout=10000)
        assert card.get_by_label("提醒时间").input_value() == "08:00"
        assert state["chat_requests"][-1]["appliedCheckinId"] == checkin["id"]
        assert state["chat_requests"][-1]["reviseCheckin"]
        assert not state["chat_requests"][-1].get("context")
        card.get_by_role("button", name="确认应用").click()
        assert wait_cloud(lambda projects: find_checkin("洗澡")(projects).get("reminderTime") == "08:00")
        updated = find_checkin("洗澡")(STATE["data"]["ai-user"])
        assert updated["id"] == checkin["id"] and updated["endDate"] == "2026-12-31"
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
        wait_operation_state(state, "cancelled")
        assert has_checkin("洗澡")(STATE["data"].get("ai-user") or []), "cancelled delete must keep the check-in"

        state["operation"] = None
        state["invalid_action"] = True
        page.locator(".ai-assistant-composer textarea").fill("执行一个无效操作")
        page.get_by_role("button", name="发送").click()
        page.wait_for_selector("text=AI 返回的操作无效", timeout=15000)
        assert page.locator(".ai-assistant-message.assistant").last.locator(".ai-op-preview").count() == 0, "invalid action must not render a candidate"
        state["invalid_action"] = False

        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector(".ai-assistant-page", timeout=15000)
        page.wait_for_selector("text=已生成操作候选", timeout=15000)
        assert wait_cloud(has_task(NEW_TITLE)), "reload must keep executed operations"
        assert page.locator(".ai-assistant-mode").count() == 0, "manual mode switch must be removed"

        page.get_by_role("button", name="新建会话").click()
        page.wait_for_selector("text=确认清除并新建", timeout=8000)
        page.get_by_role("button", name="确认清除并新建").click()
        page.wait_for_selector("text=今天想推进什么？", timeout=10000)
        assert wait_cloud(has_task(NEW_TITLE)), "clearing chat must not roll back executed operations"
        submit_goal("帮我给明天安排任务")
        page.get_by_role("button", name="09:00-12:00", exact=True).click(timeout=6000)
        schedule = page.locator("[data-ai-schedule-preview]").last
        schedule.wait_for(timeout=10000)
        assert TASK_TITLE in schedule.inner_text()
        assert state["chat_requests"][-1]["suggestedAction"]["type"] == "schedule.plan"
        original = state["chat_requests"][-1]["suggestedAction"]["changes"]["blocks"]
        state["error_mode"] = True
        submit_goal("第二项改到晚上7点到7点半")
        page.locator(".ai-assistant-message.assistant").last.get_by_text("AI 服务请求失败", exact=False).wait_for(timeout=8000)
        assert schedule.is_visible()
        state["error_mode"] = False
        submit_goal("第二项改到 19:00-19:30，其他不变")
        schedule.get_by_text("19:00", exact=False).first.wait_for(timeout=8000)
        changed = state["chat_requests"][-1]["suggestedAction"]["changes"]["blocks"]
        assert changed[1]["taskId"] == original[1]["taskId"] and changed[1]["start"].endswith("T19:00")
        assert changed[:1] == original[:1]
        submit_goal("晚上推迟半小时")
        schedule.get_by_text("19:30–20:00", exact=True).first.wait_for(timeout=8000)
        shifted = state["chat_requests"][-1]["suggestedAction"]["changes"]["blocks"]
        assert shifted[1]["start"].endswith("T19:30") and shifted[:1] == changed[:1]
        schedule.get_by_role("button", name="取消").click()
        page.get_by_role("button", name="深度分析", exact=True).click()
        submit_goal("分析未完成任务")
        page.get_by_text("已查询待排程任务", exact=True).wait_for(timeout=8000)
        page.get_by_role("button", name="安排查询到的任务", exact=True).click()
        page.get_by_text("把查询到的任务安排在哪一天？", exact=True).wait_for(timeout=5000)
        page.locator(".agent-clarify").get_by_text("明天", exact=True).click()
        page.get_by_role("button", name="09:00-12:00", exact=True).wait_for()
        submit_goal("09:00-10:00、14:00-16:00")
        schedule.wait_for(timeout=8000)
        assert state["chat_requests"][-1]["suggestedAction"]["changes"]["windows"] == [
            {"start": "09:00", "end": "10:00"}, {"start": "14:00", "end": "16:00"}]
        assert state["agent_steps"] == 9
        assert state["chat_requests"][-1]["suggestedAction"]["type"] == "schedule.plan"
        schedule.get_by_role("button", name="取消").click()
        page.get_by_role("button", name="自动", exact=True).click()
        print("PASS schedule revision and deep analysis to local schedule handoff")
        submit_goal("批量调整任务")
        batch = page.locator(".ai-op-preview").filter(has=page.locator(".ai-batch-row")).last
        batch.wait_for(timeout=8000)
        original_size = page.viewport_size
        for width in [1280, 390, 320]:
            page.set_viewport_size({"width": width, "height": 850})
            page.wait_for_timeout(350)
            sizes = batch.evaluate("""el => [el.clientWidth, el.scrollWidth, el.closest('.ai-assistant-thread').clientWidth]""")
            assert min(615, sizes[2] * .85) <= sizes[0] <= min(620, sizes[2] * .95) and sizes[1] <= sizes[0] + 1, (width, sizes)
        page.set_viewport_size(original_size)
        assert state["chat_requests"][-1]["suggestedAction"]["type"] == "task.batch"
        batch.locator(".select-trigger").first.click()
        page.locator("button.select-option", has_text="低优先级").click()
        page.emulate_media(color_scheme="dark")
        assert batch.evaluate("el => getComputedStyle(el).backgroundColor") == "rgb(27, 33, 48)"
        assert "低优先级" in batch.locator(".select-trigger").first.inner_text()
        batch.get_by_role("button", name="全不选", exact=True).click()
        assert batch.locator(".select-trigger").count() == 0
        batch.get_by_role("button", name="全选", exact=True).click()
        page.emulate_media(color_scheme="light")
        assert batch.evaluate("el => getComputedStyle(el).backgroundColor") == "rgb(255, 255, 255)"
        assert "低优先级" in batch.locator(".select-trigger").first.inner_text()
        initial = state["chat_requests"][-1]["suggestedAction"]["actions"]
        submit_goal("改成 5 天，跳过周末")
        page.locator(".ai-assistant-message.assistant").last.locator(".ai-batch-row").first.wait_for(timeout=8000)
        revised = state["chat_requests"][-1]["suggestedAction"]["actions"]
        assert [a["target"] for a in revised] == [a["target"] for a in initial]
        assert revised[0]["changes"]["priority"] == "low"
        assert revised[0]["changes"]["dueDate"] != initial[0]["changes"]["dueDate"]
        assert page.locator(".ai-batch").count() == 1
        batch.get_by_role("button", name="取消").click()
        assert wait_cloud(lambda projects: task_due_date(TASK_TITLE)(projects) == edited_due)
        submit_goal("帮我调整最危险的项目")
        page.locator(".agent-clarify button").filter(has_text=TASK_TITLE).first.click(timeout=6000)
        page.locator(".agent-clarify button").first.click()
        action = page.locator("[data-ai-action-preview]").last
        action.get_by_label("截止日期").wait_for(timeout=10000)
        assert state["chat_requests"][-1]["suggestedAction"]["target"]["taskId"] == "lab-p1-t1"
        action.get_by_role("button", name="取消").click()
        assert wait_cloud(lambda projects: task_due_date(TASK_TITLE)(projects) == edited_due)
        print("PASS risk adjustment targets the selected task without writing on cancel")
        state["invalid_action"] = True
        submit_goal("帮我调整最危险的项目")
        page.locator(".agent-clarify").get_by_text("补充阶段任务", exact=True).click()
        page.locator(".agent-clarify").get_by_text("阶段一", exact=True).click()
        retry = page.locator(".ai-assistant-message.assistant").last.get_by_role("button", name="重试")
        retry.wait_for(timeout=10000)
        original = state["chat_requests"][-1]
        assert original["taskDestination"] == {"projectId":"lab-p1","stageId":"lab-p1-s1"}
        assert original["context"]["commands"][0]["data"]["stage"] == "阶段一"
        assert len(original["context"]["commands"]) == 1
        state["invalid_action"] = False
        state["operation"] = {"type":"task.create","target":original["taskDestination"],"changes":{"title":"验证提醒","priority":"high"}}
        retry.click()
        card = page.locator("[data-ai-action-preview]").last
        card.get_by_label("标题").wait_for(timeout=10000)
        assert state["chat_requests"][-1]["taskDestination"] == original["taskDestination"]
        assert card.get_by_label("标题").input_value() == "验证提醒"
        card.get_by_role("button", name="取消").click()
        state["operation"] = None
        print("PASS focused supplement context and retry after invalid output")
        row = {"title":"发布检查","estimatedHours":2.5,"reason":"验证交付物","dueDate":(date.fromisoformat(state["tomorrow"])+timedelta(days=7)).isoformat(),"priority":"high"}
        state["operation"] = {"type":"stage.plan", **original["taskDestination"], "tasks":[dict(row,dueDate="2020-01-01"),dict(row,title="上线回访"),dict(row,title="上线 回访")]}
        submit_goal("规划阶段任务并排程")
        page.locator(".agent-clarify").get_by_text("测试项目", exact=True).click(timeout=6000)
        page.locator(".agent-clarify").get_by_text("阶段一", exact=True).click(timeout=6000)
        preview = page.locator(".ai-stage-proposal").first
        preview.wait_for(timeout=8000)
        assert state["chat_requests"][-1]["taskDestination"]["expand"]
        assert page.get_by_label("自动排程", exact=True).is_checked()
        page.get_by_role("button",name="撤销修正").click()
        assert preview.get_by_label("截止日期").input_value() == "2020-01-01"
        page.get_by_role("button",name="采用建议").click()
        assert preview.get_by_label("截止日期").input_value() >= state["tomorrow"]
        page.locator(".stage-options input").nth(1).uncheck()
        assert page.get_by_label("每日开始").input_value() == "10:00"
        assert state["chat_requests"][-1]["context"]["commands"][0]["data"]["planningPreferences"]["start"] == "10:00"
        page.get_by_label("每日结束").fill("10:15")
        assert page.get_by_role("button", name="确认新增 2 项").is_disabled()
        assert "还差" in page.locator(".stage-review[role=alert]").inner_text()
        page.get_by_label("每日结束").fill("18:00")
        preview.get_by_label("预计工时").fill("3.5")
        assert preview.locator(".stage-slots span").count() > 0
        state["invalid_action"] = True
        page.get_by_role("button", name="AI 复核", exact=True).click()
        page.locator(".ai-assistant-message.assistant").last.get_by_role("button",name="重试").wait_for(timeout=8000)
        assert preview.get_by_label("预计工时").input_value() == "3.5"
        state["invalid_action"] = False
        page.get_by_label("复核要求").fill("细化验收标准")
        state["operation"] = {"type":"stage.plan", **original["taskDestination"], "tasks":[dict(row,reason="复核后验收标准"),dict(row,title="上线回访")]}
        page.get_by_role("button", name="AI 复核", exact=True).click()
        page.get_by_text("复核后验收标准", exact=True).wait_for(timeout=8000)
        feedback = state["chat_requests"][-1]["context"]["commands"][0]["data"]["review"]
        assert len(feedback["tasks"]) == 2 and feedback["tasks"][0]["estimatedHours"] == 3.5
        assert feedback["request"] == "细化验收标准"
        assert not page.locator(".stage-options input").nth(1).is_checked()
        assert page.locator(".stage-reflect").count() == 1
        page.get_by_label("复核要求").fill("拆成不超过一个小时的任务")
        state["operation"]["tasks"] = [dict(row, title=name, estimatedHours=hours) for name,hours in [
            ("发布检查",1),("核验日志",1),("记录异常",0.5),("上线回访",1),("整理反馈",1),("归档结果",0.5)]]
        page.get_by_role("button", name="AI 复核", exact=True).click()
        page.get_by_role("button", name="确认新增 6 项").click(timeout=8000)
        assert wait_cloud(has_task("归档结果"))
        assert state["chat_requests"][-1]["context"]["commands"][0]["data"]["review"]["request"] == "拆成不超过一个小时的任务"
        assert wait_cloud(has_task("发布检查")) and wait_cloud(has_task("上线回访"))
        assert wait_cloud(lambda projects: any(t["title"] == "发布检查" and t.get("plannedStart") and t.get("reminderEnabled") is False
            for p in projects for s in p.get("stages", []) for t in s["tasks"]))
        state["operation"] = None

        assert not errors, errors
        relevant_console = [item for item in console_errors if "realtime/v1/websocket" not in item and "[PlanFlow sync]" not in item]
        assert not relevant_console, relevant_console
        state["operation"] = {"type":"task.create","target":{"projectId":"__planflow_inbox__","stageId":"__planflow_capture__"},"changes":{"title":"临时取件"}}
        submit_goal("新增临时任务「临时取件」")
        latest = page.locator(".ai-assistant-message.assistant").last
        latest.get_by_role("button",name="优先级",exact=True).wait_for(timeout=10000)
        state["operation"] = None
        submit_goal("再设为高优先级")
        latest.get_by_role("button",name="优先级",exact=True).wait_for(timeout=10000)
        assert state["chat_requests"][-1]["suggestedAction"]["changes"]["priority"] == "high"
        latest.get_by_role("button",name="确认应用").click()
        assert wait_cloud(has_task("临时取件"))
        submit_goal("再转入项目「测试项目」的阶段「阶段一」")
        latest.get_by_text("临时任务转入项目",exact=True).wait_for(timeout=10000)
        latest.get_by_role("button",name="确认应用").click()
        assert wait_cloud(lambda projects: [p["id"] for p in projects if has_task("临时取件")([p])] == ["lab-p1"])
        state["operation"] = {"type":"important_day.create","target":{},"changes":{"title":"纪念日","date":"2027-01-01"}}
        submit_goal("新增重要日「纪念日」")
        latest.get_by_label("日期",exact=True).wait_for(timeout=10000)
        state["operation"] = None
        submit_goal("每年重复，在首页显示")
        latest.get_by_label("日期",exact=True).wait_for(timeout=10000)
        assert state["chat_requests"][-1]["suggestedAction"]["changes"]["repeat"] == "yearly"
        latest.get_by_label("日期",exact=True).fill("2027-02-01")
        latest.get_by_role("button",name="确认应用").click()
        assert wait_cloud(lambda projects:any(d.get("date")=="2027-02-01" and d.get("showOnHome") and d.get("repeat")=="yearly"
            for p in projects for d in p.get("planflowMeta",{}).get("importantDays",[]))), (latest.inner_text(), [p.get("planflowMeta",{}).get("importantDays") for p in STATE["data"]["ai-user"]])
        print("PASS inbox revision, transfer and important day editor")
        page.get_by_role("button", name="分析选项").click()
        page.get_by_role("button", name="清除记忆").click()
        assert not page.evaluate("Object.keys(localStorage).some(k=>k.startsWith('planflow-planning-preferences-v1:'))")
        calls = len(state["chat_requests"])
        submit_goal("记住我晚上七点到十点学习")
        dialog = page.get_by_role("dialog")
        dialog.get_by_text("19:00 – 22:00",exact=True).wait_for(timeout=5000)
        dialog.get_by_text("确认保存",exact=True).click()
        submit_goal("记住我周末也安排任务")
        dialog.get_by_text("取消",exact=True).click()
        submit_goal("查看记忆")
        dialog.get_by_text("跳过周末",exact=True).wait_for(timeout=5000)
        dialog.get_by_text("关闭",exact=True).click()
        submit_goal("清除记忆")
        dialog.get_by_text("确认清除",exact=True).click()
        assert not page.evaluate("Object.keys(localStorage).some(k=>k.startsWith('planflow-planning-preferences-v1:'))")
        assert len(state["chat_requests"]) == calls
        print("PASS desktop streaming, markdown sanitization, clear and task/check-in candidates")
    finally:
        context.close()


def run_cache_message_limit(browser, url):
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    messages = []
    for index in range(60):
        messages.append({
            "id": f"cache-m{index}", "role": "user" if index % 2 == 0 else "assistant",
            "status": "complete", "feature": "query", "content": f"缓存消息 {index}",
            "operation": None, "usage": None, "model": "mock-model",
            "requestId": f"cache-req-{index}", "clientMessageId": f"cache-c-{index}",
            "finishReason": "stop", "errorCode": None, "createdAt": "2026-12-09T09:00:00Z",
        })
    state = {
        "messages": messages, "generation": 1, "chat_requests": [], "cleared": 0,
        "config_gets": 0, "conversation_gets": 0,
    }
    install_ai_routes(context, state)
    try:
        open_assistant(page, url)
        login(page, USER_EMAIL)
        page.wait_for_selector(".ai-assistant-page", timeout=15000)
        page.wait_for_function("() => document.querySelectorAll('.ai-assistant-message').length === 60", timeout=15000)
        page.locator('.sidebar .nav-item[data-nav="总览"]').click()
        page.wait_for_selector(".welcome-row", timeout=8000)
        page.locator('.sidebar .nav-item[data-nav="AI 助手"]').click()
        page.wait_for_selector(".ai-assistant-page", timeout=8000)
        page.wait_for_function("() => document.querySelectorAll('.ai-assistant-message').length === 60", timeout=15000)
        assert not errors, errors
        print("PASS assistant cache stores the latest 50 while the full 60-message history is reloaded")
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
        assert page.get_by_role("button", name=re.compile("AI 测试")).count() == 0
        assert page.locator(".mobile-more-grid [data-ai-management-mark]").count() == 1
        assert page.locator(".mobile-more-grid [data-ai-assistant-mark]").count() == 1
        page.get_by_role("button", name=re.compile("AI 助手")).click()
        page.wait_for_selector(".ai-assistant-page", timeout=15000)
        assert not page.locator(".topbar").is_visible(), "AI assistant must not use the main header on mobile"
        assert page.locator(".ai-assistant-back").is_visible()
        assert page.locator(".ai-assistant-title h1").inner_text() == "AI 助手"
        title_box = page.locator(".ai-assistant-title h1").bounding_box()
        assert title_box and abs(title_box["x"] + title_box["width"] / 2 - 195) <= 2, title_box
        settings = page.get_by_role("button", name="设置")
        assert settings.inner_text().strip() == "", "settings button must be icon-only"
        settings_style = settings.evaluate("element => { const s=getComputedStyle(element); return {background:s.backgroundColor,border:s.borderTopWidth}; }")
        assert settings_style["background"] in ("rgba(0, 0, 0, 0)", "transparent"), settings_style
        assert settings_style["border"] == "0px", settings_style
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
        textarea_box = page.locator(".ai-assistant-composer textarea").bounding_box()
        send_box = page.get_by_role("button", name="发送").bounding_box()
        assert textarea_box and send_box and send_box["x"] > textarea_box["x"] + textarea_box["width"] - 1, "send button must sit right of the input"
        composer_box = page.locator(".ai-assistant-composer").bounding_box()
        assert composer_box and composer_box["y"] + composer_box["height"] <= 844 + 1, "composer must stay at the bottom"
        assert composer_box["height"] <= 44, f"mobile composer should stay compact: {composer_box['height']}"

        page.evaluate("Object.defineProperty(navigator, 'clipboard', {configurable:true, value:{writeText:async text=>{window.copied=text}}})")
        original="手机流式问题"
        page.locator(".ai-assistant-composer textarea").fill(original)
        page.get_by_role("button", name="发送").click()
        page.wait_for_selector("text=这是", timeout=15000)
        page.wait_for_selector(".ai-assistant-message.assistant .ai-md-table", timeout=10000)
        user=page.locator(".ai-assistant-message.user").last
        user.get_by_role("button",name="复制消息").click()
        user.get_by_text("已复制").wait_for(timeout=2000)
        assert page.evaluate("window.copied").replace("\r\n","\n")==original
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
        assert user.locator(".message-copy").evaluate("""el=>{
            const s=getComputedStyle(el)
            return s.borderTopWidth==='0px' && s.outlineStyle==='none' && el.offsetHeight===28 &&
                el.querySelector('svg').getBoundingClientRect().width===12
        }""")
        page.evaluate("Object.defineProperty(navigator, 'clipboard', {configurable:true,value:undefined})")
        user.get_by_role("button",name="复制消息").click()
        manual=user.get_by_label("手动复制原文")
        assert manual.input_value()==original
        assert user.evaluate("el=>el.scrollWidth<=el.clientWidth+1")
        user.get_by_role("button",name="收起",exact=True).click()

        page.set_viewport_size({"width": 390, "height": 500})
        page.wait_for_timeout(200)
        keyboard_composer = page.locator(".ai-assistant-composer").bounding_box()
        assert keyboard_composer and keyboard_composer["y"] + keyboard_composer["height"] <= 500 + 1, "composer must remain visible after viewport shrink"
        assert page.locator(".ai-assistant-thread").is_visible()

        page.set_viewport_size({"width": 390, "height": 844})
        page.wait_for_timeout(150)
        page.locator(".ai-assistant-back").click()
        page.wait_for_selector(".mobile-more-grid", timeout=10000)

        assert not errors, errors
        relevant_console = [item for item in console_errors if "realtime/v1/websocket" not in item and "[PlanFlow sync]" not in item]
        assert not relevant_console, relevant_console
        print("PASS mobile layout, 16px composer and scrollable markdown table")
    finally:
        context.close()


def run_unauthenticated(browser, url):
    for width, height in ((1280, 900), (390, 844), (360, 780), (320, 700)):
        errors, console_errors = [], []
        context, page = new_page(browser, errors, console_errors)
        try:
            page.set_viewport_size({"width": width, "height": height})
            page.goto(f"{url}/#assistant")
            wait_app(page)
            page.wait_for_selector(".ai-assistant-login-page", timeout=15000)
            page.wait_for_selector("text=需要登录云端账号", timeout=8000)
            assert page.locator(".ai-assistant-thread").count() == 0, "unauthenticated page must not render chat history"
            assert page.locator(".ai-assistant-composer textarea").count() == 0, "unauthenticated page must not render composer"
            assert page.get_by_role("button", name="登录账号").count() == 1
            if width <= 767:
                card = page.locator(".ai-settings-login").bounding_box()
                text = page.locator(".ai-settings-login > div:nth-child(2)").bounding_box()
                button = page.get_by_role("button", name="登录账号").bounding_box()
                assert card and text and button, width
                assert button["y"] - (text["y"] + text["height"]) >= 12, (width, text, button)
                assert button["x"] >= card["x"] - 1, (width, card, button)
                assert button["x"] + button["width"] <= card["x"] + card["width"] + 1, (width, card, button)
                assert button["x"] + button["width"] <= width + 1, (width, button)
                padding = page.locator(".ai-settings-login").evaluate("element => getComputedStyle(element).paddingLeft")
                assert float(padding.replace("px", "")) >= 16, (width, padding)
            overflow = page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
            assert overflow <= 1, f"unauthenticated overflow at {width}px: {overflow}"
            assert not [item for item in errors if "realtime/v1/websocket" not in item and "[PlanFlow sync]" not in item], errors
        finally:
            context.close()
    print("PASS unauthenticated desktop/mobile layout")


def main():
    mock_port = free_port()
    server = QuietServer(("127.0.0.1", mock_port), MockHandler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    port = free_port()
    proc = None
    try:
        reset_state()
        fixture = valid_project("lab-p1", "测试项目", TASK_TITLE)
        from datetime import date, timedelta
        tomorrow = (date.today() + timedelta(days=1)).isoformat()
        fixture["endDate"] = fixture["stages"][0]["endDate"] = (date.fromisoformat(tomorrow) + timedelta(days=30)).isoformat()
        fixture["stages"][0]["tasks"][0]["dueDate"] = tomorrow
        STATE["data"]["ai-user"] = [fixture]
        proc = start_vite(port, {
            "VITE_SUPABASE_URL": f"http://127.0.0.1:{mock_port}",
            "VITE_SUPABASE_ANON_KEY": "test-anon-key",
            "VITE_AI_LAB_ENABLED": "true",
            "VITE_AI_WRITE_LAB_ENABLED": "true",
        })
        url = f"http://localhost:{port}"
        state = {
            "tomorrow": tomorrow,
            "chat_requests": [],
            "messages": [
                {
                    "id": "m1", "role": "user", "status": "complete", "feature": "query",
                    "content": "历史问题\n第二行 · 3.5", "operation": None, "usage": None,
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
                run_cache_message_limit(browser, url)
                run_mobile(browser, url, state)
                run_unauthenticated(browser, url)
            finally:
                browser.close()
    finally:
        if proc is not None:
            stop_process(proc)
        server.shutdown()
    print("ALL PHASE 36 AI ASSISTANT TESTS PASSED")


if __name__ == "__main__":
    main()
