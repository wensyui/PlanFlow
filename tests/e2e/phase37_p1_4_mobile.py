"""P1-4 mobile interaction acceptance: touch drag, back layers, dirty forms.

Runs against a local Vite dev server with mocked local storage (no Supabase).
Desktop cases at the end verify that existing HTML5 drag and Esc behavior are
unchanged.
"""

import datetime
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))

from phase1_fixes import (  # noqa: E402
    free_port, seed_local_projects, start_vite, stop_process, wait_app,
)

PROJECT_ID = "p1"
STAGE_ID = "p1-s1"


def today_str():
    return datetime.date.today().isoformat()


def visible_target_date(today: datetime.date) -> str:
    if today.day < 28:
        return (today + datetime.timedelta(days=1)).isoformat()
    return (today - datetime.timedelta(days=1)).isoformat()


def project_fixture(due_date: str, extra_task: bool = False):
    base = datetime.date.fromisoformat(due_date)
    range_start = (base - datetime.timedelta(days=10)).isoformat()
    range_end = (base + datetime.timedelta(days=10)).isoformat()
    tasks = [{
        "id": "p1-t1", "title": "拖拽任务", "description": "", "status": "todo",
        "priority": "medium", "startDate": due_date, "dueDate": due_date,
        "estimatedHours": 1, "completionCriteria": "", "steps": [], "cautions": [],
        "subtasks": [], "notes": [], "resources": [],
    }]
    if extra_task:
        tasks.append({
            "id": "p1-t2", "title": "排序任务", "description": "", "status": "todo",
            "priority": "medium", "startDate": due_date, "dueDate": "",
            "estimatedHours": 1, "completionCriteria": "", "steps": [], "cautions": [],
            "subtasks": [], "notes": [], "resources": [],
        })
    return [{
        "id": PROJECT_ID, "title": "P1-4 测试项目", "description": "移动端交互",
        "category": "测试", "color": "#6d75df", "priority": "medium", "status": "active",
        "startDate": range_start, "endDate": range_end,
        "stages": [{
            "id": STAGE_ID, "title": "阶段一", "description": "",
            "startDate": range_start, "endDate": range_end, "tasks": tasks,
        }],
    }]


def mobile_context(browser, width=390, height=844):
    context = browser.new_context(viewport={"width": width, "height": height}, is_mobile=True, has_touch=True)
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    return context, page, errors


def touch_drag(page, cdp, start, end, hold_ms=0, steps=10):
    cdp.send("Input.dispatchTouchEvent", {
        "type": "touchStart",
        "touchPoints": [{"x": start[0], "y": start[1], "radiusX": 2, "radiusY": 2, "force": 1}],
    })
    if hold_ms:
        page.wait_for_timeout(hold_ms)
    for index in range(1, steps + 1):
        x = start[0] + (end[0] - start[0]) * index / steps
        y = start[1] + (end[1] - start[1]) * index / steps
        cdp.send("Input.dispatchTouchEvent", {
            "type": "touchMove",
            "touchPoints": [{"x": x, "y": y, "radiusX": 2, "radiusY": 2, "force": 1}],
        })
        page.wait_for_timeout(24)
    page.wait_for_timeout(80)
    cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    page.wait_for_timeout(450)


def stored_task(page, task_id="p1-t1"):
    return page.evaluate(
        """(taskId) => {
          const projects = JSON.parse(localStorage.getItem('planflow-v1-projects'));
          const project = projects.find(p => p.id === 'p1');
          for (const stage of project.stages) {
            const task = stage.tasks.find(t => t.id === taskId);
            if (task) return { dueDate: task.dueDate, status: task.status, stageId: stage.id };
          }
          return null;
        }""",
        task_id,
    )


def stored_task_order(page):
    return page.evaluate(
        """() => {
          const projects = JSON.parse(localStorage.getItem('planflow-v1-projects'));
          const project = projects.find(p => p.id === 'p1');
          return project.stages[0].tasks.map(t => t.id);
        }"""
    )


def go_calendar(page):
    page.locator('.mobile-bottom-nav button[data-page="calendar"]').click()
    page.wait_for_selector(".calendar-grid", timeout=8000)


def go_project(page):
    page.locator('.mobile-bottom-nav button[data-page="projects"]').click()
    page.wait_for_selector(".project-list-grid .project-card", timeout=8000)
    page.locator(".project-list-grid .project-card").first.click()
    page.wait_for_selector(".stage-card", timeout=8000)


def test_calendar_touch_drag(browser, url):
    today = datetime.date.today()
    due = today.isoformat()
    target = visible_target_date(today)
    context, page, errors = mobile_context(browser)
    try:
        seed_local_projects(page, url, project_fixture(due))
        cdp = context.new_cdp_session(page)
        go_calendar(page)
        event = page.locator(f'.calendar-event[data-task-id="p1-t1"]').first
        cell = page.locator(f'[data-calendar-date="{target}"]').first
        event.scroll_into_view_if_needed()
        start = event.bounding_box()
        finish = cell.bounding_box()
        assert start and finish
        touch_drag(page, cdp, (start["x"] + start["width"] / 2, start["y"] + start["height"] / 2),
                   (finish["x"] + finish["width"] / 2, finish["y"] + finish["height"] / 2), hold_ms=320)
        assert stored_task(page)["dueDate"] == target
        assert not errors
        print("PASS calendar long-press drag changes dueDate")
    finally:
        context.close()


