"""Phase 32: P1-3A2 AI usage ledger and pricing UI.

Uses Mock Supabase auth and Playwright route interception for /api/ai/**.
No real Supabase, AI provider, or provider call is used.
"""

import json
import re
import sys
import threading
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
from phase31_ai_config import AI_USER, AI_PATTERN, config  # noqa: E402

NOW = "2026-12-09T10:00:00.000Z"


def price(pid="price-1", model="deepseek-chat", current=True):
    return {
        "id": pid,
        "userId": AI_USER,
        "providerConfigId": "cfg-1",
        "model": model,
        "currency": "CNY",
        "inputPricePerMillion": 0.5,
        "cachedInputPricePerMillion": None,
        "outputPricePerMillion": 2,
        "fxRateToCny": 1,
        "fxRateDate": "2026-12-01",
        "pricingVersion": f"v-{pid}",
        "effectiveFrom": "2026-12-01T00:00:00.000Z",
        "effectiveTo": None if current else "2026-12-09T00:00:00.000Z",
        "createdAt": NOW,
    }


def usage_event(eid="event-1", source="manual", cost=True):
    return {
        "id": eid,
        "userId": AI_USER,
        "requestId": "11111111-1111-4111-8111-111111111111",
        "providerConfigId": "cfg-1",
        "providerKey": "openai_compatible",
        "providerName": "测试服务",
        "protocol": "openai_compatible",
        "model": "deepseek-chat",
        "feature": "query",
        "status": "success",
        "inputTokens": 1000,
        "cachedInputTokens": 0,
        "outputTokens": 100,
        "totalTokens": 1100,
        "usageSource": source,
        "pricingId": "price-1" if cost else None,
        "pricingVersion": "v-price-1" if cost else None,
        "priceCurrency": "CNY" if cost else None,
        "inputPricePerMillion": 0.5 if cost else None,
        "cachedInputPricePerMillion": None,
        "outputPricePerMillion": 2 if cost else None,
        "fxRateToCny": 1 if cost else None,
        "inputCostCny": 0.0005 if cost else None,
        "cachedInputCostCny": 0 if cost else None,
        "outputCostCny": 0.0002 if cost else None,
        "totalCostCny": 0.0007 if cost else None,
        "costStatus": "estimated" if cost else "unknown",
        "latencyMs": 120,
        "errorCode": None,
        "occurredAt": NOW,
        "createdAt": NOW,
    }


def summary(requests=0, tokens=0, cost=0.0, unknown_usage=0, unknown_cost=0):
    return {
        "from": "2026-12-09",
        "to": "2026-12-09",
        "requests": requests,
        "inputTokens": tokens,
        "cachedInputTokens": 0,
        "outputTokens": 0,
        "totalTokens": tokens,
        "knownCostCny": cost,
        "unknownUsageCount": unknown_usage,
        "unknownCostCount": unknown_cost,
    }


def overview(events, stats_limited=False):
    total = summary(len(events), sum(event["totalTokens"] or 0 for event in events), sum(event["totalCostCny"] or 0 for event in events), sum(1 for event in events if event["costStatus"] == "unknown"))
    result = {
        "timezone": "Asia/Shanghai",
        "generatedAt": NOW,
        "periods": {"today": total, "week": total, "month": total, "all": total},
        "trend": [
            {"date": f"2026-12-{day:02d}" if day <= 9 else f"2026-11-{day:02d}", "requests": 1 if day == 9 else 0, "totalTokens": 1100 if day == 9 else 0, "knownCostCny": 0.0007 if day == 9 else 0, "unknownCostCount": 0}
            for day in range(10, 0, -1)
        ] + [{"date": f"2026-11-{day:02d}", "requests": 0, "totalTokens": 0, "knownCostCny": 0, "unknownCostCount": 0} for day in range(30, 10, -1)],
        "breakdown": {
            "provider": [{"key": "openai_compatible", "label": "测试服务", "requests": len(events), "totalTokens": sum(event["totalTokens"] or 0 for event in events), "knownCostCny": sum(event["totalCostCny"] or 0 for event in events), "unknownCostCount": sum(1 for event in events if event["costStatus"] == "unknown")}],
            "model": [{"key": "deepseek-chat", "label": "deepseek-chat", "requests": len(events), "totalTokens": sum(event["totalTokens"] or 0 for event in events), "knownCostCny": sum(event["totalCostCny"] or 0 for event in events), "unknownCostCount": sum(1 for event in events if event["costStatus"] == "unknown")}],
            "feature": [{"key": "query", "label": "query", "requests": len(events), "totalTokens": sum(event["totalTokens"] or 0 for event in events), "knownCostCny": sum(event["totalCostCny"] or 0 for event in events), "unknownCostCount": sum(1 for event in events if event["costStatus"] == "unknown")}],
        },
    }
    if stats_limited:
        result["statsLimited"] = True
        result["statsLimit"] = 20000
    return result


