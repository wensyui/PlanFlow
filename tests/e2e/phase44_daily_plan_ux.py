"""Daily-plan UX acceptance: per-slot editing, board layout, mobile date bar and check-in style.

Runs against local Vite + local storage. No Supabase, AI or real notification
service is used.
"""

import datetime
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))

from phase1_fixes import (  # noqa: E402
    free_port, seed_local_projects, start_vite, stop_process, wait_app,
)

DATE = "2026-12-12"


def task(tid, title, **extra):
    return {
        "id": tid, "title": title, "description": "", "status": "todo", "priority": "medium",
        "startDate": "2026-12-01", "dueDate": "2026-12-31", "estimatedHours": 1,
        "completionCriteria": "", "steps": [], "cautions": [], "subtasks": [], "notes": [], "resources": [],
        **extra,
    }


def project_fixture():
    tasks = [
        task("p44-t1", "多段任务", checkinId="checkin-a",
             plannedStart=f"{DATE}T09:00", plannedEnd=f"{DATE}T10:00",
             plannedSlots=[
                 {"start": f"{DATE}T09:00", "end": f"{DATE}T10:00"},
                 {"start": f"{DATE}T13:00", "end": f"{DATE}T14:00"},
             ]),
        task("p44-t2", "旧单段任务",
             plannedStart="2026-12-13T11:00", plannedEnd="2026-12-13T12:00"),
        task("p44-t3", "拖出多段任务", plannedStart=f"{DATE}T17:00", plannedEnd=f"{DATE}T18:00",
             plannedSlots=[
                 {"start": f"{DATE}T17:00", "end": f"{DATE}T18:00"},
                 {"start": f"{DATE}T19:00", "end": f"{DATE}T20:00"},
             ]),
    ]
    tasks.extend(task(f"p44-u{index:02d}", f"待排任务 {index:02d}") for index in range(1, 21))
    project = {
        "id": "p44", "title": "每日计划体验", "description": "P44", "category": "测试",
        "color": "#2f9e7e", "priority": "medium", "status": "active",
        "startDate": "2026-12-01", "endDate": "2026-12-31",
        "stages": [{
            "id": "p44-s1", "title": "阶段一", "description": "",
            "startDate": "2026-12-01", "endDate": "2026-12-31", "tasks": tasks,
        }],
    }
    meta = {
        "id": "__planflow_meta__", "title": "系统", "description": "", "category": "系统",
        "color": "#6d75df", "priority": "low", "status": "archived", "startDate": "", "endDate": "",
        "stages": [], "isSystem": True,
        "planflowMeta": {
            "schemaVersion": 1, "reviews": [], "timeEntries": [], "focusSessions": [],
            "activeTimer": None, "activePomodoro": None,
            "pomodoroSettings": {"focusMinutes": 25, "shortBreakMinutes": 5, "longBreakMinutes": 15, "longBreakEvery": 4},
            "checkinTasks": [{
                "id": "checkin-a", "title": "阅读", "description": "", "startDate": "", "endDate": "",
                "createdAt": "2026-12-01T00:00:00Z",
            }],
            "checkinRecords": [], "tombstones": [], "hourlySummaries": [], "checkinSummaries": [], "overdueMarks": [],
        },
    }
    return [project, meta]


def today_fixture():
    now = datetime.datetime.now().replace(second=0, microsecond=0)
    start = (now - datetime.timedelta(minutes=30)).strftime("%Y-%m-%dT%H:%M")
    end = (now + datetime.timedelta(minutes=30)).strftime("%Y-%m-%dT%H:%M")
    today = now.date().isoformat()
    project = {
        "id": "p44-home", "title": "首页时段", "description": "", "category": "测试",
        "color": "#6d75df", "priority": "medium", "status": "active",
        "startDate": (now.date() - datetime.timedelta(days=2)).isoformat(),
        "endDate": (now.date() + datetime.timedelta(days=2)).isoformat(),
        "stages": [{
            "id": "p44-home-s1", "title": "阶段", "description": "",
            "startDate": (now.date() - datetime.timedelta(days=2)).isoformat(),
            "endDate": (now.date() + datetime.timedelta(days=2)).isoformat(),
            "tasks": [task("p44-home-t1", "当前时段任务", startDate=today, dueDate=today,
                           plannedStart=start, plannedEnd=end,
                           plannedSlots=[{"start": start, "end": end}])],
        }],
    }
    return [project], today


def mobile_context(browser, width=390, height=844):
    context = browser.new_context(viewport={"width": width, "height": height}, is_mobile=True, has_touch=True)
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    return context, page, errors


def stored_task(page, task_id):
    return page.evaluate(
        """(taskId) => {
          const projects = JSON.parse(localStorage.getItem('planflow-v1-projects'));
          for (const project of projects) {
            for (const stage of project.stages || []) {
              const task = (stage.tasks || []).find(item => item.id === taskId);
              if (task) return task;
            }
          }
          return null;
        }""",
        task_id,
    )


def open_schedule(page, url, date=DATE):
    page.goto(f"{url}/#schedule", wait_until="domcontentloaded")
    wait_app(page)
    page.locator('input[aria-label="计划日期"]').fill(date)
    page.wait_for_timeout(250)


