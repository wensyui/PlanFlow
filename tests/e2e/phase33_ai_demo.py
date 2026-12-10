"""Phase 33: AI management demo fallback, tab layout and form consistency.

Local demo mode uses no Supabase. The real-empty case uses Mock Supabase and
route interception; no real database or Provider is used.
"""

import json
import sys
import threading
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))

from phase1_fixes import (  # noqa: E402
    MockHandler, QuietServer, STATE, free_port, login, new_page, reset_state,
    start_vite, stop_process, valid_project, wait_app,
)
from phase31_ai_config import AI_USER, AI_PATTERN  # noqa: E402


def empty_ai_route(state):
    def handle(route, request):
        path = urlsplit(request.url).path
        state["calls"].append(path)
        if path == "/api/ai/configs":
            route.fulfill(status=200, content_type="application/json", body=json.dumps({"configs": []}))
            return
        if path == "/api/ai/usage/overview":
            zero = {"from": "2026-12-09", "to": "2026-12-09", "requests": 0, "inputTokens": 0, "cachedInputTokens": 0, "outputTokens": 0, "totalTokens": 0, "knownCostCny": 0, "unknownUsageCount": 0, "unknownCostCount": 0}
            route.fulfill(status=200, content_type="application/json", body=json.dumps({
                "timezone": "Asia/Shanghai", "generatedAt": "2026-12-09T10:00:00.000Z",
                "periods": {"today": zero, "week": zero, "month": zero, "all": zero},
                "trend": [], "breakdown": {"provider": [], "model": [], "feature": []},
            }))
            return
        if path == "/api/ai/pricing":
            route.fulfill(status=200, content_type="application/json", body=json.dumps({"prices": []}))
            return
        if path == "/api/ai/usage/events":
            route.fulfill(status=200, content_type="application/json", body=json.dumps({"events": [], "hasMore": False}))
            return
        route.fulfill(status=200, content_type="application/json", body=json.dumps({}))
    return handle


def failure_ai_route(state):
    def handle(route, request):
        state["calls"].append(urlsplit(request.url).path)
        route.fulfill(status=503, content_type="application/json", body=json.dumps({"error": "AI 服务暂不可用", "code": "ai_database_unavailable"}))
    return handle


def seed():
    reset_state()
    STATE["data"][AI_USER] = [valid_project("ai33-project", "A2 demo 测试项目")]


def goto_ai(page, url):
    page.goto(f"{url}/#ai", wait_until="domcontentloaded")
    wait_app(page)


def assert_tabs(page, width):
    tabs = page.locator("[data-ai-tab]")
    assert tabs.count() == 4
    page.wait_for_timeout(150)
    boxes = [tabs.nth(index).bounding_box() for index in range(4)]
    assert all(box is not None for box in boxes)
    widths = [box["width"] for box in boxes]
    assert tabs.nth(1).evaluate("el => getComputedStyle(el).borderLeftWidth") == "1px"
    active = page.locator('[data-ai-tab][aria-selected="true"]')
    assert active.count() == 1
    assert active.evaluate("el => getComputedStyle(el).boxShadow") != "none"
    assert max(widths) - min(widths) < 2, (width, widths)
    assert page.locator(".ai-tabs").evaluate("el => getComputedStyle(el).overflowX") in ("hidden", "visible")
    overflow = page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
    assert overflow <= 1, (width, overflow)