def install_ai2_mock(context, state):
    def handle(route, request):
        path = urlsplit(request.url).path
        method = request.method
        auth = request.headers.get("authorization") or ""
        state["calls"].append({"method": method, "path": path, "auth": auth})
        try:
            body = request.post_data_json or {}
        except Exception:
            body = {}
        if auth != f"Bearer token-{AI_USER}":
            route.fulfill(status=401, content_type="application/json", body=json.dumps({"error": "登录状态失效", "code": "invalid_token"}))
            return
        if path == "/api/ai/rates" and method == "POST":
            assert body["id"] == "cfg-1"
            state["forced"] = bool(body.get("force"))
            if state.get("simulate_failure"):
                route.fulfill(json={"mode":"official","failed":True,"edition":None,"history":[],
                                    "failures":[{"source":"Markdown","code":"TIMEOUT","ms":10000},
                                                {"source":"Supabase","code":"DB_RPC_400","ms":11800}]})
                return
            state["mode"] = body.get("mode", state.get("mode", "official"))
            row = {"id": "version-1", "checked_at": "2026-12-16T02:00:00Z", "effective_at": "2026-12-09T02:00:00Z",
                   "rates": {"deepseek-flash": {"peak": {"input": 2, "cached": .04, "output": 8},
                                                "offpeak": {"input": 1, "cached": .02, "output": 4}}}}
            route.fulfill(json={"mode": state["mode"], "edition": row, "history": [row], "failed": False})
            return
        if path == "/api/ai/status":
            route.fulfill(status=200, content_type="application/json", body=json.dumps({"chatEnabled": False, "protocols": ["openai_compatible"], "keyStorage": "encrypted"}))
            return
        if path == "/api/ai/configs":
            route.fulfill(status=200, content_type="application/json", body=json.dumps({"configs": state["configs"]}))
            return
        if path == "/api/ai/pricing" and method == "GET":
            cfg = parse_qs(urlsplit(request.url).query).get("providerConfigId", [""])[0]
            route.fulfill(status=200, content_type="application/json", body=json.dumps({"prices": [p for p in state["prices"] if p["providerConfigId"] == cfg]}))
            return
        if path == "/api/ai/pricing" and method == "POST":
            item = price(f"price-{len(state['prices']) + 1}", body.get("model", "deepseek-chat"))
            item.update({
                "inputPricePerMillion": body.get("inputPricePerMillion", 0),
                "cachedInputPricePerMillion": body.get("cachedInputPricePerMillion"),
                "outputPricePerMillion": body.get("outputPricePerMillion", 0),
                "effectiveFrom": body.get("effectiveFrom", NOW),
                "effectiveTo": None,
            })
            state["prices"].insert(0, item)
            route.fulfill(status=201, content_type="application/json", body=json.dumps({"price": item}))
            return
        if path == "/api/ai/pricing" and method == "PATCH":
            target = next((item for item in state["prices"] if item["id"] == body.get("id")), None)
            if not target:
                route.fulfill(status=404, content_type="application/json", body=json.dumps({"error": "价格记录不存在", "code": "ai_pricing_not_found"}))
                return
            if target["effectiveTo"] is not None:
                route.fulfill(status=409, content_type="application/json", body=json.dumps({"error": "历史价格不可编辑", "code": "ai_pricing_history_readonly"}))
                return
            target["inputPricePerMillion"] = body.get("inputPricePerMillion")
            target["cachedInputPricePerMillion"] = body.get("cachedInputPricePerMillion")
            target["outputPricePerMillion"] = body.get("outputPricePerMillion")
            route.fulfill(status=200, content_type="application/json", body=json.dumps({"price": target}))
            return
        if path == "/api/ai/usage/overview":
            route.fulfill(status=200, content_type="application/json", body=json.dumps(overview(state["events"], state.get("statsLimited", False))))
            return
        if path == "/api/ai/usage/events":
            query = parse_qs(urlsplit(request.url).query)
            limit = int(query.get("limit", ["50"])[0])
            offset = int(query.get("offset", ["0"])[0])
            items = state["events"][offset:offset + limit]
            route.fulfill(status=200, content_type="application/json", body=json.dumps({"events": items, "hasMore": offset + limit < len(state["events"])}))
            return
        if path == "/api/ai/usage/manual" and method == "DELETE":
            query = parse_qs(urlsplit(request.url).query)
            target = next((event for event in state["events"] if event["id"] == query.get("id", [""])[0]), None)
            if not target:
                route.fulfill(status=404, content_type="application/json", body=json.dumps({"error": "用量记录不存在", "code": "ai_usage_not_found"}))
                return
            if target["usageSource"] != "manual":
                route.fulfill(status=403, content_type="application/json", body=json.dumps({"error": "自动记录不可删除", "code": "ai_usage_immutable"}))
                return
            state["events"] = [event for event in state["events"] if event["id"] != target["id"]]
            route.fulfill(status=200, content_type="application/json", body=json.dumps({"id": target["id"]}))
            return
        if path == "/api/ai/usage/void" and method == "POST":
            target = next((event for event in state["events"] if event["id"] == body.get("id")), None)
            if not target:
                route.fulfill(status=404, content_type="application/json", body=json.dumps({"error": "用量记录不存在", "code": "ai_usage_not_found"}))
                return
            if target["usageSource"] != "manual":
                route.fulfill(status=403, content_type="application/json", body=json.dumps({"error": "自动记录不可作废", "code": "ai_usage_immutable"}))
                return
            state["events"] = [event for event in state["events"] if event["id"] != target["id"]]
            route.fulfill(status=200, content_type="application/json", body=json.dumps({"event": {**target, "voidedAt": NOW}}))
            return
        if path == "/api/ai/usage/manual" and method == "POST":
            item = usage_event(f"event-{len(state['events']) + 1}", "manual", True)
            item.update({
                "requestId": body.get("requestId", "11111111-1111-4111-8111-111111111111"),
                "model": body.get("model", "deepseek-chat"),
                "feature": body.get("feature", "query"),
                "status": body.get("status", "success"),
                "occurredAt": body.get("occurredAt", NOW),
                "inputTokens": body.get("inputTokens"),
                "cachedInputTokens": body.get("cachedInputTokens"),
                "outputTokens": body.get("outputTokens"),
                "totalTokens": (body.get("inputTokens") or 0) + (body.get("outputTokens") or 0) if body.get("inputTokens") is not None and body.get("outputTokens") is not None else None,
            })
            state["events"].insert(0, item)
            route.fulfill(status=201, content_type="application/json", body=json.dumps({"event": item, "duplicate": False}))
            return
        route.fulfill(status=404, content_type="application/json", body=json.dumps({"error": "not mocked", "code": "not_found"}))

    context.route(AI_PATTERN, handle)