def test_desktop_slots(browser, url):
    context = browser.new_context(viewport={"width": 1280, "height": 900})
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    try:
        seed_local_projects(page, url, project_fixture())
        open_schedule(page, url)
        assert page.locator('.schedule-block[data-schedule-task="p44-t1"]').count() == 2
        assert page.locator('.schedule-block[data-schedule-task="p44-t1"].has-checkin').count() == 2

        # A scheduled task remains in the repeat pool and can be dragged in again.
        repeat = page.locator('.scheduled-repeat-task', has_text="旧单段任务").first
        assert repeat.count() == 1
        repeat.drag_to(page.locator(".schedule-hour").nth(6))
        page.wait_for_timeout(300)
        repeated = stored_task(page, "p44-t2")
        assert len(repeated.get("plannedSlots") or []) == 2, repeated
        assert any(slot["start"] == f"{DATE}T06:30" for slot in repeated["plannedSlots"]), repeated

        page.locator('.schedule-block[data-schedule-task="p44-t1"]').first.click()
        page.wait_for_selector(".task-drawer", timeout=5000)
        page.get_by_role("button", name="编辑任务").click()
        page.wait_for_selector(".task-form", timeout=5000)
        assert page.locator('.task-form input[name="plannedStart"]').count() == 0
        page.get_by_role("button", name="保存任务").click()
        page.wait_for_selector(".modal", state="detached", timeout=5000)
        assert stored_task(page, "p44-t1")["plannedSlots"] == [
            {"start": f"{DATE}T09:00", "end": f"{DATE}T10:00"},
            {"start": f"{DATE}T13:00", "end": f"{DATE}T14:00"},
        ]
        if page.locator(".task-drawer").count():
            page.locator('.task-drawer button[aria-label="关闭任务详情"]').click()
            page.wait_for_selector(".task-drawer", state="detached", timeout=5000)

        second = page.locator('.schedule-block[data-schedule-task="p44-t1"][data-schedule-slot-start="2026-12-12T13:00"]')
        second.get_by_role("button", name="调整 多段任务 13:00–14:00 的时间").click()
        page.wait_for_selector(".modal", timeout=5000)
        page.get_by_label("开始时间").fill("08:30")
        page.get_by_role("button", name="保存安排").click()
        page.wait_for_timeout(250)
        assert "该时间与已有任务冲突" in page.locator(".modal").inner_text()
        page.get_by_label("开始时间").fill("15:00")
        page.get_by_role("button", name="保存安排").click()
        page.wait_for_selector(".modal", state="detached", timeout=5000)
        saved = stored_task(page, "p44-t1")
        assert saved["plannedStart"] == f"{DATE}T09:00", saved
        assert saved["plannedSlots"] == [
            {"start": f"{DATE}T09:00", "end": f"{DATE}T10:00"},
            {"start": f"{DATE}T15:00", "end": f"{DATE}T16:00"},
        ], saved

        first = page.locator('.schedule-block[data-schedule-task="p44-t1"][data-schedule-slot-start="2026-12-12T09:00"]')
        first.get_by_role("button", name="调整 多段任务 09:00–10:00 的时间").click()
        page.wait_for_selector(".modal", timeout=5000)
        page.get_by_label("开始时间").fill("08:00")
        page.get_by_role("button", name="保存安排").click()
        page.wait_for_selector(".modal", state="detached", timeout=5000)
        saved = stored_task(page, "p44-t1")
        assert saved["plannedStart"] == f"{DATE}T08:00"
        assert saved["plannedSlots"] == [
            {"start": f"{DATE}T08:00", "end": f"{DATE}T09:00"},
            {"start": f"{DATE}T15:00", "end": f"{DATE}T16:00"},
        ], saved

        second = page.locator('.schedule-block[data-schedule-task="p44-t1"][data-schedule-slot-start="2026-12-12T15:00"]')
        second.get_by_role("button", name="调整 多段任务 15:00–16:00 的时间").click()
        page.wait_for_selector(".modal", timeout=5000)
        page.get_by_role("button", name="清除该时间段").click()
        page.get_by_role("button", name="确认清除计划").click()
        page.wait_for_timeout(250)
        saved = stored_task(page, "p44-t1")
        assert saved["plannedStart"] == f"{DATE}T08:00", saved
        assert saved.get("plannedSlots") is None, saved
        assert page.locator('.schedule-block[data-schedule-task="p44-t1"]').count() == 1

        # A scheduled task can add another independent slot from the block.
        page.locator('.schedule-block[data-schedule-task="p44-t1"] .schedule-block-add').click()
        page.wait_for_selector(".modal", timeout=5000)
        assert "新增任务时间段" in page.locator(".modal").inner_text()
        page.get_by_role("button", name="保存安排").click()
        page.wait_for_selector(".modal", state="detached", timeout=5000)
        saved = stored_task(page, "p44-t1")
        assert saved["plannedSlots"] == [
            {"start": f"{DATE}T08:00", "end": f"{DATE}T09:00"},
            {"start": f"{DATE}T09:30", "end": f"{DATE}T10:30"},
        ], saved
        assert page.locator('.schedule-block[data-schedule-task="p44-t1"]').count() == 2

        # Board resize and collapse are desktop-only and do not touch stored data.
        board = page.locator(".unscheduled-panel")
        before_width = board.bounding_box()["width"]
        page.locator(".schedule-splitter").scroll_into_view_if_needed()
        splitter = page.locator(".schedule-splitter").bounding_box()
        assert splitter and splitter["width"] > 0 and splitter["height"] > 0, splitter
        page.mouse.move(splitter["x"] + splitter["width"] / 2, splitter["y"] + 80)
        page.mouse.down()
        page.mouse.move(splitter["x"] - 70, splitter["y"] + 80, steps=8)
        page.mouse.up()
        page.wait_for_timeout(200)
        after_width = board.bounding_box()["width"]
        assert after_width > before_width + 40, (before_width, after_width)
        page.get_by_role("button", name="收起待排").click()
        assert not board.is_visible()
        page.get_by_role("button", name="展开待排").click()
        assert board.is_visible()

        # Dragging one slot to the unscheduled board removes only that slot.
        drag_slot = page.locator('.schedule-block[data-schedule-task="p44-t3"][data-schedule-slot-start="2026-12-12T19:00"]')
        drag_slot.drag_to(board)
        page.wait_for_timeout(300)
        dragged = stored_task(page, "p44-t3")
        assert dragged["plannedStart"] == f"{DATE}T17:00", dragged
        assert dragged.get("plannedSlots") is None, dragged
        assert page.locator('.schedule-block[data-schedule-task="p44-t3"]').count() == 1
        assert not errors
        print("PASS desktop per-slot edit/delete/drag-out, conflict and board resize")
    finally:
        context.close()


