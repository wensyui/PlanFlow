"""Phase 15: first-phase product fixes and data-safety regression.

All checks use local storage and the local Vite development server. Cloud
behavior is covered by the existing mock/real-environment scripts; this file
does not connect to Supabase.
"""

import copy
import datetime
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))

from phase1_fixes import free_port, seed_local_projects, start_vite, stop_process, valid_project, wait_app  # noqa: E402

TODAY = datetime.date.today().isoformat()


def read_project(page, project_id):
    return page.evaluate("""(pid) => {
      const data = JSON.parse(localStorage.getItem('planflow-v1-projects'));
      return data.find(project => project.id === pid);
    }""", project_id)


def read_projects(page):
    return page.evaluate("() => JSON.parse(localStorage.getItem('planflow-v1-projects') || '[]')")


def column_count(page, selector):
    return page.evaluate("(sel) => getComputedStyle(document.querySelector(sel)).gridTemplateColumns.split(' ').filter(Boolean).length", selector)


def mobile_context(browser, width=390, height=844):
    context = browser.new_context(viewport={"width": width, "height": height}, device_scale_factor=3, is_mobile=True, has_touch=True)
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    return context, page, errors


def mouse_drag(page, source, target):
    source_box = source.bounding_box()
    target_box = target.bounding_box()
    assert source_box and target_box
    page.mouse.move(source_box["x"] + source_box["width"] / 2, source_box["y"] + source_box["height"] / 2)
    page.mouse.down()
    page.mouse.move(source_box["x"] + source_box["width"] / 2 + 12, source_box["y"] + source_box["height"] / 2 + 12, steps=5)
    page.wait_for_timeout(150)
    page.mouse.move(target_box["x"] + target_box["width"] / 2, target_box["y"] + target_box["height"] / 2, steps=20)
    page.wait_for_timeout(250)
    page.mouse.up()
    page.wait_for_timeout(500)


def nested_template_project():
    project = valid_project("tmpl-1", "模板测试模板")
    project["isTemplate"] = True
    task = project["stages"][0]["tasks"][0]
    task["status"] = "done"
    task["completedAt"] = "2026-12-01"
    task["actualHours"] = 5
    task["manualActualHours"] = 2
    task["focusSeconds"] = 1200
    task["plannedStart"] = "2026-12-02T09:00"
    task["plannedEnd"] = "2026-12-02T10:00"
    task["notes"] = [{"id": "template-note", "date": "2026-12-01", "content": "旧记录"}]
    task["subtasks"] = [{
        "id": "tmpl-sub", "title": "父项", "done": True,
        "children": [{"id": "tmpl-child", "title": "子项", "done": True, "children": [{"id": "tmpl-grand", "title": "孙项", "done": True}]}],
    }]
    return project


def flat_nodes(nodes):
    result = []
    for node in nodes:
        result.append(node)
        result.extend(flat_nodes(node.get("children") or []))
    return result


def test_template_application_resets_nested_state(browser, url):
    context = browser.new_context(viewport={"width": 1280, "height": 900})
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    try:
        seed_local_projects(page, url, [nested_template_project()])
        page.goto(f"{url}/#templates", wait_until="domcontentloaded")
        wait_app(page)
        card = page.locator(".template-card", has_text="模板测试模板")
        card.get_by_role("button", name="使用模板").click()
        page.wait_for_selector(".project-title-row h1:has-text('模板测试')", timeout=5000)
        projects = read_projects(page)
        created = next(project for project in projects if project.get("title") == "模板测试" and not project.get("isTemplate"))
        task = created["stages"][0]["tasks"][0]
        nodes = flat_nodes(task.get("subtasks") or [])
        assert len(nodes) == 3, nodes
        assert all(node.get("done") is False for node in nodes), nodes
        assert all(node["id"] not in ("tmpl-sub", "tmpl-child", "tmpl-grand") for node in nodes), nodes
        assert task.get("manualActualHours") is None, task
        assert task.get("focusSeconds") is None, task
        assert task.get("actualHours") is None, task
        assert task.get("completedAt") is None, task
        assert task.get("plannedStart") is None, task
        assert task.get("plannedEnd") is None, task
        assert task.get("notes") == [], task
        assert not errors, errors
        print("PASS template application resets nested state, ids and old hours")
    finally:
        context.close()