def seed():
    reset_state()
    STATE["data"][AI_USER] = [valid_project("ai2-project", "A2 测试项目")]


def goto_ai(page, cloud_url):
    page.goto(f"{cloud_url}/#ai", wait_until="domcontentloaded")
    wait_app(page)


def mobile_login(page):
    page.get_by_role("button", name="登录账号").first.click()
    page.wait_for_selector("text=登录 PlanFlow", timeout=8000)
    page.locator("input[type=email]").fill(f"{AI_USER}@test.com")
    page.locator("input[type=password]").fill("password1")
    page.locator(".modal").get_by_role("button", name="登录", exact=True).click()
    page.wait_for_selector("text=登录 PlanFlow", state="detached", timeout=10000)


def test_ai_workspace_pricing_usage_and_drawer(browser, cloud_url):
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    state = {"configs": [config("cfg-1", "测试服务")], "prices": [], "events": [], "calls": []}
    install_ai2_mock(context, state)
    try:
        seed()
        goto_ai(page, cloud_url)
        login(page, f"{AI_USER}@test.com")
        page.locator('[data-ai-tab="overview"]').wait_for(timeout=10000)
        assert page.locator(".ai-usage-card").count() == 4
        assert page.locator("[data-ai-page]").count() == 1
        overflow = page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
        assert overflow <= 1, overflow

        page.locator('[data-ai-tab="pricing"]').click()
        page.get_by_role("button", name="新增价格").first.click()
        modal = page.locator("[data-ai-price-form]")
        modal.wait_for(timeout=5000)
        modal.locator("[data-ai-price-model]").fill("deepseek-chat")
        modal.locator("[data-ai-price-input]").fill("0.5")
        modal.locator("[data-ai-price-output]").fill("2")
        modal.locator("[data-ai-price-save]").click()
        modal.wait_for(state="detached", timeout=8000)
        page.locator(".ai-price-card").filter(has_text="deepseek-chat").wait_for(timeout=8000)
        assert page.locator(".ai-price-card").count() == 1
        assert "¥0.5" in page.locator(".ai-price-card").first.inner_text()

        page.locator("[data-ai-price-edit]").first.click()
        edit_dialog = page.locator(".modal").filter(has_text="编辑当前价格")
        edit_dialog.wait_for(timeout=5000)
        edit_modal = edit_dialog.locator("[data-ai-price-form]")
        assert edit_modal.locator("[data-ai-price-model]").count() == 0
        assert "生效时间" in edit_modal.inner_text() and "只读" in edit_modal.inner_text()
        edit_modal.locator("[data-ai-price-input]").fill("0.8")
        edit_modal.locator("[data-ai-price-save]").click()
        edit_modal.wait_for(state="detached", timeout=8000)
        page.locator(".ai-price-card").filter(has_text="¥0.8").wait_for(timeout=8000)
        assert page.locator(".ai-price-card").count() == 1
        assert len(state["prices"]) == 1

        page.locator('[data-ai-tab="usage"]').click()
        page.locator("[data-ai-usage]").wait_for(timeout=8000)
        page.get_by_role("button", name="补记用量").first.click()
        backfill = page.locator("[data-ai-backfill]")
        backfill.wait_for(timeout=5000)
        backfill.locator("[data-ai-backfill-model]").fill("deepseek-chat")
        backfill.locator("[data-ai-backfill-input]").fill("1000")
        backfill.locator("[data-ai-backfill-output]").fill("100")
        assert backfill.locator("[data-ai-backfill-cached]").input_value() == "0"
        page.locator("[data-ai-backfill-preview]").wait_for(timeout=5000)
        assert "¥0.001000" in page.locator("[data-ai-backfill-preview]").inner_text()
        backfill.locator("[data-ai-backfill-input]").fill("")
        assert "无法计算" in page.locator("[data-ai-backfill-preview]").inner_text()
        backfill.locator("[data-ai-backfill-input]").fill("1000")
        assert "¥0.001000" in page.locator("[data-ai-backfill-preview]").inner_text()
        backfill.locator("[data-ai-backfill-save]").click()
        backfill.wait_for(state="detached", timeout=8000)
        page.locator("[data-ai-usage-event]").wait_for(timeout=8000)
        assert page.locator("[data-ai-usage-event]").count() == 1
        page.locator("[data-ai-usage-event]").first.click()
        page.locator("[data-ai-usage-drawer]").wait_for(timeout=5000)
        assert "deepseek-chat" in page.locator("[data-ai-usage-drawer]").inner_text()
        page.locator("[data-ai-delete]").click()
        delete_modal = page.locator(".modal").filter(has_text="删除补记")
        delete_modal.wait_for(timeout=5000)
        delete_modal.locator("[data-ai-delete-confirm]").click()
        delete_modal.wait_for(state="detached", timeout=8000)
        page.get_by_text("还没有用量记录").wait_for(timeout=8000)
        assert state["events"] == []

        page.locator('[data-ai-tab="overview"]').click()
        page.get_by_text("还没有用量记录").first.wait_for(timeout=8000)
        assert not errors, errors
        assert not [item for item in console_errors if "/api/ai/" in item]
        print("PASS AI workspace price edit, backfill preview, delete and stats refresh")
    finally:
        context.close()


