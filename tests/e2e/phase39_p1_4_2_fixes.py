"""P1-4.2 regression: AI cancel hit area, timeline drag-out cancel, Android back navigation and review editing.

Android PWA is simulated with an Android user agent and a display-mode
standalone matchMedia shim. This does not prove real Android system-back
behavior; that still requires a physical device.
"""

import copy
import datetime
import sys
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))

from phase1_fixes import (  # noqa: E402
    QuietServer, free_port, login, seed_local_projects, start_vite, stop_process, valid_project, wait_app,
)
from phase31_ai_config import (  # noqa: E402
    AI_USER, AiStoreHandler, ai_state, config, install_ai_mock, open_add, seed_cloud,
)

ANDROID_UA = (
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"
)
STANDALONE_SHIM = """
(() => {
  const original = window.matchMedia.bind(window);
  window.matchMedia = (query) => {
    if (query === '(display-mode: standalone)') {
      return {
        matches: true, media: query, onchange: null,
        addListener() {}, removeListener() {}, addEventListener() {},
        removeEventListener() {}, dispatchEvent() { return false; },
      };
    }
    return original(query);
  };
})();
"""


def mobile_context(browser, width=390, height=844, android=False, standalone=False):
    context = browser.new_context(
        viewport={"width": width, "height": height},
        is_mobile=True,
        has_touch=True,
        user_agent=ANDROID_UA if android else None,
    )
    if standalone:
        context.add_init_script(STANDALONE_SHIM)
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    return context, page, errors


def touch_tap(page, context, locator):
    box = locator.bounding_box()
    assert box
    cdp = context.new_cdp_session(page)
    x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
    cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": x, "y": y}]})
    page.wait_for_timeout(50)
    cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    page.wait_for_timeout(450)


def schedule_fixture():
    today = datetime.date.today().isoformat()
    project = valid_project("sched-1", "拖出取消测试", "已安排任务")
    base = project["stages"][0]["tasks"][0]
    base["id"] = "sched-1-t1"
    base["title"] = "已安排任务"
    base["plannedStart"] = f"{today}T09:00"
    base["plannedEnd"] = f"{today}T10:00"
    pending = copy.deepcopy(base)
    pending["id"] = "sched-1-t2"
    pending["title"] = "待安排任务"
    pending["plannedStart"] = ""
    pending["plannedEnd"] = ""
    project["stages"][0]["tasks"] = [base, pending]
    return [project]


def task_plan(page, task_id):
    return page.evaluate(
        """(taskId) => {
          const projects = JSON.parse(localStorage.getItem('planflow-v1-projects'));
          for (const project of projects) for (const stage of project.stages) {
            const task = stage.tasks.find(item => item.id === taskId);
            if (task) return {
              plannedStart: task.plannedStart || '',
              plannedEnd: task.plannedEnd || '',
              title: task.title,
              status: task.status,
            };
          }
          return null;
        }""",
        task_id,
    )


def review_fixture():
    project = valid_project("review-1", "复盘项目", "复盘任务")
    meta = {
        "id": "__planflow_meta__", "title": "PlanFlow 计划数据", "description": "",
        "category": "系统", "color": "#6d75df", "priority": "low", "status": "archived",
        "startDate": "", "endDate": "", "stages": [], "isSystem": True,
        "planflowMeta": {
            "reviews": [{
                "id": "rev-1", "weekStart": "2026-12-07", "done": "完成 A",
                "unfinished": "B", "reasons": "C", "next": "D",
                "createdAt": "2026-12-10T09:00:00Z",
            }],
        },
    }
    return [project, meta]