def test_project_copy_regenerates_nested_ids(browser, url):
    context = browser.new_context(viewport={"width": 1280, "height": 900})
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    try:
        source = valid_project("copy-source", "复制源项目")
        source["stages"][0]["tasks"][0]["subtasks"] = [{
            "id": "copy-sub", "title": "父项", "done": False,
            "children": [{"id": "copy-child", "title": "子项", "done": False}],
        }]
        seed_local_projects(page, url, [source])
        page.goto(f"{url}/#project-list", wait_until="domcontentloaded")
        wait_app(page)
        page.locator(".project-card", has_text="复制源项目").click()
        page.wait_for_selector(".project-title-row")
        page.get_by_role("button", name="更多项目操作").click()
        page.get_by_role("button", name="复制项目").click()
        page.wait_for_timeout(300)
        projects = read_projects(page)
        copied = next(project for project in projects if project["id"] != "copy-source" and project.get("title", "").startswith("复制源项目"))
        nodes = flat_nodes(copied["stages"][0]["tasks"][0].get("subtasks") or [])
        assert len(nodes) == 2, nodes
        assert all(node["id"] not in ("copy-sub", "copy-child") for node in nodes), nodes
        assert len({node["id"] for node in nodes}) == 2, nodes
        assert not errors, errors
        print("PASS project copy regenerates nested subtask ids")
    finally:
        context.close()


def test_reminders_cover_high_priority_without_due_date(browser, url):
    context = browser.new_context(viewport={"width": 1280, "height": 900})
    page = context.new_page()
    try:
        project = valid_project("reminder-project", "提醒项目")
        base = project["stages"][0]["tasks"][0]
        def task(tid, title, priority, due, status="todo"):
            item = copy.deepcopy(base)
            item.update({"id": tid, "title": title, "priority": priority, "dueDate": due, "status": status})
            return item
        project["stages"][0]["tasks"] = [
            task("rem-high-nodue", "无截止高优先级", "high", ""),
            task("rem-high-future", "高优先级未来", "high", "2027-01-01"),
            task("rem-medium-nodue", "无截止中优先级", "medium", ""),
            task("rem-medium-overdue", "逾期中优先级", "medium", "2026-11-01"),
            task("rem-done-high", "已完成高优先级", "high", "", "done"),
        ]
        seed_local_projects(page, url, [project])
        page.locator(".bell-btn").click()
        page.wait_for_selector(".notification-panel")
        text = page.locator(".notification-panel").inner_text()
        assert "无截止高优先级" in text, text
        assert "高优先级未来" in text, text
        assert "逾期中优先级" in text, text
        assert "无截止中优先级" not in text, text
        assert "已完成高优先级" not in text, text
        print("PASS reminders include high priority without due date and exclude done/medium-no-due")
    finally:
        context.close()


def test_today_and_upcoming_have_no_five_item_cap(browser, url):
    context = browser.new_context(viewport={"width": 1280, "height": 900})
    page = context.new_page()
    try:
        project = valid_project("many-tasks", "多任务项目")
        base = project["stages"][0]["tasks"][0]
        today = datetime.date.today()
        tasks = []
        for index in range(8):
            item = copy.deepcopy(base)
            item.update({"id": f"today-{index}", "title": f"今日任务{index}", "dueDate": today.isoformat()})
            tasks.append(item)
        for index in range(8):
            item = copy.deepcopy(base)
            item.update({"id": f"future-{index}", "title": f"未来任务{index}", "dueDate": (today + datetime.timedelta(days=index + 1)).isoformat()})
            tasks.append(item)
        project["stages"][0]["tasks"] = tasks
        seed_local_projects(page, url, [project])
        page.goto(f"{url}/#today", wait_until="domcontentloaded")
        wait_app(page)
        assert page.locator(".today-panel .task-line").count() == 8
        assert page.locator(".next-panel .task-line").count() == 8
        print("PASS today/upcoming lists show all items instead of five")
    finally:
        context.close()