def test_ai_workspace_mobile(browser, cloud_url):
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    state = {"configs": [config("cfg-1", "测试服务")], "prices": [price()], "events": [usage_event()], "calls": []}
    install_ai2_mock(context, state)
    page.set_viewport_size({"width": 390, "height": 844})
    try:
        seed()
        goto_ai(page, cloud_url)
        mobile_login(page)
        page.locator('[data-ai-tab="overview"]').wait_for(timeout=10000)
        assert page.locator(".ai-usage-card").count() == 4
        overflow = page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
        assert overflow <= 1, overflow
        page.locator('[data-ai-tab="usage"]').click()
        page.locator("[data-ai-usage-card]").wait_for(timeout=8000)
        assert page.locator(".ai-usage-desktop").is_hidden()
        page.get_by_role("button", name="补记用量").first.click()
        backfill = page.locator("[data-ai-backfill]")
        backfill.wait_for(timeout=5000)
        backfill.locator("[data-ai-backfill-model]").fill("deepseek-chat")
        backfill.locator("[data-ai-backfill-input]").fill("1000")
        backfill.locator("[data-ai-backfill-output]").fill("100")
        assert backfill.locator("[data-ai-backfill-cached]").input_value() == "0"
        page.locator("[data-ai-backfill-preview]").wait_for(timeout=5000)
        assert "¥0.000700" in page.locator("[data-ai-backfill-preview]").inner_text()
        overflow = page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
        assert overflow <= 1, overflow
        backfill.get_by_role("button", name="取消").click()
        backfill.wait_for(state="detached", timeout=5000)
        page.locator(".ai-mobile-filter-toggle").click()
        page.get_by_role("dialog").filter(has_text="筛选用量").wait_for(timeout=5000)
        page.get_by_role("button", name="完成").click()
        page.locator("[data-ai-usage-card]").first.click()
        page.locator("[data-ai-usage-drawer]").wait_for(timeout=5000)
        assert page.locator("[data-ai-usage-drawer]").bounding_box()["width"] <= 391
        assert not errors, errors
        print("PASS AI workspace mobile cards, filter sheet and full-screen detail")
    finally:
        context.close()