def test_ai_cancel_mobile(browser, cloud_url):
    context, page, errors = mobile_context(browser)
    state = ai_state([config("cfg-mobile", "移动服务", is_default=False, last_test_status="ok")])
    install_ai_mock(context, state)
    seed_cloud()
    try:
        page.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page)
        page.locator('.mobile-bottom-nav [data-page="more"]').click()
        page.locator('.mobile-account-panel').get_by_role("button", name="登录", exact=True).click()
        page.wait_for_selector("text=登录 PlanFlow", timeout=8000)
        page.locator("input[type=email]").fill(f"{AI_USER}@test.com")
        page.locator("input[type=password]").fill("password1")
        page.locator(".modal").get_by_role("button", name="登录", exact=True).click()
        page.wait_for_selector("text=登录 PlanFlow", state="detached", timeout=10000)
        page.locator('.mobile-more-list [data-page="ai"]').click()
        page.locator('[data-ai-tab="services"]').click()
        panel = page.locator('[data-ai-page]')
        panel.wait_for(timeout=10000)
        card = panel.locator('[data-ai-config-id="cfg-mobile"]')
        card.wait_for(timeout=10000)
        assert card.get_attribute("data-ai-default") == "false"

        modal = open_add(page, panel)
        hidden = modal.locator('[data-ai-default-flag]')
        box = hidden.bounding_box()
        assert box and box["width"] <= 18 and box["height"] <= 18, box
        hidden.check()
        touch_tap(page, context, modal.locator('[data-ai-action="cancel"]'))
        page.wait_for_selector("[data-ai-service-modal]", state="detached", timeout=5000)
        assert page.locator('[data-ai-config-id="cfg-mobile"]').get_attribute("data-ai-default") == "false"
        writes = [
            call for call in state["calls"]
            if call["method"] == "POST" and (call["path"] == "/api/ai/configs" or call["path"].endswith("/default"))
        ]
        assert writes == [], writes
        modal = open_add(page, panel)
        assert modal.locator('[data-ai-default-flag]').is_checked() is False
        assert not errors
        print("PASS mobile AI cancel does not set default; hidden checkbox hit area is bounded")
    finally:
        context.close()


def test_ai_cancel_desktop(browser, cloud_url):
    errors = []
    context = browser.new_context(viewport={"width": 1440, "height": 900})
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    state = ai_state([config("cfg-mobile", "移动服务", is_default=False, last_test_status="ok")])
    install_ai_mock(context, state)
    seed_cloud()
    try:
        page.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, f"{AI_USER}@test.com")
        page.locator('.sidebar .nav-item[data-nav="AI 管理"]').click()
        page.locator('[data-ai-tab="services"]').click()
        panel = page.locator('[data-ai-page]')
        panel.wait_for(timeout=10000)
        modal = open_add(page, panel)
        modal.locator('[data-ai-action="cancel"]').click()
        page.wait_for_selector("[data-ai-service-modal]", state="detached", timeout=5000)
        writes = [call for call in state["calls"] if call["method"] == "POST"]
        assert writes == [], writes
        assert not errors
        print("PASS desktop AI cancel unchanged")
    finally:
        context.close()