def test_calendar_invalid_drop_is_visible_and_does_not_change_dates(browser, url):
    context = browser.new_context(viewport={"width": 1280, "height": 900})
    page = context.new_page()
    try:
        project = valid_project("calendar-invalid", "非法改期项目", "非法改期任务")
        project["endDate"] = "2026-12-12"
        project["stages"][0]["endDate"] = "2026-12-12"
        project["stages"][0]["tasks"][0]["dueDate"] = "2026-12-10"
        project["stages"][0]["tasks"][0]["startDate"] = "2026-12-01"
        seed_local_projects(page, url, [project])
        page.goto(f"{url}/#calendar", wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector(".calendar-panel")
        mouse_drag(
            page,
            page.locator('.calendar-cell[data-date="2026-12-10"] .calendar-event', has_text="非法改期任务"),
            page.locator('.calendar-cell[data-date="2026-12-15"]'),
        )
        task = read_project(page, "calendar-invalid")["stages"][0]["tasks"][0]
        assert task["dueDate"] == "2026-12-10", task
        assert task["startDate"] == "2026-12-01", task
        toast = page.locator(".toast").inner_text()
        assert "范围" in toast or "不能晚于" in toast, toast
        assert page.evaluate("location.hash") == "#calendar"
        print("PASS invalid calendar drop is visible and leaves dueDate/startDate unchanged")
    finally:
        context.close()


def test_calendar_desktop_drag_and_mobile_reschedule(browser, url):
    context = browser.new_context(viewport={"width": 1280, "height": 900})
    page = context.new_page()
    try:
        project = valid_project("calendar-project", "日历项目", "日历任务")
        project["stages"][0]["tasks"][0]["dueDate"] = "2026-12-10"
        project["stages"][0]["tasks"][0]["startDate"] = "2026-12-01"
        seed_local_projects(page, url, [project])
        page.goto(f"{url}/#calendar", wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector(".calendar-panel")
        event = page.locator('.calendar-cell[data-date="2026-12-10"] .calendar-event', has_text="日历任务")
        assert event.get_attribute("draggable") == "true"
        assert event.evaluate("el => el.tagName") == "DIV"
        mouse_drag(page, event, page.locator('.calendar-cell[data-date="2026-12-15"]'))
        assert page.evaluate("location.hash") == "#calendar"
        task = read_project(page, "calendar-project")["stages"][0]["tasks"][0]
        assert task["dueDate"] == "2026-12-15", task
        assert task["startDate"] == "2026-12-01", task
        assert "截止日期已改为" in page.locator(".toast").inner_text()

        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector(".calendar-panel")
        assert page.locator('.calendar-cell[data-date="2026-12-15"] .calendar-event', has_text="日历任务").count() == 1
        task = read_project(page, "calendar-project")["stages"][0]["tasks"][0]
        assert task["dueDate"] == "2026-12-15", task
        assert task["startDate"] == "2026-12-01", task

        mouse_drag(
            page,
            page.locator('.calendar-cell[data-date="2026-12-15"] .calendar-event', has_text="日历任务"),
            page.locator('.calendar-cell[data-date="2026-12-10"]'),
        )
        task = read_project(page, "calendar-project")["stages"][0]["tasks"][0]
        assert task["dueDate"] == "2026-12-10", task
        assert task["startDate"] == "2026-12-01", task
        print("PASS real mouse drag changes only dueDate, persists after reload and can drag back")
    finally:
        context.close()

    context, page, errors = mobile_context(browser, 390, 844)
    try:
        project = valid_project("calendar-mobile", "日历移动项目", "移动日历任务")
        project["stages"][0]["tasks"][0]["dueDate"] = "2026-12-10"
        project["stages"][0]["tasks"][0]["startDate"] = "2026-12-01"
        seed_local_projects(page, url, [project])
        page.goto(f"{url}/#calendar", wait_until="domcontentloaded")
        wait_app(page)
        # P1-4.1: tapping the event itself opens task details on mobile, so tap
        # the empty top-left of the date cell to enter the day agenda.
        page.locator('.calendar-cell[data-date="2026-12-10"]').click(position={"x": 6, "y": 6})
        page.wait_for_selector(".day-agenda")
        page.get_by_role("button", name="改期").click()
        page.wait_for_selector(".modal")
        page.locator('.modal input[type="date"]').fill("2026-11-01")
        page.get_by_role("button", name="保存改期").click()
        page.wait_for_selector(".form-error")
        assert read_project(page, "calendar-mobile")["stages"][0]["tasks"][0]["dueDate"] == "2026-12-10"
        page.locator('.modal input[type="date"]').fill("2026-12-20")
        page.get_by_role("button", name="保存改期").click()
        page.wait_for_timeout(300)
        task = read_project(page, "calendar-mobile")["stages"][0]["tasks"][0]
        assert task["dueDate"] == "2026-12-20", task
        assert task["startDate"] == "2026-12-01", task
        assert not errors, errors
        print("PASS mobile calendar reschedule uses date input and keeps startDate")
    finally:
        context.close()


def test_tablet_search_and_mobile_stats_layout(browser, url):
    for width, height in ((768, 1024), (1023, 768)):
        context = browser.new_context(viewport={"width": width, "height": height})
        page = context.new_page()
        try:
            seed_local_projects(page, url, [valid_project("layout-project", "布局项目")])
            page.goto(f"{url}/#home", wait_until="domcontentloaded")
            wait_app(page)
            assert page.locator(".global-search input").is_visible(), width
            assert page.evaluate("document.documentElement.scrollWidth - window.innerWidth") <= 1, width
        finally:
            context.close()

    context, page, errors = mobile_context(browser, 390, 844)
    try:
        seed_local_projects(page, url, [valid_project("stats-project", "统计项目")])
        page.goto(f"{url}/#stats", wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector(".stats-grid")
        assert column_count(page, ".stats-grid") == 2
        assert page.locator(".stats-grid > *").count() == 4
        assert not errors, errors
        page.set_viewport_size({"width": 1280, "height": 900})
        page.wait_for_timeout(200)
        assert column_count(page, ".stats-grid") == 2
        print("PASS tablet search visible and mobile stats use two columns while desktop stays unchanged")
    finally:
        context.close()


def meta_project(active_pomodoro):
    return {
        "id": "__planflow_meta__", "title": "PlanFlow 计划数据", "description": "", "category": "系统", "color": "#6d75df",
        "priority": "low", "status": "archived", "startDate": "", "endDate": "", "stages": [], "isSystem": True,
        "planflowMeta": {
            "schemaVersion": 1, "reviews": [], "timeEntries": [], "focusSessions": [], "activeTimer": None,
            "activePomodoro": active_pomodoro,
            "pomodoroSettings": {"focusMinutes": 25, "shortBreakMinutes": 5, "longBreakMinutes": 15, "longBreakEvery": 4},
            "checkinTasks": [], "checkinRecords": [], "tombstones": [], "hourlySummaries": [], "checkinSummaries": [],
        },
    }


def test_pomodoro_focus_credits_actual_hours_once(browser, url):
    context = browser.new_context(viewport={"width": 1280, "height": 900})
    page = context.new_page()
    try:
        project = valid_project("pomodoro-project", "番茄项目", "专注任务")
        project["stages"][0]["tasks"][0]["actualHours"] = 1
        now = datetime.datetime.now(datetime.timezone.utc)
        active = {
            "mode": "focus", "taskId": "pomodoro-project-t1", "startedAt": (now - datetime.timedelta(minutes=25)).isoformat().replace("+00:00", "Z"),
            "endsAt": (now - datetime.timedelta(seconds=1)).isoformat().replace("+00:00", "Z"), "remainingSeconds": None,
            "deviceId": "test", "cycleFocusCount": 0, "minutes": 25, "sessionId": "focus-credit-session",
        }
        seed_local_projects(page, url, [project, meta_project(active)])
        page.wait_for_function("""() => {
          const data = JSON.parse(localStorage.getItem('planflow-v1-projects') || '[]');
          const project = data.find(item => item.id === 'pomodoro-project');
          return project && project.stages[0].tasks[0].focusSeconds === 1500;
        }""", timeout=8000)
        task = read_project(page, "pomodoro-project")["stages"][0]["tasks"][0]
        assert task["focusSeconds"] == 1500, task
        assert abs(task["actualHours"] - 1.417) < 0.002, task
        meta = next(item for item in read_projects(page) if item["id"] == "__planflow_meta__")
        sessions = meta["planflowMeta"]["focusSessions"]
        assert len(sessions) == 1 and sessions[0]["creditedSeconds"] == 1500, sessions
        assert meta["planflowMeta"]["activePomodoro"]["mode"] == "short", meta["planflowMeta"]["activePomodoro"]
        page.locator(".focus-btn").click()
        page.get_by_role("button", name="历史", exact=True).click()
        page.get_by_role("button", name="删除专注记录").first.click()
        page.get_by_role("button", name="删除记录", exact=True).click()
        page.wait_for_function("""() => {
          const data = JSON.parse(localStorage.getItem('planflow-v1-projects') || '[]');
          const project = data.find(item => item.id === 'pomodoro-project');
          return project && project.stages[0].tasks[0].focusSeconds === 0;
        }""", timeout=5000)
        task = read_project(page, "pomodoro-project")["stages"][0]["tasks"][0]
        assert abs(task["actualHours"] - 1) < 0.002, task
        print("PASS pomodoro completion credits 25 active minutes exactly once and deletion reverses it")
    finally:
        context.close()


def test_pomodoro_cross_tab_dedupe(browser, url):
    context = browser.new_context(viewport={"width": 1280, "height": 900})
    first = context.new_page()
    second = context.new_page()
    try:
        project = valid_project("pomodoro-tabs", "番茄双标签", "双标签任务")
        project["stages"][0]["tasks"][0]["actualHours"] = 1
        now = datetime.datetime.now(datetime.timezone.utc)
        active = {
            "mode": "focus", "taskId": "pomodoro-tabs-t1",
            "startedAt": (now - datetime.timedelta(minutes=25)).isoformat().replace("+00:00", "Z"),
            "endsAt": (now - datetime.timedelta(seconds=1)).isoformat().replace("+00:00", "Z"),
            "remainingSeconds": None, "deviceId": "tab-a", "cycleFocusCount": 0, "minutes": 25, "sessionId": "tab-focus-session",
        }
        seed_local_projects(first, url, [project, meta_project(active)])
        second.goto(url, wait_until="domcontentloaded")
        wait_app(second)
        first.wait_for_timeout(2500)
        second.wait_for_timeout(2500)
        for page in (first, second):
            data = read_projects(page)
            task = next(item for item in data if item["id"] == "pomodoro-tabs")["stages"][0]["tasks"][0]
            meta = next(item for item in data if item["id"] == "__planflow_meta__")["planflowMeta"]
            assert task["focusSeconds"] == 1500, task
            assert len(meta["focusSessions"]) == 1, meta["focusSessions"]
            assert meta["activePomodoro"]["mode"] == "short", meta["activePomodoro"]
        print("PASS cross-tab pomodoro completion credits once and converges both tabs")
    finally:
        context.close()


def test_task_detail_shows_and_deletes_focus_history(browser, url):
    context = browser.new_context(viewport={"width": 1280, "height": 900})
    page = context.new_page()
    try:
        project = valid_project("focus-task-project", "专注任务项目", "关联专注任务")
        project["stages"][0]["tasks"][0]["actualHours"] = 1
        now = datetime.datetime.now(datetime.timezone.utc)
        active = {
            "mode": "focus", "taskId": "focus-task-project-t1",
            "startedAt": (now - datetime.timedelta(minutes=25)).isoformat().replace("+00:00", "Z"),
            "endsAt": (now - datetime.timedelta(seconds=1)).isoformat().replace("+00:00", "Z"),
            "remainingSeconds": None, "deviceId": "test", "cycleFocusCount": 0, "minutes": 25, "sessionId": "task-focus-session",
        }
        seed_local_projects(page, url, [project, meta_project(active)])
        page.wait_for_function("""() => {
          const data = JSON.parse(localStorage.getItem('planflow-v1-projects') || '[]');
          const project = data.find(item => item.id === 'focus-task-project');
          return project && project.stages[0].tasks[0].focusSeconds === 1500;
        }""", timeout=8000)
        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        page.goto(f"{url}/#project-list", wait_until="domcontentloaded")
        wait_app(page)
        page.locator(".project-card", has_text="专注任务项目").click()
        page.wait_for_selector(".project-title-row")
        if page.locator(".stage-task").count() == 0:
            page.locator(".stage-toggle").first.click()
        page.locator(".stage-task-main", has_text="关联专注任务").click()
        page.wait_for_selector(".task-drawer")
        focus_section = page.locator("[data-task-focus]")
        assert focus_section.is_visible()
        text = focus_section.inner_text()
        assert "专注记录" in text and "25 分钟" in text, text
        assert "专注 0.42h" in page.locator(".task-drawer").inner_text()
        focus_section.get_by_role("button", name="删除这条专注记录").click()
        page.get_by_role("button", name="删除记录", exact=True).click()
        page.wait_for_selector("[data-task-focus]", state="detached")
        task = read_project(page, "focus-task-project")["stages"][0]["tasks"][0]
        assert task["focusSeconds"] == 0, task
        assert abs(task["actualHours"] - 1) < 0.002, task
        meta = next(item for item in read_projects(page) if item["id"] == "__planflow_meta__")
        assert meta["planflowMeta"]["focusSessions"] == [], meta["planflowMeta"]["focusSessions"]
        print("PASS task detail shows linked focus history and deletion reverses actual hours")
    finally:
        context.close()


def test_backup_reminder_and_review_features(browser, url):
    context = browser.new_context(viewport={"width": 1280, "height": 900}, accept_downloads=True)
    page = context.new_page()
    try:
        project = valid_project("review-project", "复盘项目", "本周完成的任务")
        project["stages"][0]["tasks"][0]["status"] = "done"
        project["stages"][0]["tasks"][0]["completedAt"] = TODAY
        seed_local_projects(page, url, [project])
        page.evaluate("""() => {
          localStorage.setItem('planflow-v1-last-backup', '2020-01-01');
          localStorage.removeItem('planflow-v1-backup-reminder-dismissed');
        }""")
        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector(".backup-reminder")
        page.get_by_role("button", name="稍后提醒").click()
        assert page.evaluate("localStorage.getItem('planflow-v1-backup-reminder-dismissed')") == TODAY
        assert page.locator(".backup-reminder").count() == 0

        page.goto(f"{url}/#stats", wait_until="domcontentloaded")
        wait_app(page)
        page.get_by_role("button", name="自动汇总本周").click()
        done_value = page.locator(".review-form textarea").nth(0).input_value()
        assert "本周完成的任务" in done_value, done_value

        page.get_by_role("button", name="保存本周复盘").click()
        page.wait_for_selector(".toast")
        page.goto(f"{url}/#reviews", wait_until="domcontentloaded")
        wait_app(page)
        with page.expect_download() as download_info:
            page.get_by_role("button", name="导出复盘").click()
        download = download_info.value
        assert download.suggested_filename.startswith("planflow-reviews-")
        print("PASS backup reminder, review auto summary, save and review export")
    finally:
        context.close()


def test_local_mode_two_tab_conflict(browser, url):
    context = browser.new_context(viewport={"width": 1280, "height": 900})
    first = context.new_page()
    second = context.new_page()
    try:
        seed_local_projects(first, url, [valid_project("tab-project", "标签页项目")])
        second.goto(url, wait_until="domcontentloaded")
        wait_app(second)
        first.evaluate("""() => {
          const data = JSON.parse(localStorage.getItem('planflow-v1-projects'));
          data[0].title = '另一标签页修改后的项目';
          localStorage.setItem('planflow-v1-projects', JSON.stringify(data));
        }""")
        second.wait_for_selector(".modal:has-text('另一标签页修改了数据')", timeout=5000)
        second.get_by_role("button", name="使用另一标签页").click()
        second.wait_for_timeout(300)
        assert "另一标签页修改后的项目" in second.locator("body").inner_text()
        print("PASS local-mode second tab detects and resolves incoming data")
    finally:
        context.close()


def test_local_mode_keep_both(browser, url):
    context = browser.new_context(viewport={"width": 1280, "height": 900})
    first = context.new_page()
    second = context.new_page()
    try:
        seed_local_projects(first, url, [valid_project("tab-both", "保留双方项目")])
        second.goto(url, wait_until="domcontentloaded")
        wait_app(second)
        first.evaluate("""() => {
          const data = JSON.parse(localStorage.getItem('planflow-v1-projects'));
          data[0].title = '另一标签页的保留双方项目';
          localStorage.setItem('planflow-v1-projects', JSON.stringify(data));
        }""")
        second.wait_for_selector(".modal:has-text('另一标签页修改了数据')", timeout=5000)
        second.get_by_role("button", name="保留双方", exact=True).click()
        second.wait_for_timeout(400)
        data = read_projects(second)
        titles = [project["title"] for project in data if not project.get("isSystem")]
        assert any("保留双方项目" in title for title in titles), titles
        assert any("另一标签页的保留双方项目" in title for title in titles), titles
        assert sum(1 for project in data if project.get("isSystem")) <= 1
        print("PASS local-mode keep-both preserves both projects and does not duplicate meta")
    finally:
        context.close()


def main():
    port = free_port()
    proc = None
    try:
        proc = start_vite(port)
        url = f"http://localhost:{port}"
        with sync_playwright() as playwright:
            try:
                browser = playwright.chromium.launch(channel="chrome", headless=True)
            except Exception:
                browser = playwright.chromium.launch(headless=True)
            try:
                test_template_application_resets_nested_state(browser, url)
                test_project_copy_regenerates_nested_ids(browser, url)
                test_reminders_cover_high_priority_without_due_date(browser, url)
                test_today_and_upcoming_have_no_five_item_cap(browser, url)
                test_calendar_invalid_drop_is_visible_and_does_not_change_dates(browser, url)
                test_calendar_desktop_drag_and_mobile_reschedule(browser, url)
                test_tablet_search_and_mobile_stats_layout(browser, url)
                test_pomodoro_focus_credits_actual_hours_once(browser, url)
                test_pomodoro_cross_tab_dedupe(browser, url)
                test_task_detail_shows_and_deletes_focus_history(browser, url)
                test_backup_reminder_and_review_features(browser, url)
                test_local_mode_two_tab_conflict(browser, url)
                test_local_mode_keep_both(browser, url)
            finally:
                browser.close()
        print("ALL PHASE 15 FIRST-PHASE TESTS PASSED")
    finally:
        if proc:
            stop_process(proc)


if __name__ == "__main__":
    main()
