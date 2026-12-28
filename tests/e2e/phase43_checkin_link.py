"""Task ↔ check-in link E2E: existing link, unlink, create, daily plan check-in, deletion cleanup.

No real AI/Supabase request is made.
"""

import sys
import threading
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))

from phase1_fixes import (  # noqa: E402
    MockHandler, QuietServer, STATE, free_port, login, new_page, reset_state,
    start_vite, stop_process, valid_project, wait_app,
)


def meta_project():
    return {
        "id": "__planflow_meta__", "title": "系统", "description": "", "category": "系统",
        "color": "#6d75df", "priority": "low", "status": "archived",
        "startDate": "", "endDate": "", "stages": [], "isSystem": True,
        "planflowMeta": {
            "schemaVersion": 1,
            "reviews": [], "timeEntries": [], "focusSessions": [],
            "activeTimer": None, "activePomodoro": None,
            "pomodoroSettings": {"focusMinutes": 25, "shortBreakMinutes": 5, "longBreakMinutes": 15, "longBreakEvery": 4},
            "checkinTasks": [
                {"id": "checkin-a", "title": "阅读", "description": "", "startDate": "", "endDate": "", "createdAt": "2026-12-01T00:00:00Z"},
                {"id": "checkin-b", "title": "运动", "description": "", "startDate": "", "endDate": "", "createdAt": "2026-12-01T00:00:00Z"},
                {"id": "checkin-c", "title": "写作", "description": "", "startDate": "", "endDate": "", "createdAt": "2026-12-01T00:00:00Z"},
            ],
            "checkinRecords": [], "tombstones": [], "hourlySummaries": [],
            "checkinSummaries": [], "overdueMarks": [],
        },
    }


def fixture():
    project = valid_project("link-p1", "关联测试项目", "任务A")
    stage = project["stages"][0]
    first = stage["tasks"][0]
    first["checkinId"] = "checkin-a"
    first["plannedStart"] = "2026-12-12T09:00"
    first["plannedEnd"] = "2026-12-12T10:00"
    first["plannedSlots"] = [
        {"start": "2026-12-12T09:00", "end": "2026-12-12T10:00"},
        {"start": "2026-12-13T09:00", "end": "2026-12-13T10:00"},
    ]
    second = {**first, "id": "link-p1-t2", "title": "任务B", "checkinId": "checkin-b",
              "plannedStart": "", "plannedEnd": "", "plannedSlots": []}
    third = {**first, "id": "link-p1-t3", "title": "任务C", "checkinId": "",
             "plannedStart": "", "plannedEnd": "", "plannedSlots": []}
    stage["tasks"] = [first, second, third]
    return [project, meta_project()]


def wait_link_cloud(predicate, timeout=10.0):
    deadline = time.time() + timeout
    while time.time() < deadline:
        if predicate(STATE["data"].get("link") or []):
            return True
        time.sleep(0.15)
    return False


def task_by_id(pid):
    def check(projects):
        for project in projects:
            for stage in project.get("stages", []):
                for task in stage.get("tasks", []):
                    if task.get("id") == pid:
                        return task
        return None
    return check


def checkin_by_title(title):
    def check(projects):
        meta = next((project.get("planflowMeta") for project in projects if project.get("isSystem")), {})
        return next((item for item in meta.get("checkinTasks", []) if item.get("title") == title), None)
    return check


def open_project(page, title):
    page.locator('.sidebar .nav-item[data-nav="项目"]').first.click()
    page.wait_for_selector(".project-card", timeout=10000)
    page.locator(".project-card").filter(has_text=title).first.click()
    page.wait_for_selector(".stage-toggle", timeout=10000)
    for toggle in page.locator("button.stage-toggle[aria-expanded='false']").all():
        toggle.click()
    page.wait_for_selector(".stage-task", timeout=10000)


def click_checkin_option(page, name):
    page.locator(".checkin-link-row .select-trigger").click()
    option = page.locator(".select-option").filter(has_text=name).first
    option.wait_for(timeout=5000)
    option.click()