def test_schedule_desktop_drag_out(browser, url):
    context = browser.new_context(viewport={"width": 1440, "height": 900})
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    try:
        seed_local_projects(page, url, schedule_fixture())
        page.goto(f"{url}/#schedule", wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector(".schedule-block", timeout=8000)
        block = page.locator(".schedule-block", has_text="已安排任务").first
        block.drag_to(page.locator(".unscheduled-panel"))
        page.wait_for_timeout(500)
        plan = task_plan(page, "sched-1-t1")
        assert plan["plannedStart"] == "" and plan["plannedEnd"] == "", plan
        assert plan["status"] == "todo" and plan["title"] == "已安排任务"
        assert page.locator(".unscheduled-task", has_text="已安排任务").count() == 1
        assert not errors
        print("PASS desktop drag to unscheduled board clears plan only")
    finally:
        context.close()


def test_schedule_desktop_drag_out_anywhere(browser, url):
    context = browser.new_context(viewport={"width": 1440, "height": 900})
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    try:
        seed_local_projects(page, url, schedule_fixture())
        page.goto(f"{url}/#schedule", wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector(".schedule-block", timeout=8000)
        page.locator(".schedule-block", has_text="已安排任务").first.drag_to(page.locator(".schedule-heading"))
        page.wait_for_timeout(500)
        plan = task_plan(page, "sched-1-t1")
        assert plan["plannedStart"] == "" and plan["plannedEnd"] == "", plan
        assert not errors
        print("PASS desktop drag outside the timeline clears plan")
    finally:
        context.close()


def drag_block_outside(page, context, mode="end"):
    if not page.locator(".unscheduled-panel").is_visible():
        page.locator(".phone-plan-summary button").click()
    block = page.locator(".schedule-block", has_text="已安排任务").first
    block.scroll_into_view_if_needed()
    box = block.bounding_box()
    assert box
    panel = page.locator(".unscheduled-panel").bounding_box()
    assert panel
    cdp = context.new_cdp_session(page)
    sx, sy = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
    tx, ty = panel["x"] + panel["width"] / 2, panel["y"] + 80
    cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": sx, "y": sy, "radiusX": 2, "radiusY": 2, "force": 1}]})
    page.wait_for_timeout(340)
    for step in range(1, 9):
        cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": sx + (tx - sx) * step / 8, "y": sy + (ty - sy) * step / 8, "radiusX": 2, "radiusY": 2, "force": 1}]})
        page.wait_for_timeout(24)
    if mode == "end":
        cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    elif mode == "cancel":
        cdp.send("Input.dispatchTouchEvent", {"type": "touchCancel", "touchPoints": []})
    else:
        page.keyboard.press("Escape")
        cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    page.wait_for_timeout(600)


def synthetic_drag(page, source, outside=True, escape=False):
    data_transfer = page.evaluate_handle("() => new DataTransfer()")
    source.dispatch_event("dragstart", {"dataTransfer": data_transfer})
    page.wait_for_timeout(60)
    if outside:
        page.evaluate("""() => {
          const event = new DragEvent('dragover', {bubbles: true, cancelable: true, clientX: 4, clientY: 4});
          window.dispatchEvent(event);
        }""")
    if escape:
        page.keyboard.press("Escape")
    source.dispatch_event("dragend", {"dataTransfer": data_transfer})
    page.wait_for_timeout(400)


def test_schedule_desktop_resize_and_escape_do_not_cancel(browser, url):
    context = browser.new_context(viewport={"width": 1440, "height": 900})
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    try:
        seed_local_projects(page, url, schedule_fixture())
        page.goto(f"{url}/#schedule", wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector(".schedule-block", timeout=8000)
        block = page.locator(".schedule-block", has_text="已安排任务").first
        synthetic_drag(page, block.locator(".schedule-resize-start"), outside=True, escape=False)
        plan = task_plan(page, "sched-1-t1")
        assert plan["plannedStart"] != "" and plan["plannedEnd"] != "", plan
        synthetic_drag(page, block, outside=True, escape=True)
        plan = task_plan(page, "sched-1-t1")
        assert plan["plannedStart"] != "" and plan["plannedEnd"] != "", plan
        assert not errors
        print("PASS desktop resize-out and Escape do not clear the plan")
    finally:
        context.close()


def test_schedule_mobile_drag_out(browser, url):
    context, page, errors = mobile_context(browser)
    try:
        seed_local_projects(page, url, schedule_fixture())
        page.goto(f"{url}/#schedule", wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector(".schedule-block", timeout=8000)
        drag_block_outside(page, context, "end")
        plan = task_plan(page, "sched-1-t1")
        assert plan["plannedStart"] == "" and plan["plannedEnd"] == "", plan
        assert plan["status"] == "todo"
        assert not errors
        print("PASS mobile drag out of timeline clears plan")
    finally:
        context.close()


def test_schedule_mobile_cancel_does_not_clear(browser, url):
    for mode in ("cancel", "escape"):
        context, page, errors = mobile_context(browser)
        try:
            seed_local_projects(page, url, schedule_fixture())
            page.goto(f"{url}/#schedule", wait_until="domcontentloaded")
            wait_app(page)
            page.wait_for_selector(".schedule-block", timeout=8000)
            drag_block_outside(page, context, mode)
            plan = task_plan(page, "sched-1-t1")
            assert plan["plannedStart"] != "" and plan["plannedEnd"] != "", (mode, plan)
            assert not errors
        finally:
            context.close()
    print("PASS mobile pointercancel and Escape do not clear the plan")


def test_android_pwa_overlay_and_secondary(browser, url):
    context, page, errors = mobile_context(browser, android=True, standalone=True)
    try:
        page.goto(url, wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_timeout(400)
        page.locator(".bell-btn").click()
        page.wait_for_selector(".notification-panel", timeout=5000)
        page.wait_for_timeout(300)
        page.evaluate("history.back()")
        page.wait_for_timeout(500)
        assert page.locator(".notification-panel").count() == 0
        assert page.url.endswith("#home")

        page.locator('.mobile-bottom-nav [data-page="more"]').click()
        page.wait_for_selector(".mobile-more-grid", timeout=5000)
        page.locator('.mobile-more-list [data-page="settings"]').click()
        page.wait_for_selector('[data-storage="panel"]', timeout=8000)
        page.evaluate("history.back()")
        page.wait_for_timeout(500)
        assert page.url.endswith("#more")
        assert not errors
        print("PASS Android PWA layers keep priority; secondary pages use normal history")
    finally:
        context.close()


def open_cold_page(context, url, route):
    page = context.new_page()
    page.goto(f"{url}/#{route}", wait_until="domcontentloaded")
    wait_app(page)
    return page


def test_review_history_mobile_spacing(browser, url):
    for width in (320, 360, 390, 430):
        context, seed_page, errors = mobile_context(browser, width=width, height=780)
        try:
            seed_local_projects(seed_page, url, review_fixture())
            page = open_cold_page(context, url, "reviews")
            page.wait_for_selector(".review-history-list article", timeout=8000)
            head = page.locator(".review-history-head").bounding_box()
            first = page.locator(".review-history-list article").first.bounding_box()
            assert head and first
            gap = first["y"] - (head["y"] + head["height"])
            assert gap >= 10, (width, gap)
            overflow = page.evaluate("document.documentElement.scrollWidth - window.innerWidth")
            assert overflow <= 1, (width, overflow)
            assert not errors
        finally:
            context.close()
    print("PASS mobile review history keeps a clear gap above the first review card")


def test_review_history_desktop_spacing_unchanged(browser, url):
    errors = []
    context = browser.new_context(viewport={"width": 1440, "height": 900})
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    try:
        seed_local_projects(page, url, review_fixture())
        page.goto(f"{url}/#reviews", wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector(".review-history-list article", timeout=8000)
        margin = page.locator(".review-history-list").evaluate("element => getComputedStyle(element).marginTop")
        assert margin == "0px", margin
        overflow = page.evaluate("document.documentElement.scrollWidth - window.innerWidth")
        assert overflow <= 1, overflow
        assert not errors
        print("PASS desktop review history spacing remains unchanged")
    finally:
        context.close()


def test_android_pwa_review_edit_back(browser, url):
    context, seed_page, errors = mobile_context(browser, android=True, standalone=True)
    try:
        seed_local_projects(seed_page, url, review_fixture())
        page = open_cold_page(context, url, "reviews")
        page.wait_for_selector(".review-history-panel", timeout=8000)
        assert_route(page, "reviews", 2)
        page.locator('[aria-label="编辑复盘"]').first.click()
        page.wait_for_selector(".modal", timeout=5000)
        assert "编辑复盘" in page.locator(".modal").inner_text()
        page.evaluate("history.back()")
        page.wait_for_timeout(450)
        assert page.locator(".modal").count() == 0
        assert page.url.endswith("#reviews")
        assert page.locator(".review-history-panel").is_visible()
        page.evaluate("history.back()")
        page.wait_for_timeout(450)
        assert_route(page, "stats", 1)
        assert not errors
        print("PASS review edit back closes modal first, then returns to parent")
    finally:
        context.close()


def test_android_pwa_review_edit_focus_back(browser, url):
    context, seed_page, errors = mobile_context(browser, android=True, standalone=True)
    try:
        seed_local_projects(seed_page, url, review_fixture())
        page = open_cold_page(context, url, "reviews")
        page.wait_for_selector(".review-history-panel", timeout=8000)
        page.locator('[aria-label="编辑复盘"]').first.click()
        page.wait_for_selector(".modal", timeout=5000)
        textarea = page.locator(".modal textarea").first
        textarea.fill("未保存的复盘草稿")
        page.evaluate("history.back()")
        page.wait_for_timeout(400)
        assert page.locator(".modal").count() == 1
        assert page.url.endswith("#reviews")
        assert textarea.input_value() == "未保存的复盘草稿"
        page.evaluate("history.back()")
        page.wait_for_timeout(450)
        assert page.locator(".modal").count() == 0
        assert page.url.endswith("#reviews")
        page.evaluate("history.back()")
        page.wait_for_timeout(450)
        assert_route(page, "stats", 1)
        assert not errors
        print("PASS review edit first back blurs, second closes modal, third returns to parent")
    finally:
        context.close()


def test_android_chrome_review_edit_back(browser, url):
    context, seed_page, errors = mobile_context(browser, android=True, standalone=False)
    try:
        seed_local_projects(seed_page, url, review_fixture())
        page = open_cold_page(context, url, "reviews")
        page.wait_for_selector(".review-history-panel", timeout=8000)
        page.locator('[aria-label="编辑复盘"]').first.click()
        page.wait_for_selector(".modal", timeout=5000)
        page.evaluate("history.back()")
        page.wait_for_timeout(450)
        assert page.locator(".modal").count() == 0
        assert page.url.endswith("#reviews")
        page.evaluate("history.back()")
        page.wait_for_timeout(450)
        assert_route(page, "stats", 1)
        assert not errors
        print("PASS Android Chrome review edit back closes modal, no forced exit")
    finally:
        context.close()


def test_android_pwa_stats_edit_blur(browser, url):
    context, seed_page, errors = mobile_context(browser, android=True, standalone=True)
    try:
        seed_local_projects(seed_page, url, review_fixture())
        page = open_cold_page(context, url, "stats")
        page.wait_for_selector(".stats-grid", timeout=8000)
        assert_route(page, "stats", 1)
        textarea = page.locator(".review-form textarea").first
        textarea.fill("未保存的复盘草稿")
        page.evaluate("history.back()")
        page.wait_for_timeout(450)
        assert page.url.endswith("#stats")
        assert page.locator(".modal").count() == 0
        page.evaluate("history.back()")
        page.wait_for_timeout(450)
        assert_route(page, "more", 0)
        assert not errors
        print("PASS stats inline review edit first back blurs, second returns to parent")
    finally:
        context.close()


def assert_route(page, expected_page, expected_index):
    state = page.evaluate("history.state")
    assert state and state.get("planflowPage") == expected_page and state.get("planflowIndex") == expected_index, state
    assert page.url.endswith(f"#{expected_page}"), page.url


def test_android_pwa_multi_level_cold_start(browser, url):
    context, page, errors = mobile_context(browser, android=True, standalone=True)
    try:
        page.goto(f"{url}/#reviews", wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector(".review-history-panel", timeout=8000)
        assert_route(page, "reviews", 2)
        page.evaluate("history.back()")
        page.wait_for_timeout(400)
        assert_route(page, "stats", 1)
        page.wait_for_selector(".stats-grid", timeout=8000)
        page.evaluate("history.back()")
        page.wait_for_timeout(400)
        assert_route(page, "more", 0)
        page.wait_for_selector(".mobile-more-grid", timeout=8000)
        page.evaluate("history.forward()")
        page.wait_for_timeout(400)
        assert_route(page, "stats", 1)
        page.evaluate("history.forward()")
        page.wait_for_timeout(400)
        assert_route(page, "reviews", 2)
        assert not errors
    finally:
        context.close()

    context, page, errors = mobile_context(browser, android=True, standalone=True)
    try:
        page.goto(f"{url}/#data-management", wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector(".data-tabs", timeout=8000)
        assert_route(page, "data-management", 2)
        page.evaluate("history.back()")
        page.wait_for_timeout(400)
        assert_route(page, "settings", 1)
        page.evaluate("history.back()")
        page.wait_for_timeout(400)
        assert_route(page, "more", 0)
        assert not errors
    finally:
        context.close()

    context, page, errors = mobile_context(browser, android=True, standalone=True)
    try:
        page.goto(f"{url}/#assistant", wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector("[data-ai-assistant]", timeout=8000)
        assert_route(page, "assistant", 1)
        page.evaluate("history.back()")
        page.wait_for_timeout(400)
        assert_route(page, "more", 0)
        assert not errors
        print("PASS Android PWA cold-start chains follow real PAGE_PARENTS")
    finally:
        context.close()


def test_android_pwa_refresh_keeps_chain(browser, url):
    context, page, errors = mobile_context(browser, android=True, standalone=True)
    try:
        page.goto(f"{url}/#reviews", wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector(".review-history-panel", timeout=8000)
        length_before = page.evaluate("history.length")
        assert_route(page, "reviews", 2)
        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector(".review-history-panel", timeout=8000)
        assert page.evaluate("history.length") == length_before
        assert_route(page, "reviews", 2)
        page.evaluate("history.back()")
        page.wait_for_timeout(400)
        assert_route(page, "stats", 1)
        assert not errors
        print("PASS Android PWA refresh keeps the parent chain without duplication")
    finally:
        context.close()


def test_in_app_navigation_chain(browser, url):
    context, page, errors = mobile_context(browser, android=True, standalone=True)
    try:
        page.goto(url, wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_timeout(400)
        page.locator('.mobile-bottom-nav [data-page="more"]').click()
        page.wait_for_selector(".mobile-more-grid", timeout=5000)
        page.locator('.mobile-more-list [data-page="settings"]').click()
        page.wait_for_selector('[data-storage="panel"]', timeout=8000)
        page.locator('[data-storage="panel"]').get_by_role("button", name="管理数据", exact=True).click()
        page.wait_for_selector(".data-tabs", timeout=8000)
        assert_route(page, "data-management", 2)
        page.evaluate("history.back()")
        page.wait_for_timeout(400)
        assert_route(page, "settings", 1)
        page.evaluate("history.back()")
        page.wait_for_timeout(400)
        assert_route(page, "more", 0)
        page.evaluate("history.back()")
        page.wait_for_timeout(500)
        assert_route(page, "more", 0)
        assert page.locator(".toast").inner_text().strip() == "再按一次退出"
        assert not errors
        print("PASS in-app navigation uses one root entry and prompts at the primary root")
    finally:
        context.close()


def test_android_chrome_subpage_history(browser, url):
    context, page, errors = mobile_context(browser, android=True, standalone=False)
    try:
        page.goto(f"{url}/#settings", wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector('[data-storage="panel"]', timeout=8000)
        assert_route(page, "settings", 1)
        page.evaluate("history.back()")
        page.wait_for_timeout(500)
        assert_route(page, "more", 0)
        assert not errors
        print("PASS Android Chrome subpage back reaches parent")
    finally:
        context.close()


def test_android_chrome_root_back_prompts(browser, url):
    context, page, errors = mobile_context(browser, android=True, standalone=False)
    try:
        page.goto(url, wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_timeout(400)
        page.evaluate("history.back()")
        page.wait_for_timeout(700)
        assert page.url.endswith("#home"), page.url
        assert page.locator(".toast").inner_text().strip() == "再按一次退出"
        assert not errors
        print("PASS Android Chrome root back prompts before exit")
    finally:
        context.close()


def main():
    mock_port = free_port()
    server = QuietServer(("127.0.0.1", mock_port), AiStoreHandler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    local_proc = None
    cloud_proc = None
    try:
        local_port = free_port()
        local_proc = start_vite(local_port)
        local_url = f"http://localhost:{local_port}"
        cloud_port = free_port()
        cloud_proc = start_vite(cloud_port, {
            "VITE_SUPABASE_URL": f"http://127.0.0.1:{mock_port}",
            "VITE_SUPABASE_ANON_KEY": "test-anon-key",
        })
        cloud_url = f"http://localhost:{cloud_port}"
        with sync_playwright() as playwright:
            try:
                browser = playwright.chromium.launch(channel="chrome", headless=True)
            except Exception:
                browser = playwright.chromium.launch(headless=True)
            test_ai_cancel_mobile(browser, cloud_url)
            test_ai_cancel_desktop(browser, cloud_url)
            test_schedule_desktop_drag_out(browser, local_url)
            test_schedule_desktop_drag_out_anywhere(browser, local_url)
            test_schedule_desktop_resize_and_escape_do_not_cancel(browser, local_url)
            test_schedule_mobile_drag_out(browser, local_url)
            test_schedule_mobile_cancel_does_not_clear(browser, local_url)
            test_android_pwa_overlay_and_secondary(browser, local_url)
            test_android_pwa_multi_level_cold_start(browser, local_url)
            test_android_pwa_refresh_keeps_chain(browser, local_url)
            test_in_app_navigation_chain(browser, local_url)
            test_android_chrome_subpage_history(browser, local_url)
            test_android_chrome_root_back_prompts(browser, local_url)
            test_review_history_mobile_spacing(browser, local_url)
            test_review_history_desktop_spacing_unchanged(browser, local_url)
            test_android_pwa_review_edit_back(browser, local_url)
            test_android_pwa_review_edit_focus_back(browser, local_url)
            test_android_chrome_review_edit_back(browser, local_url)
            test_android_pwa_stats_edit_blur(browser, local_url)
            browser.close()
        print("ALL P1-4.2 TESTS PASSED")
    finally:
        if local_proc:
            stop_process(local_proc)
        if cloud_proc:
            stop_process(cloud_proc)
        server.shutdown()


if __name__ == "__main__":
    main()