def test_local_demo_tabs_and_readonly(browser, url):
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    try:
        goto_ai(page, url)
        page.locator(".ai-demo-badge").first.wait_for(timeout=10000)
        assert page.locator("[data-ai-page]").count() == 1
        assert_tabs(page, 1440)
        assert page.locator(".ai-usage-card").count() == 4
        chart = page.locator("[data-ai-trend-chart]")
        chart.wait_for(timeout=5000)
        assert chart.locator(".ai-trend-line").count() == 1
        assert chart.locator(".ai-trend-area").count() == 1
        assert chart.locator(".ai-trend-axis-label").count() >= 5
        assert page.locator(".ai-usage-cards").evaluate("el => getComputedStyle(el).gap") == "16px"
        assert page.locator(".ai-breakdown-grid").evaluate("el => getComputedStyle(el).gap") == "16px"
        chart_box = chart.locator("svg").bounding_box()
        page.mouse.move(chart_box["x"] + chart_box["width"] * 0.55, chart_box["y"] + chart_box["height"] * 0.5)
        page.locator("[data-ai-trend-tooltip]").wait_for(timeout=5000)
        assert "¥" in page.locator("[data-ai-trend-tooltip]").inner_text()

        page.locator('[data-ai-tab="services"]').click()
        page.locator("[data-ai-demo-services]").wait_for(timeout=5000)
        assert page.locator("[data-ai-demo-services] button:not([disabled])").count() == 0

        page.locator('[data-ai-tab="pricing"]').click()
        page.locator(".ai-price-card").first.wait_for(timeout=5000)
        assert page.get_by_role("button", name="新增价格").is_disabled()
        assert page.locator("[data-ai-price-edit]").count() == 0

        page.locator('[data-ai-tab="usage"]').click()
        page.locator("[data-ai-usage-event]").first.wait_for(timeout=5000)
        assert page.get_by_role("button", name="补记用量").is_disabled()
        page.locator("[data-ai-usage-event]").first.click()
        page.locator("[data-ai-usage-drawer]").wait_for(timeout=5000)
        assert page.locator("[data-ai-delete]").count() == 0
        page.locator("[data-ai-usage-drawer]").get_by_role("button", name="关闭用量详情").click()

        # Settings must not contain the old AI entry.
        page.goto(f"{url}/#settings", wait_until="domcontentloaded")
        page.locator(".settings-panel").first.wait_for(timeout=5000)
        assert page.locator('[data-settings="ai"]').count() == 0
        assert page.get_by_text("打开 AI 管理").count() == 0

        assert not errors, errors
        print("PASS local demo covers all tabs, disables writes and removes Settings AI entry")
    finally:
        context.close()


def test_filter_control_style_and_mobile_tabs(browser, url):
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    try:
        goto_ai(page, url)
        page.locator(".ai-demo-badge").first.wait_for(timeout=10000)
        assert page.locator('.ai-page-title-mark [data-ai-management-mark]').count() == 1
        page.locator('[data-ai-tab="usage"]').click()
        page.locator("[data-ai-usage-event]").first.wait_for(timeout=5000)
        page.locator(".ai-usage-filters .select-trigger").last.click()
        feature_options = page.locator(".select-option").all_inner_texts()
        assert "拆解" not in feature_options, feature_options
        assert "操作候选" in feature_options, feature_options
        page.locator(".select-option").filter(has_text="操作候选").click()
        page.wait_for_timeout(150)
        assert page.locator("[data-ai-usage-event]").count() == 3
        styles = page.evaluate("""() => {
          const input = document.querySelector('.ai-usage-filters input');
          const select = document.querySelector('.ai-usage-filters .select-trigger');
          const read = el => { const s=getComputedStyle(el); return {height:s.height,borderRadius:s.borderRadius,fontSize:s.fontSize,fontWeight:s.fontWeight,background:s.backgroundColor,border:s.borderTopColor,padding:s.paddingLeft}; };
          return {input: read(input), select: read(select)};
        }""")
        assert styles["input"] == styles["select"], styles

        page.set_viewport_size({"width": 390, "height": 844})
        goto_ai(page, url)
        page.locator(".ai-demo-badge").first.wait_for(timeout=10000)
        assert page.locator('.ai-page-title-mark [data-ai-management-mark]').count() == 1
        assert_tabs(page, 390)
        page.locator('[data-ai-tab="usage"]').click()
        page.locator(".ai-mobile-filter-toggle").click()
        page.locator("[data-ai-usage-filter-form]").wait_for(timeout=5000)
        mobile_styles = page.evaluate("""() => {
          const input = document.querySelector('[data-ai-usage-filter-form] input');
          const select = document.querySelector('[data-ai-usage-filter-form] .select-trigger');
          const read = el => { const s=getComputedStyle(el); return {height:s.height,borderRadius:s.borderRadius,fontSize:s.fontSize,fontWeight:s.fontWeight,background:s.backgroundColor,padding:s.paddingLeft}; };
          return {input: read(input), select: read(select)};
        }""")
        assert mobile_styles["input"] == mobile_styles["select"], mobile_styles
        page.keyboard.press("Escape")

        page.set_viewport_size({"width": 320, "height": 700})
        goto_ai(page, url)
        page.locator(".ai-demo-badge").first.wait_for(timeout=10000)
        assert_tabs(page, 320)
        assert not errors, errors
        print("PASS AI filter controls match selects and tabs fit at 1440/390/320")
    finally:
        context.close()