def test_calendar_tap_and_scroll_do_not_drag(browser, url):
    due = today_str()
    context, page, errors = mobile_context(browser)
    try:
        seed_local_projects(page, url, project_fixture(due))
        cdp = context.new_cdp_session(page)
        go_calendar(page)
        event = page.locator('.calendar-event[data-task-id="p1-t1"]').first
        event.scroll_into_view_if_needed()
        box = event.bounding_box()
        assert box
        cx = box["x"] + box["width"] / 2
        cy = box["y"] + box["height"] / 2
        page.touchscreen.tap(cx, cy)
        page.wait_for_selector(".task-drawer", timeout=5000)
        assert stored_task(page)["dueDate"] == due
        page.get_by_role("button", name="关闭任务详情").click()
        page.wait_for_timeout(300)

        # A quick vertical swipe must scroll/cancel, not activate the drag.
        cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": cx, "y": cy, "radiusX": 2, "radiusY": 2, "force": 1}]})
        for index in range(1, 6):
            cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": cx, "y": cy - index * 16, "radiusX": 2, "radiusY": 2, "force": 1}]})
            page.wait_for_timeout(20)
        cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        page.wait_for_timeout(350)
        assert stored_task(page)["dueDate"] == due
        assert page.locator(".calendar-drag-ghost").count() == 0
        assert not errors
        print("PASS calendar tap opens details; quick scroll does not drag")
    finally:
        context.close()


def test_kanban_touch_drag_cross_column(browser, url):
    due = today_str()
    context, page, errors = mobile_context(browser, height=1400)
    try:
        seed_local_projects(page, url, project_fixture(due))
        cdp = context.new_cdp_session(page)
        go_project(page)
        page.locator(".segmented button", has_text="看板").click()
        page.wait_for_selector(".kanban-board", timeout=8000)
        page.evaluate("window.scrollTo(0, 0)")
        page.wait_for_timeout(300)
        assert page.evaluate("window.scrollY") == 0
        card = page.locator('.kanban-card[data-kanban-task-id="p1-t1"]')
        target_column = page.locator('[data-kanban-status="doing"]')
        start = card.bounding_box()
        finish = target_column.bounding_box()
        assert start and finish
        touch_drag(page, cdp, (start["x"] + start["width"] / 2, start["y"] + start["height"] / 2),
                   (finish["x"] + finish["width"] / 2, finish["y"] + 40), hold_ms=320)
        assert stored_task(page)["status"] == "doing"
        assert not errors
        print("PASS kanban mobile long-press drag changes status")
    finally:
        context.close()


def test_kanban_touch_reorder_same_stage(browser, url):
    due = today_str()
    context, page, errors = mobile_context(browser, height=1400)
    try:
        seed_local_projects(page, url, project_fixture(due, extra_task=True))
        cdp = context.new_cdp_session(page)
        go_project(page)
        page.locator(".segmented button", has_text="看板").click()
        page.wait_for_selector(".kanban-board", timeout=8000)
        page.evaluate("window.scrollTo(0, 0)")
        page.wait_for_timeout(300)
        assert page.evaluate("window.scrollY") == 0
        first = page.locator('.kanban-card[data-kanban-task-id="p1-t1"]').bounding_box()
        second = page.locator('.kanban-card[data-kanban-task-id="p1-t2"]').bounding_box()
        assert first and second
        touch_drag(page, cdp, (second["x"] + second["width"] / 2, second["y"] + second["height"] / 2),
                   (first["x"] + first["width"] / 2, first["y"] + 6), hold_ms=320)
        assert stored_task_order(page) == ["p1-t2", "p1-t1"]
        assert not errors
        print("PASS kanban mobile same-stage reorder")
    finally:
        context.close()


def test_mobile_back_closes_layers(browser, url):
    due = today_str()
    context, page, errors = mobile_context(browser)
    try:
        seed_local_projects(page, url, project_fixture(due))
        go_project(page)
        page.get_by_role("button", name="添加阶段").click()
        page.wait_for_selector(".modal", timeout=5000)
        assert page.evaluate("history.length") >= 2
        page.locator(".modal-head h3").click()  # leave the auto-focused field
        page.wait_for_timeout(300)

        page.evaluate("history.back()")
        page.wait_for_timeout(350)
        assert page.locator(".modal").count() == 0
        assert page.url.endswith("#projects")

        page.get_by_role("button", name="添加阶段").click()
        page.wait_for_selector(".modal", timeout=5000)
        page.locator(".modal .form-stack input[name=title]").fill("未保存阶段")
        page.evaluate("history.back()")
        page.wait_for_timeout(300)
        assert page.locator(".modal").count() == 1  # first back exits the focused input
        page.evaluate("history.back()")
        page.wait_for_timeout(350)
        assert page.locator(".confirm-message").count() == 1
        assert "放弃未保存的修改" in page.locator(".modal").last.inner_text()
        page.get_by_role("button", name="放弃修改").click()
        page.wait_for_timeout(350)
        assert page.locator(".modal").count() == 0
        assert page.url.endswith("#projects")
        assert not errors
        print("PASS mobile back closes overlay stack; dirty form asks before discard")
    finally:
        context.close()