def test_links(browser, url):
    context, page = new_page(browser, [], [])
    try:
        page.goto(url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, "link@test.com")

        open_project(page, "关联测试项目")
        page.get_by_role("button", name="编辑 任务C").click()
        page.wait_for_selector(".task-form", timeout=10000)
        trigger = page.locator(".checkin-link-row .select-trigger")
        assert "不关联" in trigger.inner_text()
        trigger.click()
        reading = page.locator(".select-option").filter(has_text="阅读").first
        assert reading.is_disabled(), "check-in linked to another task must be disabled"
        page.locator(".select-option").filter(has_text="写作").click()
        page.get_by_role("button", name="保存任务").click()
        page.wait_for_selector(".modal", state="detached", timeout=10000)
        assert wait_link_cloud(lambda projects: task_by_id("link-p1-t3")(projects).get("checkinId") == "checkin-c")

        page.get_by_role("button", name="编辑 任务C").click()
        page.wait_for_selector(".task-form", timeout=10000)
        click_checkin_option(page, "不关联")
        page.get_by_role("button", name="保存任务").click()
        page.wait_for_selector(".modal", state="detached", timeout=10000)
        assert wait_link_cloud(lambda projects: not task_by_id("link-p1-t3")(projects).get("checkinId"))

        page.get_by_role("button", name="编辑 任务C").click()
        page.wait_for_selector(".task-form", timeout=10000)
        page.get_by_role("button", name="创建并关联打卡").click()
        assert "__new__" == page.locator('select[name="checkinId"]').input_value()
        page.get_by_role("button", name="保存任务").click()
        page.wait_for_selector(".modal", state="detached", timeout=10000)
        assert wait_link_cloud(lambda projects: bool(task_by_id("link-p1-t3")(projects).get("checkinId")))
        created = wait_link_cloud(lambda projects: checkin_by_title("任务C")(projects) is not None)
        assert created, "new check-in was not created"
        linked_id = task_by_id("link-p1-t3")(STATE["data"]["link"]).get("checkinId")
        assert linked_id == checkin_by_title("任务C")(STATE["data"]["link"]).get("id")

        open_project(page, "关联测试项目")
        page.get_by_role("button", name="打开 任务A").click()
        page.wait_for_selector(".task-drawer", timeout=10000)
        drawer_text = page.locator(".task-checkin-section").inner_text()
        assert "阅读" in drawer_text and page.locator(".task-checkin-row button").inner_text().strip() == "打卡"
        page.get_by_role("button", name="关闭任务详情").click()
        page.wait_for_selector(".task-drawer", state="detached", timeout=10000)

        page.goto(f"{url}/#schedule", wait_until="domcontentloaded")
        page.wait_for_selector('input[aria-label="计划日期"]', timeout=10000)
        page.locator('input[aria-label="计划日期"]').fill("2026-12-12")
        page.wait_for_selector('.schedule-block[data-schedule-task="link-p1-t1"]', timeout=10000)
        block = page.locator('.schedule-block[data-schedule-task="link-p1-t1"]').first
        button = block.locator(".schedule-checkin-btn")
        assert button.count() == 1, "linked check-in button missing in daily plan"
        assert button.inner_text().strip() == "打卡", button.inner_text()
        assert button.get_attribute("data-checked") == "false"
        records_before = len(next(p for p in STATE["data"]["link"] if p.get("isSystem"))["planflowMeta"]["checkinRecords"])
        button.click()
        assert button.is_disabled() and button.get_attribute("data-checked") == "true"
        assert wait_link_cloud(lambda projects: len(next(p for p in projects if p.get("isSystem"))["planflowMeta"]["checkinRecords"]) > records_before)
        assert wait_link_cloud(lambda projects: task_by_id("link-p1-t1")(projects).get("status") == "todo")

        page.locator('input[aria-label="计划日期"]').fill("2026-12-13")
        page.wait_for_selector('.schedule-block[data-schedule-task="link-p1-t1"]', timeout=10000)
        assert page.locator('.schedule-block[data-schedule-task="link-p1-t1"] .schedule-checkin-btn').count() == 1

        open_project(page, "关联测试项目")
        page.get_by_role("button", name="删除 任务A").click()
        page.locator(".modal").get_by_role("button", name="删除任务", exact=True).click()
        page.wait_for_timeout(500)
        assert wait_link_cloud(lambda projects: task_by_id("link-p1-t1")(projects) is None)
        assert checkin_by_title("阅读")(STATE["data"]["link"]) is not None, "deleting a task must not delete its check-in"

        page.goto(f"{url}/#checkin", wait_until="domcontentloaded")
        page.wait_for_selector(".checkin-card", timeout=10000)
        page.get_by_role("button", name="任务C 的更多操作").click()
        page.get_by_role("button", name="删除", exact=True).click()
        page.locator(".modal").get_by_role("button", name="删除常驻任务", exact=True).click()
        page.wait_for_timeout(500)
        assert wait_link_cloud(lambda projects: checkin_by_title("任务C")(projects) is None)
        assert wait_link_cloud(lambda projects: task_by_id("link-p1-t3")(projects) is not None)
        assert wait_link_cloud(lambda projects: not task_by_id("link-p1-t3")(projects).get("checkinId"))
        print("PASS task check-in link create, unlink, daily plan, cross-date and delete cleanup")
    finally:
        context.close()


def main():
    mock_port = free_port()
    server = QuietServer(("127.0.0.1", mock_port), MockHandler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    proc = None
    try:
        reset_state()
        STATE["data"]["link"] = fixture()
        port = free_port()
        proc = start_vite(port, {
            "VITE_SUPABASE_URL": f"http://127.0.0.1:{mock_port}",
            "VITE_SUPABASE_ANON_KEY": "test-anon-key",
        })
        url = f"http://localhost:{port}"
        with sync_playwright() as playwright:
            try:
                browser = playwright.chromium.launch(channel="chrome", headless=True)
            except Exception:
                browser = playwright.chromium.launch(headless=True)
            try:
                test_links(browser, url)
            finally:
                browser.close()
        print("ALL TASK CHECK-IN LINK E2E TESTS PASSED")
    finally:
        if proc is not None:
            stop_process(proc)
        server.shutdown()


if __name__ == "__main__":
    main()