def test_ai_workspace_320(browser, cloud_url):
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    state = {"configs": [config("cfg-1", "测试服务")], "prices": [price()], "events": [usage_event()], "calls": []}
    install_ai2_mock(context, state)
    page.set_viewport_size({"width": 320, "height": 700})
    try:
        seed()
        goto_ai(page, cloud_url)
        mobile_login(page)
        page.locator('[data-ai-tab="overview"]').wait_for(timeout=10000)
        overflow = page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
        assert overflow <= 1, overflow
        assert page.locator(".ai-usage-cards").bounding_box()["width"] <= 320
        page.locator('[data-ai-tab="pricing"]').click()
        page.get_by_role("button", name="新增价格").first.click()
        page.locator("[data-ai-price-form]").wait_for(timeout=5000)
        overflow = page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
        assert overflow <= 1, overflow
        assert not errors, errors
        print("PASS AI workspace 320px layout without horizontal overflow")
    finally:
        context.close()


def test_automatic_usage_cannot_be_deleted(browser, cloud_url):
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    state = {"configs": [config("cfg-1", "测试服务")], "prices": [price()], "events": [usage_event(source="provider")], "calls": []}
    install_ai2_mock(context, state)
    try:
        seed()
        goto_ai(page, cloud_url)
        login(page, f"{AI_USER}@test.com")
        page.locator('[data-ai-tab="usage"]').click()
        page.locator("[data-ai-usage-event]").first.wait_for(timeout=8000)
        page.locator("[data-ai-usage-event]").first.click()
        page.locator("[data-ai-usage-drawer]").wait_for(timeout=5000)
        assert page.locator("[data-ai-delete]").count() == 0
        assert not errors, errors
        print("PASS automatic usage has no delete action")
    finally:
        context.close()