def test_nested_select_and_drawer_guards(browser, url):
    due = today_str()
    context, page, errors = mobile_context(browser)
    try:
        seed_local_projects(page, url, project_fixture(due))
        go_project(page)
        page.locator('.stage-toggle').first.click()
        page.wait_for_selector(".stage-task", timeout=5000)
        page.locator('[aria-label^="向 "]').first.click()
        page.wait_for_selector(".modal .select-trigger", timeout=5000)
        page.locator(".modal .select-trigger").first.click()
        page.wait_for_selector(".select-modal", timeout=5000)
        page.evaluate("history.back()")
        page.wait_for_timeout(400)
        assert page.locator(".select-modal").count() == 0
        assert page.locator(".modal").count() == 1
        page.evaluate("history.back()")
        page.wait_for_timeout(400)
        assert page.locator(".modal").count() == 0
        assert page.url.endswith("#projects")

        page.locator(".stage-task-main").first.click()
        page.wait_for_selector(".task-drawer", timeout=5000)
        page.locator("#note-input").fill("未保存的任务记录")
        page.get_by_role("button", name="关闭任务详情").click()
        page.wait_for_selector(".confirm-message", timeout=5000)
        assert page.locator(".task-drawer").count() == 1
        page.get_by_role("button", name="放弃内容").click()
        page.wait_for_timeout(400)
        assert page.locator(".task-drawer").count() == 0
        assert not errors
        print("PASS select closes before modal; task drawer warns on unsaved note")
    finally:
        context.close()


def test_desktop_html5_drag_unchanged(browser, url):
    due = today_str()
    context = browser.new_context(viewport={"width": 1440, "height": 900})
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    try:
        seed_local_projects(page, url, project_fixture(due, extra_task=True))
        page.locator('.sidebar .nav-item[data-nav="日历"]').first.click()
        page.wait_for_selector(".calendar-grid", timeout=8000)
        source = page.locator('.calendar-event[data-task-id="p1-t1"]').first
        target = page.locator(f'[data-calendar-date="{visible_target_date(datetime.date.today())}"]').first
        source.drag_to(target)
        page.wait_for_timeout(350)
        assert stored_task(page)["dueDate"] == visible_target_date(datetime.date.today())

        page.locator('.sidebar .nav-item[data-nav="项目"]').first.click()
        page.wait_for_selector(".project-list-grid .project-card", timeout=8000)
        page.locator(".project-list-grid .project-card").first.click()
        page.wait_for_selector(".stage-card", timeout=8000)
        page.locator(".segmented button", has_text="看板").click()
        page.wait_for_selector(".kanban-board", timeout=8000)
        card = page.locator('.kanban-card[data-kanban-task-id="p1-t2"]')
        column = page.locator('[data-kanban-status="doing"]')
        card.drag_to(column.locator("h3"))
        page.wait_for_timeout(350)
        assert stored_task(page, "p1-t2")["status"] == "doing"

        page.get_by_role("button", name="添加阶段").click()
        page.wait_for_selector(".modal", timeout=5000)
        page.keyboard.press("Escape")
        page.wait_for_timeout(200)
        assert page.locator(".modal").count() == 0

        page.locator(".segmented button", has_text="列表").click()
        page.locator(".stage-toggle").first.click()
        page.wait_for_selector(".stage-task-main", timeout=5000)
        page.locator(".stage-task-main").first.click()
        page.wait_for_selector(".task-drawer", timeout=5000)
        page.locator("#note-input").fill("桌面未保存记录")
        page.get_by_role("button", name="关闭任务详情").click()
        page.wait_for_timeout(250)
        assert page.locator(".task-drawer").count() == 0
        assert page.locator(".confirm-message").count() == 0
        assert not errors
        print("PASS desktop HTML5 calendar/kanban drag and Esc close unchanged")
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
            test_calendar_touch_drag(browser, url)
            test_calendar_tap_and_scroll_do_not_drag(browser, url)
            test_kanban_touch_drag_cross_column(browser, url)
            test_kanban_touch_reorder_same_stage(browser, url)
            test_mobile_back_closes_layers(browser, url)
            test_nested_select_and_drawer_guards(browser, url)
            test_desktop_html5_drag_unchanged(browser, url)
            browser.close()
        print("ALL P1-4 MOBILE INTERACTION TESTS PASSED")
    finally:
        stop_process(proc)


if __name__ == "__main__":
    main()
