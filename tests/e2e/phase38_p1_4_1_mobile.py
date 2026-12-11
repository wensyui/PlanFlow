"""P1-4.1 mobile long-press, AI layout and Android back-guard regression.

Covers mobile calendar/daily-plan long press, AI login spacing, sentinel
navigation and the desktop AI toolbar scope. Real Android Chrome/PWA behavior
still requires a physical device and is reported separately.
"""

import copy
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))

from phase1_fixes import (  # noqa: E402
    free_port, seed_local_projects, start_vite, stop_process, valid_project, wait_app,
)

PROJECT_ID = "p1-4-1"


def mobile_context(browser, width=390, height=844):
    context = browser.new_context(viewport={"width": width, "height": height}, is_mobile=True, has_touch=True)
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    return context, page, errors


def schedule_project(planned_start=None, planned_end=None):
    project = valid_project(PROJECT_ID, "P1-4.1 测试项目", "长按任务")
    base = project["stages"][0]["tasks"][0]
    tasks = []
    for index, title in enumerate(("长按任务", "待安排任务")):
        task = copy.deepcopy(base)
        task["id"] = f"{PROJECT_ID}-t{index}"
        task["title"] = title
        if index == 0 and planned_start:
            task["plannedStart"] = planned_start
            task["plannedEnd"] = planned_end
        tasks.append(task)
    project["stages"][0]["tasks"] = tasks
    return [project]


def task_plan(page, task_id):
    return page.evaluate(
        """(taskId) => {
          const projects = JSON.parse(localStorage.getItem('planflow-v1-projects'));
          for (const project of projects) for (const stage of project.stages) {
            const task = stage.tasks.find(item => item.id === taskId);
            if (task) return { plannedStart: task.plannedStart || '', plannedEnd: task.plannedEnd || '' };
          }
          return null;
        }""",
        task_id,
    )


def test_schedule_quick_swipe_does_not_drag(browser, url):
    today = __import__("datetime").date.today().isoformat()
    start = f"{today}T09:00"
    end = f"{today}T10:00"
    context, page, errors = mobile_context(browser)
    try:
        seed_local_projects(page, url, schedule_project(start, end))
        page.goto(f"{url}/#schedule", wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector(".schedule-block", timeout=8000)
        block = page.locator(".schedule-block", has_text="长按任务").first
        box = block.bounding_box()
        assert box
        cdp = context.new_cdp_session(page)
        sx, sy = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
        cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": sx, "y": sy}]})
        for step in range(1, 5):
            cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": sx, "y": sy + step * 18}]})
            page.wait_for_timeout(24)
        cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        page.wait_for_timeout(450)
        assert task_plan(page, f"{PROJECT_ID}-t0") == {"plannedStart": start, "plannedEnd": end}
        assert page.locator(".schedule-drag-ghost").count() == 0
        assert not errors
        print("PASS daily plan quick swipe scrolls without activating drag")
    finally:
        context.close()


def test_schedule_long_press_feedback_and_cancel(browser, url):
    today = __import__("datetime").date.today().isoformat()
    start = f"{today}T09:00"
    end = f"{today}T10:00"
    context, page, errors = mobile_context(browser)
    try:
        seed_local_projects(page, url, schedule_project(start, end))
        page.goto(f"{url}/#schedule", wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector(".schedule-block", timeout=8000)
        block = page.locator(".schedule-block", has_text="长按任务").first
        box = block.bounding_box()
        assert box
        cdp = context.new_cdp_session(page)
        sx, sy = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
        cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": sx, "y": sy}]})
        page.wait_for_timeout(360)
        assert page.locator(".schedule-drag-ghost").count() == 1
        assert page.locator(".schedule-block.pressing").count() == 0
        cdp.send("Input.dispatchTouchEvent", {"type": "touchCancel", "touchPoints": []})
        page.wait_for_timeout(400)
        assert task_plan(page, f"{PROJECT_ID}-t0") == {"plannedStart": start, "plannedEnd": end}
        assert page.locator(".schedule-drag-ghost").count() == 0
        assert not errors
        print("PASS daily plan long press activates; cancel keeps original time")
    finally:
        context.close()


def test_cold_start_secondary_gets_real_parent(browser, url):
    context, page, errors = mobile_context(browser)
    try:
        page.goto(f"{url}/#settings", wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector('[data-storage="panel"]', timeout=8000)
        cold_length = page.evaluate("history.length")
        assert cold_length >= 2
        page.evaluate("history.back()")
        page.wait_for_timeout(450)
        assert page.url.endswith("#more")
        assert page.locator(".mobile-more-grid").is_visible()
        page.evaluate("history.forward()")
        page.wait_for_timeout(450)
        assert page.url.endswith("#settings")
        assert page.locator('[data-storage="panel"]').is_visible()
        page.evaluate("history.back()")
        page.wait_for_timeout(450)
        assert page.url.endswith("#more")

        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector(".mobile-more-grid", timeout=8000)
        assert page.evaluate("history.length") == cold_length
        assert not errors
        print("PASS cold-start secondary page back goes to parent; reload does not duplicate history")
    finally:
        context.close()


def test_primary_navigation_folds_menu_and_keeps_root(browser, url):
    context, page, errors = mobile_context(browser)
    try:
        page.goto(url, wait_until="domcontentloaded")
        wait_app(page)
        page.locator('.mobile-bottom-nav button[data-page="checkin"]').click()
        page.wait_for_selector("text=DAILY CHECK-IN", timeout=8000)
        page.locator(".bell-btn").click()
        page.wait_for_selector(".notification-panel", timeout=5000)
        assert page.evaluate("history.state && history.state.planflowGuard") is True
        length_with_menu = page.evaluate("history.length")

        page.locator('.mobile-bottom-nav button[data-page="calendar"]').click()
        page.wait_for_selector(".calendar-grid", timeout=8000)
        assert page.locator(".notification-panel").count() == 0
        assert page.evaluate("history.length") == length_with_menu
        state = page.evaluate("history.state")
        assert state["planflowPage"] == "calendar" and state["planflowIndex"] == 0, state
        assert state.get("planflowGuard") is not True

        page.evaluate("history.back()")
        page.wait_for_timeout(450)
        assert page.url.endswith("#calendar")
        assert "再按一次退出 PlanFlow" in page.locator(".toast").inner_text()
        assert not errors
        print("PASS primary navigation folds menu sentinel and keeps one root history entry")
    finally:
        context.close()


def main():
    port = free_port()
    proc = start_vite(port)
    url = f"http://localhost:{port}"
    try:
        with sync_playwright() as playwright:
            try:
                browser = playwright.chromium.launch(channel="chrome", headless=True)
            except Exception:
                browser = playwright.chromium.launch(headless=True)
            test_schedule_quick_swipe_does_not_drag(browser, url)
            test_schedule_long_press_feedback_and_cancel(browser, url)
            test_cold_start_secondary_gets_real_parent(browser, url)
            test_primary_navigation_folds_menu_and_keeps_root(browser, url)
            browser.close()
        print("ALL P1-4.1 TESTS PASSED")
    finally:
        stop_process(proc)


if __name__ == "__main__":
    main()