def test_mobile_layout(browser, url):
    context, page, errors = mobile_context(browser)
    try:
        seed_local_projects(page, url, project_fixture())
        page.goto(f"{url}/#schedule", wait_until="domcontentloaded")
        wait_app(page)
        controls = page.locator(".schedule-date-controls")
        assert page.locator(".schedule-date-summary").is_visible()
        assert "expanded" not in (controls.get_attribute("class") or "")
        page.locator('input[aria-label="计划日期"]').fill(DATE)
        page.wait_for_timeout(300)
        assert "expanded" not in (controls.get_attribute("class") or "")
        assert page.locator('.schedule-block[data-schedule-task="p44-t1"]').count() == 2
        assert page.locator('.schedule-block[data-schedule-task="p44-t1"].has-checkin').count() == 2
        assert page.locator('.schedule-block[data-schedule-task="p44-t1"] .schedule-checkin-btn').first.is_visible()
        add_button = page.locator('.schedule-block[data-schedule-task="p44-t1"] .schedule-block-add').first
        assert add_button.is_visible()
        add_button.click()
        page.wait_for_selector(".modal", timeout=5000)
        page.get_by_role("button", name="保存安排").click()
        page.wait_for_selector(".modal", state="detached", timeout=5000)
        assert len(stored_task(page, "p44-t1")["plannedSlots"]) == 3

        # The unscheduled groups must be scrollable all the way to the last card.
        panel = page.locator(".unscheduled-panel")
        metrics = panel.evaluate("el => ({scrollHeight: el.scrollHeight, clientHeight: el.clientHeight})")
        assert metrics["scrollHeight"] > metrics["clientHeight"], metrics
        last = page.locator(".unscheduled-task").last
        last.scroll_into_view_if_needed()
        panel_box = panel.bounding_box()
        last_box = last.bounding_box()
        assert panel_box and last_box
        assert last_box["y"] < panel_box["y"] + panel_box["height"] + 1
        assert not errors
        print("PASS mobile collapsed date bar, check-in style and full board scroll")
    finally:
        context.close()


def test_home_focus(browser, url):
    context, page, errors = mobile_context(browser)
    try:
        projects, today = today_fixture()
        seed_local_projects(page, url, projects)
        page.goto(f"{url}/#home", wait_until="domcontentloaded")
        wait_app(page)
        panel = page.locator(".focus-panel")
        assert "当前时段任务" in panel.inner_text()
        assert panel.locator(".focus-time").count() == 1
        page.get_by_role("button", name="进入今日计划").click()
        page.wait_for_selector(".schedule-panel", timeout=8000)
        assert page.url.endswith("#schedule")
        assert page.locator('input[aria-label="计划日期"]').input_value() == today
        assert not errors
        print("PASS home current slot and daily-plan entry")
    finally:
        context.close()


def main():
    port = free_port()
    proc = start_vite(port, {})
    url = f"http://localhost:{port}"
    try:
        with sync_playwright() as playwright:
            try:
                browser = playwright.chromium.launch(channel="chrome", headless=True)
            except Exception:
                browser = playwright.chromium.launch(headless=True)
            try:
                test_desktop_slots(browser, url)
                test_mobile_layout(browser, url)
                test_home_focus(browser, url)
            finally:
                browser.close()
        print("ALL DAILY PLAN UX E2E TESTS PASSED")
    finally:
        stop_process(proc)


if __name__ == "__main__":
    main()