def test_real_empty_is_not_demo(browser, cloud_url):
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    state = {"calls": []}
    context.route(AI_PATTERN, empty_ai_route(state))
    try:
        seed()
        goto_ai(page, cloud_url)
        login(page, f"{AI_USER}@test.com")
        page.locator('[data-ai-page]').wait_for(timeout=10000)
        page.locator('[data-ai-tab="services"]').click()
        page.get_by_text("还没有 AI 服务").wait_for(timeout=8000)
        assert page.locator(".ai-demo-badge").count() == 0
        page.locator('[data-ai-tab="pricing"]').click()
        page.get_by_text("还没有 AI 服务").wait_for(timeout=8000)
        page.locator('[data-ai-tab="usage"]').click()
        page.get_by_text("还没有用量记录").wait_for(timeout=8000)
        assert page.locator(".ai-demo-badge").count() == 0
        assert not errors, errors
        print("PASS successful empty API responses stay real empty states")
    finally:
        context.close()


def test_api_failure_uses_visible_demo(browser, cloud_url):
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    state = {"calls": []}
    context.route(AI_PATTERN, failure_ai_route(state))
    try:
        seed()
        goto_ai(page, cloud_url)
        login(page, f"{AI_USER}@test.com")
        page.locator("[data-ai-page]").wait_for(timeout=10000)
        page.locator(".ai-demo-badge").first.wait_for(timeout=10000)
        assert "AI 服务暂不可用" in page.locator(".ai-demo-notice").inner_text()
        assert page.locator(".ai-usage-card").count() == 4
        page.locator('[data-ai-tab="usage"]').click()
        page.locator("[data-ai-usage-event]").first.wait_for(timeout=8000)
        assert page.get_by_role("button", name="补记用量").is_disabled()
        assert not errors, errors
        print("PASS API failure shows demo content with an explicit error and disabled writes")
    finally:
        context.close()


def test_demo_switches_back_to_real_after_api_recovers(browser, cloud_url):
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    state = {"calls": [], "fail": True}
    empty = empty_ai_route(state)

    def handle(route, request):
        if state["fail"]:
            route.fulfill(status=503, content_type="application/json", body=json.dumps({"error": "AI 服务暂不可用", "code": "ai_database_unavailable"}))
        else:
            empty(route, request)

    context.route(AI_PATTERN, handle)
    try:
        seed()
        goto_ai(page, cloud_url)
        login(page, f"{AI_USER}@test.com")
        page.locator(".ai-demo-badge").first.wait_for(timeout=10000)
        state["fail"] = False
        page.locator(".page-actions .secondary-btn").first.click()
        page.locator(".ai-demo-badge").first.wait_for(state="detached", timeout=10000)
        page.locator('[data-ai-tab="services"]').click()
        page.get_by_text("还没有 AI 服务").wait_for(timeout=8000)
        assert not errors, errors
        print("PASS demo fallback automatically switches back to real empty data after API recovery")
    finally:
        context.close()


def main():
    mock_port = free_port()
    server = QuietServer(("127.0.0.1", mock_port), MockHandler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    local_port, cloud_port = free_port(), free_port()
    local_proc = cloud_proc = None
    try:
        local_proc = start_vite(local_port)
        cloud_proc = start_vite(cloud_port, {
            "VITE_SUPABASE_URL": f"http://127.0.0.1:{mock_port}",
            "VITE_SUPABASE_ANON_KEY": "test-anon-key",
        })
        local_url = f"http://localhost:{local_port}"
        cloud_url = f"http://localhost:{cloud_port}"
        with sync_playwright() as playwright:
            try:
                browser = playwright.chromium.launch(channel="chrome", headless=True)
            except Exception:
                browser = playwright.chromium.launch(headless=True)
            try:
                test_local_demo_tabs_and_readonly(browser, local_url)
                test_filter_control_style_and_mobile_tabs(browser, local_url)
                test_real_empty_is_not_demo(browser, cloud_url)
                test_api_failure_uses_visible_demo(browser, cloud_url)
                test_demo_switches_back_to_real_after_api_recovers(browser, cloud_url)
            finally:
                browser.close()
        print("ALL PHASE 33 AI DEMO/UI TESTS PASSED")
    finally:
        if local_proc:
            stop_process(local_proc)
        if cloud_proc:
            stop_process(cloud_proc)
        server.shutdown()


if __name__ == "__main__":
    main()