def test_overview_stats_limit_notice(browser, cloud_url):
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    state = {"configs": [config("cfg-1", "测试服务")], "prices": [price()], "events": [usage_event()], "calls": [], "statsLimited": True}
    install_ai2_mock(context, state)
    try:
        seed()
        goto_ai(page, cloud_url)
        login(page, f"{AI_USER}@test.com")
        notice = page.get_by_text("当前统计最多覆盖 20,000 条记录")
        notice.wait_for(timeout=8000)
        assert "更早的记录未计入统计" in notice.inner_text()
        assert not errors, errors
        print("PASS overview reports the 20000-record stats limit")
    finally:
        context.close()


def test_official_pricing(browser, cloud_url):
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    state = {"configs": [dict(config("cfg-1", "DeepSeek"), baseUrl="https://api.deepseek.com")],
             "prices": [], "events": [], "calls": []}
    install_ai2_mock(context, state)
    try:
        seed()
        goto_ai(page, cloud_url)
        login(page, f"{AI_USER}@test.com")
        page.locator('[data-ai-tab="pricing"]').click()
        panel = page.locator(".official-rates")
        panel.get_by_text("deepseek-flash", exact=True).first.wait_for(timeout=6000)
        assert "0.04" in panel.inner_text()
        panel.get_by_role("button", name="立即更新").click()
        panel.get_by_role("button", name="立即更新").wait_for()
        assert state["forced"]
        panel.locator(".select-trigger").click()
        page.locator(".select-option", has_text="锁定当前价目表").click()
        panel.get_by_text("已锁定当前版本", exact=False).wait_for(timeout=5000)
        assert state["mode"] == "locked"
        page.set_viewport_size({"width": 320, "height": 740})
        page.wait_for_timeout(350)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), page.evaluate("""()=>[...document.querySelectorAll('body *')].filter(e=>e.getBoundingClientRect().right>321).map(e=>[e.className,e.getBoundingClientRect().right]).slice(-14)""")
        state["simulate_failure"] = True
        panel.get_by_role("button", name="立即更新").click()
        panel.get_by_text("数据库保存失败").wait_for(timeout=5000)
        panel.get_by_text("查看诊断信息").click()
        for width in [320,360,390,430,1280,1440]:
            page.set_viewport_size({"width":width,"height":800})
            page.wait_for_timeout(300)
            assert panel.get_by_text("DB_RPC_400").is_visible()
            assert panel.evaluate("el=>el.scrollWidth<=el.clientWidth+1 && el.getBoundingClientRect().right<=innerWidth+1"),width
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"),width
        state["simulate_failure"] = False
        panel.get_by_role("button", name="立即更新").click()
        panel.locator(".rate-table").first.wait_for(timeout=5000)
        assert not panel.locator(".rate-notice").count()
        assert not errors, errors
        print("PASS official rate table, forced refresh, lock and mobile width")
    finally:
        context.close()


def main():
    mock_port = free_port()
    server = QuietServer(("127.0.0.1", mock_port), MockHandler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    port = free_port()
    proc = None
    try:
        proc = start_vite(port, {
            "VITE_SUPABASE_URL": f"http://127.0.0.1:{mock_port}",
            "VITE_SUPABASE_ANON_KEY": "test-anon-key",
        })
        cloud_url = f"http://localhost:{port}"
        with sync_playwright() as playwright:
            try:
                browser = playwright.chromium.launch(channel="chrome", headless=True)
            except Exception:
                browser = playwright.chromium.launch(headless=True)
            try:
                test_official_pricing(browser, cloud_url)
                test_ai_workspace_pricing_usage_and_drawer(browser, cloud_url)
                test_ai_workspace_mobile(browser, cloud_url)
                test_ai_workspace_320(browser, cloud_url)
                test_automatic_usage_cannot_be_deleted(browser, cloud_url)
                test_overview_stats_limit_notice(browser, cloud_url)
            finally:
                browser.close()
        print("ALL PHASE 32 AI USAGE UI TESTS PASSED")
    finally:
        if proc:
            stop_process(proc)
        server.shutdown()


if __name__ == "__main__":
    main()
