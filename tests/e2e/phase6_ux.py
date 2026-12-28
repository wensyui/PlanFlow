"""Phase 6: timer concurrency, editable notes, nested checklist, drag sorting,
project list filters/sorting, import/export and mobile fallbacks."""

import datetime
import json
import sys
import tempfile
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))

from phase1_fixes import (  # noqa: E402
    expand_first_stage, free_port, new_page, open_project, seed_local_projects,
    start_vite, stop_process, valid_project, wait_app,
)
from phase4_ux import custom_project, stored_meta, stored_task  # noqa: E402


def find_task(tree, task_id):
    for project in tree:
        for stage in project.get("stages", []):
            for task in stage.get("tasks", []):
                if task["id"] == task_id:
                    return task
    return None


def find_subtask(nodes, title):
    for node in nodes:
        if node.get("title") == title:
            return node
        found = find_subtask(node.get("children") or [], title)
        if found:
            return found
    return None


def wait_meta(page, predicate, timeout=5):
    deadline = time.time() + timeout
    while time.time() < deadline:
        meta = stored_meta(page)
        if meta is not None and predicate(meta):
            return meta
        time.sleep(0.1)
    raise AssertionError("meta condition not met")


def open_first_task(page):
    open_project(page)
    expand_first_stage(page)
    page.locator(".stage-task-main").first.click()
    page.wait_for_selector(".task-drawer", timeout=5000)


def meta_project(meta):
    return {"id": "__planflow_meta__", "title": "PlanFlow 计划数据", "description": "", "category": "系统", "color": "#6d75df", "priority": "low", "status": "archived", "startDate": "", "endDate": "", "stages": [], "isSystem": True, "planflowMeta": {"schemaVersion": 1, "reviews": meta.get("reviews", []), "timeEntries": meta.get("timeEntries", []), "focusSessions": meta.get("focusSessions", []), "activeTimer": None, "activePomodoro": None, "pomodoroSettings": {"focusMinutes": 25, "shortBreakMinutes": 5, "longBreakMinutes": 15}, "checkinTasks": meta.get("checkinTasks", []), "checkinRecords": meta.get("checkinRecords", [])}}


def test_checkin_date_rule_across_timezones(browser, url):
    task = {"id": "tz-task", "title": "跨时区打卡", "description": "", "startDate": "", "endDate": "", "createdAt": "2026-12-01T00:00:00.000Z"}
    record = {"id": "tz-record", "taskId": "tz-task", "date": "2026-12-03", "checkedAt": "2026-12-04T04:30:00.000Z", "timezoneOffsetMinutes": -300, "timeZone": "America/New_York"}
    meta = meta_project({"checkinTasks": [task], "checkinRecords": [record]})
    errors = []
    try:
        for zone in ("America/New_York", "Asia/Shanghai"):
            context = browser.new_context(viewport={"width": 1440, "height": 1000}, timezone_id=zone)
            page = context.new_page()
            page.on("pageerror", lambda error: errors.append(str(error)))
            try:
                page.goto(url, wait_until="domcontentloaded")
                wait_app(page)
                seed_local_projects(page, url, [meta])
                page.locator(".nav-item", has_text="常驻打卡").click()
                page.wait_for_selector("text=DAILY CHECK-IN", timeout=5000)
                page.get_by_role("button", name="历史与统计").click()
                page.wait_for_selector(".checkin-history", timeout=5000)
                page.locator('input[aria-label="打卡查看日期"]').fill("2026-12-03")
                page.wait_for_timeout(200)
                assert page.locator(".checkin-record").count() == 1, zone
                page.locator('input[aria-label="打卡查看日期"]').fill("2026-12-04")
                page.wait_for_timeout(200)
                assert page.locator(".checkin-record").count() == 0, zone
            finally:
                context.close()
        assert not errors, errors
        print("PASS check-in date remains the stored local calendar date across timezones")
    finally:
        pass


def test_actual_hours_reconciliation(browser, url):
    project = custom_project("p6-hours")
    task = project["stages"][0]["tasks"][0]
    task["actualHours"] = 3
    entry = {"id": "hours-entry", "taskId": task["id"], "projectId": project["id"], "stageId": project["stages"][0]["id"], "startedAt": "2026-12-03T08:00:00.000Z", "endedAt": "2026-12-03T09:00:00.000Z", "seconds": 3600}
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    try:
        seed_local_projects(page, url, [project, meta_project({"timeEntries": [entry]})])
        open_project(page)
        expand_first_stage(page)
        page.locator(".stage-task-main").first.click()
        page.wait_for_selector(".task-drawer", timeout=5000)
        assert "手工 2h + 计时 1h" in page.locator(".task-drawer").inner_text()
        page.locator('.task-drawer button[aria-label="编辑任务"]').click()
        page.wait_for_selector(".task-form", timeout=5000)
        assert float(page.locator(".task-form input[name=manualActualHours]").input_value()) == 2
        page.get_by_role("button", name="保存任务").click()
        page.wait_for_timeout(300)
        saved = stored_task(page, task["id"])
        assert saved["manualActualHours"] == 2 and saved["actualHours"] == 3

        page.locator(".focus-btn").click()
        page.wait_for_selector(".focus-center", timeout=5000)
        page.get_by_role("button", name="历史", exact=True).click()
        page.locator(".focus-history").first.locator(".danger-icon").click()
        page.locator(".modal").get_by_role("button", name="删除记录").click()
        page.wait_for_timeout(400)
        saved = stored_task(page, task["id"])
        assert saved["manualActualHours"] == 2 and saved["actualHours"] == 2, saved
        assert not errors, errors
        print("PASS manual actual hours and timer entries reconcile without double counting")
    finally:
        context.close()


def test_history_snapshots_review_project_and_delete_protection(browser, url):
    project = custom_project("p6-history")
    project["title"] = "历史项目"
    task = project["stages"][0]["tasks"][0]
    task["title"] = "历史任务"
    stage = project["stages"][0]
    entry = {"id": "history-entry", "taskId": task["id"], "projectId": project["id"], "stageId": stage["id"], "startedAt": "2026-12-03T08:00:00.000Z", "endedAt": "2026-12-03T09:00:00.000Z", "seconds": 3600}
    focus = {"id": "history-focus", "taskId": task["id"], "projectId": project["id"], "stageId": stage["id"], "mode": "focus", "startedAt": "2026-12-03T09:00:00.000Z", "endedAt": "2026-12-03T09:25:00.000Z", "minutes": 25, "completed": True}
    checkin_task = {"id": "history-checkin", "title": "历史打卡", "description": "", "startDate": "", "endDate": "", "createdAt": "2026-12-01T00:00:00.000Z"}
    checkin_record = {"id": "history-checkin-record", "taskId": "history-checkin", "date": datetime.date.today().isoformat(), "checkedAt": "2026-12-03T10:00:00.000Z"}
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    try:
        seed_local_projects(page, url, [project, meta_project({"timeEntries": [entry], "focusSessions": [focus], "checkinTasks": [checkin_task], "checkinRecords": [checkin_record]})])
        open_project(page)
        expand_first_stage(page)
        page.locator(".stage-task-main").first.click()
        page.wait_for_selector(".task-drawer", timeout=5000)
        page.locator('.task-drawer button[aria-label="删除任务"]').click()
        page.locator(".modal").get_by_role("button", name="删除任务").click()
        page.wait_for_timeout(400)
        meta = stored_meta(page)
        assert len(meta["timeEntries"]) == 1 and len(meta["focusSessions"]) == 1
        assert meta["timeEntries"][0]["taskTitle"] == "历史任务" and meta["timeEntries"][0]["projectTitle"] == "历史项目"
        assert meta["focusSessions"][0]["taskTitle"] == "历史任务" and meta["focusSessions"][0]["stageTitle"] == stage["title"]
        assert len(meta["checkinRecords"]) == 1

        page.locator(".focus-btn").click()
        page.wait_for_selector(".focus-center", timeout=5000)
        page.get_by_role("button", name="历史", exact=True).click()
        assert "历史任务" in page.locator(".focus-history").first.inner_text()
        page.locator(".modal [data-modal-close]").click()

        page.locator(".nav-item", has_text="复盘统计").click()
        page.wait_for_selector(".review-form", timeout=5000)
        page.locator(".review-form select").select_option(label="历史项目")
        page.locator(".review-form textarea").first.fill("关联项目复盘")
        page.get_by_role("button", name="保存本周复盘").click()
        page.wait_for_timeout(400)
        page.locator(".nav-item", has_text="复盘历史").click()
        page.wait_for_selector(".review-history-list", timeout=5000)
        assert "历史项目" in page.locator(".review-history-list").inner_text()
        page.locator(".review-filters select").select_option(label="历史项目")
        assert page.locator(".review-history-list article").count() == 1
        page.locator(".review-filters select").select_option("")
        page.locator(".review-history-list article").first.get_by_role("button", name="编辑复盘").click()
        page.locator(".modal .review-form select").select_option("")
        page.get_by_role("button", name="保存修改").click()
        page.wait_for_timeout(300)
        review = stored_meta(page)["reviews"][0]
        assert not review.get("projectId")
        page.locator(".review-filters select").select_option("__none__")
        assert page.locator(".review-history-list article").count() == 1
        page.locator(".review-filters select").select_option("")
        page.locator(".review-history-list article").first.get_by_role("button", name="编辑复盘").click()
        page.locator(".modal .review-form select").select_option(label="历史项目")
        page.get_by_role("button", name="保存修改").click()
        page.wait_for_timeout(300)
        assert stored_meta(page)["reviews"][0]["projectId"] == project["id"]

        page.locator('.sidebar .nav-item[data-nav="项目"]').click()
        page.wait_for_selector(".project-list-grid .project-card", timeout=5000)
        page.locator(".project-list-grid .project-card", has_text="历史项目").click()
        page.wait_for_selector(".project-title-row h1", timeout=5000)
        page.locator(".title-actions .menu-wrap > button").click()
        page.locator(".title-actions .mini-menu").get_by_role("button", name="删除项目").click()
        page.locator(".modal").get_by_role("button", name="删除项目").click()
        page.wait_for_timeout(400)
        meta = stored_meta(page)
        assert len(meta["timeEntries"]) == 1 and len(meta["focusSessions"]) == 1 and len(meta["checkinRecords"]) == 1
        assert len(meta["reviews"]) == 1 and meta["reviews"][0]["projectTitle"] == "历史项目"
        page.locator(".nav-item", has_text="复盘历史").click()
        page.wait_for_selector(".review-history-list", timeout=5000)
        assert "历史项目" in page.locator(".review-history-list").inner_text()
        assert not errors, errors
        print("PASS history snapshots, check-in retention and review project association survive project deletion")
    finally:
        context.close()


def test_delete_task_stage_project_preserves_history(browser, url):
    project = custom_project("p6-delete-history")
    third = json.loads(json.dumps(project["stages"][1]))
    third["id"] = "p6-delete-history-s3"
    third["title"] = "历史第三阶段"
    third["tasks"][0]["id"] = "p6-delete-history-t3"
    third["tasks"][0]["title"] = "历史第三任务"
    project["stages"].append(third)
    entries = []
    for index, stage in enumerate(project["stages"]):
        task = stage["tasks"][0]
        entries.append({"id": f"del-entry-{index}", "taskId": task["id"], "projectId": project["id"], "stageId": stage["id"], "startedAt": "2026-12-03T08:00:00.000Z", "endedAt": "2026-12-03T09:00:00.000Z", "seconds": 3600})
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    try:
        seed_local_projects(page, url, [project, meta_project({"timeEntries": entries})])
        open_project(page)
        expand_first_stage(page)
        page.locator(".stage-task-main").first.click()
        page.wait_for_selector(".task-drawer", timeout=5000)
        page.locator('.task-drawer button[aria-label="删除任务"]').click()
        page.locator(".modal").get_by_role("button", name="删除任务").click()
        page.wait_for_timeout(300)
        meta = stored_meta(page)
        assert len(meta["timeEntries"]) == 3 and meta["timeEntries"][0]["taskTitle"]

        stage2 = page.locator(".stage-card").nth(1)
        stage2.locator('button[aria-label="阶段操作"]').click()
        stage2.locator(".mini-menu").get_by_role("button", name="删除阶段").click()
        page.locator(".modal").get_by_role("button", name="删除阶段").click()
        page.wait_for_timeout(300)
        meta = stored_meta(page)
        assert len(meta["timeEntries"]) == 3
        by_id = {entry["id"]: entry for entry in meta["timeEntries"]}
        assert by_id["del-entry-0"].get("taskTitle") and by_id["del-entry-0"].get("projectTitle")
        assert by_id["del-entry-1"].get("taskTitle") and by_id["del-entry-1"].get("projectTitle")

        page.locator(".title-actions .menu-wrap > button").click()
        page.locator(".title-actions .mini-menu").get_by_role("button", name="删除项目").click()
        page.locator(".modal").get_by_role("button", name="删除项目").click()
        page.wait_for_timeout(300)
        meta = stored_meta(page)
        assert len(meta["timeEntries"]) == 3
        assert all(entry.get("stageTitle") for entry in meta["timeEntries"])
        assert stored_meta(page)["timeEntries"][0]["projectTitle"] == project["title"]
        assert not errors, errors
        print("PASS deleting task/stage/project snapshots and retains all timer history")
    finally:
        context.close()


def test_date_validation_and_import_warning(browser, url):
    project = custom_project("p6-dates")
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    tmp = Path(tempfile.mkdtemp(prefix="planflow-p6-dates-"))
    try:
        seed_local_projects(page, url, [project])
        open_project(page)
        page.get_by_role("button", name="编辑项目").click()
        page.wait_for_selector(".modal input[name=startDate]", timeout=5000)
        page.locator(".modal input[name=startDate]").fill("2027-01-01")
        page.locator(".modal input[name=endDate]").fill("2026-12-31")
        page.get_by_role("button", name="保存修改").click()
        assert "项目开始日期不能晚于项目结束日期" in page.locator(".modal .form-error").inner_text()
        page.locator(".modal [data-modal-close]").click()

        stage = page.locator(".stage-card").first
        stage.locator('button[aria-label="阶段操作"]').click()
        stage.locator(".mini-menu").get_by_role("button", name="编辑阶段").click()
        page.wait_for_selector(".modal input[name=startDate]", timeout=5000)
        page.locator(".modal input[name=startDate]").fill("2026-10-01")
        page.get_by_role("button", name="保存阶段").click()
        assert "阶段开始日期不能早于项目开始日期" in page.locator(".modal .form-error").inner_text()
        page.locator(".modal [data-modal-close]").click()

        if page.locator(".stage-task .task-status-icon").count() == 0:
            stage.locator(".stage-toggle").click()
        page.locator(".stage-task-main").first.click()
        page.wait_for_selector(".task-drawer", timeout=5000)
        page.locator('.task-drawer button[aria-label="编辑任务"]').click()
        page.wait_for_selector(".task-form", timeout=5000)
        page.locator(".task-form input[name=startDate]").fill("2026-10-01")
        page.get_by_role("button", name="保存任务").click()
        assert "不得早于范围开始日期" in page.locator(".form-error").inner_text()
        page.locator(".modal [data-modal-close]").click()

        invalid = json.loads(json.dumps(project))
        invalid["id"] = "p6-dates-import"
        invalid["startDate"] = "2027-02-01"
        invalid["endDate"] = "2027-01-01"
        path = tmp / "invalid-dates.json"
        path.write_text(json.dumps([invalid], ensure_ascii=False), encoding="utf-8")
        page.locator(".nav-item", has_text="设置与数据").click()
        page.wait_for_selector(".settings-panel", timeout=5000)
        page.locator('input[type="file"]').set_input_files(str(path))
        page.wait_for_selector("text=确认导入数据", timeout=5000)
        assert "日期范围异常" in page.locator(".modal").inner_text()
        page.locator(".modal").get_by_role("button", name="取消").click()
        assert not errors, errors
        print("PASS project/stage/task date bounds block saves and import warns without mutation")
    finally:
        context.close()
        import shutil
        shutil.rmtree(tmp, ignore_errors=True)


def test_template_draft_restore(browser, url):
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    page.on("dialog", lambda dialog: dialog.accept())
    try:
        page.goto(url, wait_until="domcontentloaded")
        wait_app(page)
        page.locator(".nav-item", has_text="项目模板").click()
        page.wait_for_selector("text=模板中心", timeout=5000)
        built_in = page.locator(".template-section").first.locator(".template-card").first
        built_in.locator(".template-menu-btn").click()
        built_in.get_by_role("button", name="预览", exact=True).click()
        page.get_by_role("dialog").get_by_role("button", name="编辑副本").click()
        page.wait_for_selector("text=TEMPLATE EDITOR", timeout=5000)
        page.get_by_role("button", name="编辑信息").click()
        page.wait_for_selector(".modal input[name=title]", timeout=5000)
        page.locator(".modal input[name=title]").fill("草稿恢复测试")
        page.get_by_role("button", name="保存修改").click()
        page.wait_for_timeout(400)
        key = "planflow-v1-template-draft:local"
        assert page.evaluate("(key) => Boolean(localStorage.getItem(key))", key)
        assert page.evaluate("() => { const event = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented }")

        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector("text=TEMPLATE EDITOR", timeout=5000)
        assert "草稿恢复测试" in page.locator(".page-heading").inner_text()
        page.get_by_role("button", name="放弃副本").click()
        page.locator(".modal").get_by_role("button", name="放弃修改").click()
        page.wait_for_timeout(300)
        assert not page.evaluate("(key) => localStorage.getItem(key)", key)
        assert not errors, errors
        print("PASS template draft survives refresh, restores, and clears after discard")
    finally:
        context.close()


def test_scroll_and_focus_management(browser, url):
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    try:
        seed_local_projects(page, url, project_set("p6-focus"))
        page.locator('.sidebar .nav-item[data-nav="项目"]').click()
        page.wait_for_selector(".project-list-toolbar", timeout=5000)
        page.evaluate("window.scrollTo(0, 400)")
        page.locator('.sidebar .nav-item[data-nav="日历"]').click()
        page.wait_for_selector(".calendar-panel", timeout=5000)
        page.wait_for_timeout(200)
        assert page.evaluate("window.scrollY") == 0
        active = page.evaluate("({tag: document.activeElement?.tagName, text: document.activeElement?.textContent})")
        assert active["tag"] == "H1" and "日历" in active["text"], active

        page.locator('.sidebar .nav-item[data-nav="项目"]').click()
        page.wait_for_selector(".project-list-grid .project-card", timeout=5000)
        page.locator(".project-list-grid .project-card").first.click()
        page.wait_for_selector(".stage-toggle", timeout=5000)
        expand_first_stage(page)
        page.locator(".stage-task-main").first.click()
        page.wait_for_selector(".task-drawer", timeout=5000)
        assert page.evaluate("document.activeElement?.tagName") == "H2"
        page.locator('.task-drawer button[aria-label="关闭任务详情"]').click()
        page.wait_for_selector(".task-drawer", state="detached", timeout=5000)
        assert page.evaluate("document.activeElement?.tagName") != "BODY"
        assert not errors, errors
        print("PASS page changes scroll to top/focus heading and drawer focus restores")
    finally:
        context.close()


def test_multi_tab_timer_consistency(browser, url):
    project = custom_project("p6-timer")
    first_id = project["stages"][0]["tasks"][0]["id"]
    second = json.loads(json.dumps(project["stages"][0]["tasks"][0]))
    second["id"] = "p6-timer-t2"
    second["title"] = "第二个计时任务"
    project["stages"][0]["tasks"].append(second)
    errors = []
    context = browser.new_context(viewport={"width": 1440, "height": 1000})
    page1 = context.new_page()
    page2 = context.new_page()
    for page in (page1, page2):
        page.on("pageerror", lambda error: errors.append(str(error)))
    try:
        seed_local_projects(page1, url, [project])
        page2.goto(url, wait_until="domcontentloaded")
        wait_app(page2)

        open_project(page1)
        expand_first_stage(page1)
        page1.locator(".stage-task-main").first.click()
        page1.wait_for_selector(".task-drawer", timeout=5000)
        page1.get_by_role("button", name="开始计时").click()
        page1.wait_for_selector(".focus-center", timeout=5000)
        page1.keyboard.press("Escape")
        page1.wait_for_selector(".focus-center", state="detached", timeout=5000)

        page2.wait_for_selector(".focus-btn.active", timeout=5000)
        open_project(page2)
        expand_first_stage(page2)
        page2.locator(".stage-task-main").nth(1).click()
        page2.wait_for_selector(".task-drawer", timeout=5000)
        page2.get_by_role("button", name="开始计时").click()
        page2.wait_for_selector(".toast:has-text('已有计时器')", timeout=5000)
        assert stored_meta(page2)["activeTimer"]["taskId"] == first_id

        page2.locator('.task-drawer button[aria-label="关闭任务详情"]').click()
        page2.locator(".focus-btn").click()
        page2.wait_for_selector(".focus-center", timeout=5000)
        page2.wait_for_timeout(2100)
        page2.get_by_role("button", name="结束并保存").click()
        wait_meta(page2, lambda meta: meta["activeTimer"] is None and len(meta["timeEntries"]) == 1)

        wait_meta(page1, lambda meta: meta["activeTimer"] is None and len(meta["timeEntries"]) == 1)
        task1 = stored_task(page1, first_id)
        assert task1["actualHours"] > 0, task1
        page1.reload(wait_until="domcontentloaded")
        wait_app(page1)
        meta = stored_meta(page1)
        assert meta["activeTimer"] is None and len(meta["timeEntries"]) == 1
        assert not errors, errors
        print("PASS two tabs share one active timer; finish updates both tabs and survives reload")
    finally:
        context.close()


def checklist_tree_fixture():
    leaf = lambda sid, title, done: {"id": sid, "title": title, "done": done}
    two = {"id": "tri-2", "title": "两级父", "done": False, "children": [leaf("tri-2a", "两级完成", True), leaf("tri-2b", "两级未完成", False)]}
    three = {"id": "tri-3", "title": "三级父", "done": False, "children": [{"id": "tri-3a", "title": "三级中间", "done": False, "children": [leaf("tri-3b", "三级完成", True), leaf("tri-3c", "三级未完成", False)]}]}
    six_leaf = leaf("tri-6f", "六级未完成", False)
    six = leaf("tri-6e", "六级完成", True)
    node = {"id": "tri-6", "title": "六级5", "done": False, "children": [six, six_leaf]}
    for level in range(4, 0, -1):
        node = {"id": f"tri-6-{level}", "title": f"六级{level}", "done": False, "children": [node]}
    return [two, three, node]


def click_checkbox(page, title):
    row = page.locator(".subtask-row", has_text=title).first
    row.evaluate("el => el.scrollIntoView({block:'center'})")
    page.wait_for_timeout(150)
    row.locator('input[type=checkbox]').evaluate('el => el.click()')
    page.wait_for_timeout(250)


def assert_checkbox_state(page, title, expected):
    row = page.locator(".subtask-row", has_text=title).first
    inp = row.locator('input[type=checkbox]')
    actual = {"indeterminate": inp.evaluate("(el) => el.indeterminate"), "checked": inp.is_checked(), "aria": inp.get_attribute("aria-checked"), "row": row.inner_text()}
    assert actual["indeterminate"] == (expected == "partial"), (title, expected, actual)
    assert actual["checked"] == (expected == "done"), (title, expected, actual)
    if expected == "partial":
        assert actual["aria"] == "mixed", (title, expected, actual)


def test_checklist_tristate_recursive(browser, url):
    project = custom_project("p6-tristate")
    task = project["stages"][0]["tasks"][0]
    task["subtasks"] = checklist_tree_fixture()
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    try:
        seed_local_projects(page, url, [project])
        open_first_task(page)
        for title in ("两级父", "三级父", "三级中间", "六级1", "六级2", "六级3", "六级4", "六级5"):
            assert_checkbox_state(page, title, "partial")
        assert_checkbox_state(page, "两级完成", "done")
        assert_checkbox_state(page, "两级未完成", "empty")
        assert_checkbox_state(page, "六级未完成", "empty")
        stored = stored_task(page, task["id"])
        assert find_subtask(stored["subtasks"], "两级父")["done"] is False
        assert find_subtask(stored["subtasks"], "六级1")["done"] is False

        row = page.locator(".subtask-row", has_text="两级父").first
        row.locator('input[type=checkbox]').click()
        page.wait_for_timeout(250)
        assert_checkbox_state(page, "两级父", "done")
        assert_checkbox_state(page, "两级未完成", "done")
        click_checkbox(page, "两级父")
        assert_checkbox_state(page, "两级父", "empty")
        assert_checkbox_state(page, "两级完成", "empty")

        click_checkbox(page, "三级父")
        assert_checkbox_state(page, "三级父", "done")
        click_checkbox(page, "三级未完成")
        assert_checkbox_state(page, "三级父", "partial")
        assert_checkbox_state(page, "三级中间", "partial")

        click_checkbox(page, "六级1")
        for title in ("六级1", "六级2", "六级3", "六级4", "六级5"):
            assert_checkbox_state(page, title, "done")
        click_checkbox(page, "六级未完成")
        for title in ("六级1", "六级2", "六级3", "六级4", "六级5"):
            assert_checkbox_state(page, title, "partial")

        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        open_first_task(page)
        assert_checkbox_state(page, "两级父", "empty")
        for title in ("三级父", "六级1"):
            assert_checkbox_state(page, title, "partial")
        assert not errors, errors
        print("PASS checklist tri-state at 2/3/6 levels, ancestor recalculation, subtree complete/uncheck and reload")
    finally:
        context.close()


def test_note_editing(browser, url):
    project = custom_project("p6-note")
    task_id = project["stages"][0]["tasks"][0]["id"]
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    try:
        seed_local_projects(page, url, [project])
        open_first_task(page)
        page.locator("#note-input").fill("原始执行记录")
        page.get_by_role("button", name="添加记录").click()
        page.wait_for_timeout(300)
        original = stored_task(page, task_id)["notes"][0]
        assert original["content"] == "原始执行记录"

        page.get_by_role("button", name="编辑执行记录").click()
        page.locator('input[aria-label="执行记录日期"]').fill("2026-12-01")
        page.locator('textarea[aria-label="执行记录内容"]').fill("修改后的执行记录")
        page.get_by_role("button", name="取消").click()
        assert stored_task(page, task_id)["notes"][0]["content"] == "原始执行记录"

        page.get_by_role("button", name="编辑执行记录").click()
        page.locator('input[aria-label="执行记录日期"]').fill("2026-12-01")
        page.locator('textarea[aria-label="执行记录内容"]').fill("修改后的执行记录")
        page.get_by_role("button", name="保存修改").click()
        page.wait_for_timeout(400)
        edited = stored_task(page, task_id)["notes"][0]
        assert edited["id"] == original["id"]
        assert edited["date"] == "2026-12-01"
        assert edited["content"] == "修改后的执行记录"
        assert edited.get("updatedAt")

        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        open_first_task(page)
        assert page.locator(".note-item").first.inner_text().find("修改后的执行记录") >= 0
        assert not errors, errors
        print("PASS execution notes edit content/date, preserve id, cancel and reload")
    finally:
        context.close()


def add_subtask(page, title, parent=None):
    if parent:
        page.get_by_role("button", name=f"为 {parent} 添加子项").click()
        form = page.locator(".nested-child", has=page.locator(f'input[aria-label="为 {parent} 添加子项标题"]'))
        form.locator("input").fill(title)
        form.get_by_role("button", name="添加").click()
    else:
        form = page.locator(".add-subtask-form").first
        form.locator("input[name=subtask]").fill(title)
        form.get_by_role("button", name="添加").click()
    page.wait_for_timeout(250)


def test_nested_checklist(browser, url):
    project = custom_project("p6-nested")
    task_id = project["stages"][0]["tasks"][0]["id"]
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    try:
        seed_local_projects(page, url, [project])
        open_first_task(page)
        add_subtask(page, "一级清单")
        add_subtask(page, "二级清单", "一级清单")
        add_subtask(page, "三级清单", "二级清单")
        stored = stored_task(page, task_id)
        assert find_subtask(stored["subtasks"], "三级清单") is not None
        assert stored["subtasks"][0]["children"][0]["children"][0]["title"] == "三级清单"
        paddings = page.evaluate("""() => ['一级清单','二级清单','三级清单'].map(title => parseFloat(getComputedStyle([...document.querySelectorAll('.subtask-row')].find(row => row.textContent.includes(title))).paddingLeft))""")
        assert paddings[0] < paddings[1] < paddings[2], paddings

        row = page.locator(".subtask-row", has_text="三级清单")
        row.locator('input[type=checkbox]').click()
        page.wait_for_timeout(300)
        stored = stored_task(page, task_id)
        assert find_subtask(stored["subtasks"], "一级清单")["done"] is True
        assert stored["status"] == "done"

        page.get_by_role("button", name="编辑子任务 三级清单").click()
        editor = page.locator('input[aria-label="编辑子任务 三级清单"]')
        assert editor.evaluate("el => getComputedStyle(el).opacity === '1'")
        editor.click()
        editor.fill("三级清单改名")
        page.get_by_role("button", name="保存", exact=True).click()
        page.wait_for_timeout(300)
        assert find_subtask(stored_task(page, task_id)["subtasks"], "三级清单改名") is not None

        add_subtask(page, "二级待办", "一级清单")
        stored = stored_task(page, task_id)
        assert find_subtask(stored["subtasks"], "一级清单")["done"] is False
        assert stored["status"] == "doing"

        page.get_by_role("button", name="上移子任务 二级待办").click()
        page.wait_for_timeout(200)
        stored = stored_task(page, task_id)
        children = find_subtask(stored["subtasks"], "一级清单")["children"]
        assert children[0]["title"] == "二级待办"

        page.get_by_role("button", name="删除子任务 二级待办").click()
        page.locator(".modal").get_by_role("button", name="删除子任务").click()
        page.wait_for_timeout(300)
        assert find_subtask(stored_task(page, task_id)["subtasks"], "二级待办") is None

        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        open_first_task(page)
        assert page.locator(".subtask-row", has_text="三级清单改名").count() == 1
        assert "3" in page.locator(".drawer-progress").inner_text()
        assert not errors, errors
        print("PASS nested checklist supports 3+ levels: add, edit, complete, move, delete, reload")
    finally:
        context.close()


def synthetic_task_drag(page, dragged_title, target_title, after=True):
    page.evaluate("""({dragged, target, after}) => {
      const rows = [...document.querySelectorAll('.stage-task')];
      const source = rows.find(row => row.textContent.includes(dragged));
      const targetRow = rows.find(row => row.textContent.includes(target));
      const dt = new DataTransfer();
      source.querySelector('.task-drag').dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
      const rect = targetRow.getBoundingClientRect();
      const clientY = after ? rect.bottom - 3 : rect.top + 3;
      targetRow.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt, clientY }));
      targetRow.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt, clientY }));
    }""", {"dragged": dragged_title, "target": target_title, "after": after})
    page.wait_for_timeout(400)


def test_drag_sort_stages_and_tasks(browser, url):
    project = custom_project("p6-sort")
    third = json.loads(json.dumps(project["stages"][1]))
    third["id"] = "p6-sort-s3"
    third["title"] = "第三阶段"
    third["tasks"][0]["id"] = "p6-sort-t3"
    third["tasks"][0]["title"] = "第三任务"
    project["stages"].append(third)
    for index, title in enumerate(("任务甲", "任务乙", "任务丙")):
        task = project["stages"][0]["tasks"][0] if index == 0 else json.loads(json.dumps(project["stages"][0]["tasks"][0]))
        task["id"] = f"p6-sort-task-{index}"
        task["title"] = title
        if index == 0:
            project["stages"][0]["tasks"] = [task]
        else:
            project["stages"][0]["tasks"].append(task)
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    try:
        seed_local_projects(page, url, [project])
        open_project(page)
        stage_card = page.locator(".stage-card").nth(2)
        box = stage_card.bounding_box()
        page.locator(".stage-drag").first.drag_to(stage_card, target_position={"x": 100, "y": box["height"] - 8})
        page.wait_for_timeout(400)
        stored = page.evaluate("JSON.parse(localStorage.getItem('planflow-v1-projects')).find(p=>p.id==='p6-sort')")
        assert [stage["id"] for stage in stored["stages"]][-1] == "p6-sort-s1", [stage["id"] for stage in stored["stages"]]

        page.locator(".stage-card").nth(1).locator('button[aria-label="阶段操作"]').click()
        page.locator(".stage-card").nth(1).locator(".mini-menu").get_by_role("button", name="上移阶段").click()
        page.wait_for_timeout(200)
        stored = page.evaluate("JSON.parse(localStorage.getItem('planflow-v1-projects')).find(p=>p.id==='p6-sort')")
        assert stored["stages"][0]["id"] == "p6-sort-s3"

        stage1 = page.locator(".stage-card", has_text="第一阶段")
        if stage1.locator(".stage-task").count() == 0:
            stage1.locator(".stage-toggle").click()
        stage1.scroll_into_view_if_needed()
        page.wait_for_timeout(250)
        synthetic_task_drag(page, "任务甲", "任务丙", True)
        stored = page.evaluate("JSON.parse(localStorage.getItem('planflow-v1-projects')).find(p=>p.id==='p6-sort')")
        stage1_data = next(stage for stage in stored["stages"] if stage["id"] == "p6-sort-s1")
        task_ids = [task["id"] for task in stage1_data["tasks"]]
        assert task_ids[-1] == "p6-sort-task-0", task_ids

        stage1.get_by_role("button", name="上移任务 任务甲").click()
        page.wait_for_timeout(200)
        stored = page.evaluate("JSON.parse(localStorage.getItem('planflow-v1-projects')).find(p=>p.id==='p6-sort')")
        stage1_data = next(stage for stage in stored["stages"] if stage["id"] == "p6-sort-s1")
        task_ids = [task["id"] for task in stage1_data["tasks"]]
        assert task_ids[-2] == "p6-sort-task-0", task_ids

        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        stored = page.evaluate("JSON.parse(localStorage.getItem('planflow-v1-projects')).find(p=>p.id==='p6-sort')")
        assert stored["stages"][0]["id"] == "p6-sort-s3"
        stage1_data = next(stage for stage in stored["stages"] if stage["id"] == "p6-sort-s1")
        assert [task["id"] for task in stage1_data["tasks"]][-2:] == ["p6-sort-task-0", "p6-sort-task-2"]
        assert not errors, errors
        print("PASS stage/task drag sorting, up/down fallbacks and reload persistence")
    finally:
        context.close()


def project_set(prefix):
    high = valid_project(f"{prefix}-high", "高优先项目", "高优任务")
    high.update({"priority": "high", "category": "工作", "status": "active", "startDate": "2026-12-01", "endDate": "2027-06-01"})
    high["stages"][0]["tasks"][0]["status"] = "done"
    low = valid_project(f"{prefix}-low", "低优先项目", "低优任务")
    low.update({"priority": "low", "category": "学习", "status": "active", "startDate": "2026-11-01", "endDate": "2027-03-01"})
    paused = valid_project(f"{prefix}-paused", "暂停项目", "暂停任务")
    paused.update({"priority": "medium", "category": "工作", "status": "paused", "startDate": "2026-10-01", "endDate": "2027-01-01"})
    archived = valid_project(f"{prefix}-archived", "归档项目", "归档任务")
    archived.update({"priority": "medium", "category": "生活", "status": "archived", "startDate": "2026-09-01", "endDate": "2026-12-01"})
    return [high, low, paused, archived]


def test_unified_project_navigation(browser, url):
    projects = project_set("p6-nav")
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    try:
        seed_local_projects(page, url, projects)
        items = page.locator('.sidebar .nav-item[data-nav="项目"]')
        assert items.count() == 1
        sidebar_text = page.locator(".main-nav").inner_text()
        assert "我的项目" not in sidebar_text and "项目列表" not in sidebar_text
        items.click()
        page.wait_for_selector(".project-list-toolbar", timeout=5000)
        assert page.locator(".page-heading h1").inner_text() == "项目管理"
        page.locator(".project-list-grid .project-card").first.click()
        page.wait_for_selector(".project-title-row h1", timeout=5000)
        page.locator(".back-link").click()
        page.wait_for_selector(".project-list-toolbar", timeout=5000)
        page.locator('.sidebar .nav-item[data-nav="总览"]').click()
        page.wait_for_selector(".welcome-row", timeout=5000)
        page.get_by_role("button", name="查看全部").click()
        page.wait_for_selector(".project-list-toolbar", timeout=5000)
        assert page.locator('.sidebar .nav-item[data-nav="项目"]').count() == 1
        assert not errors, errors
        print("PASS one desktop project entry, list/detail/back and home view-all flow")
    finally:
        context.close()


def test_subtask_partial_and_manual_done(browser, url):
    today = datetime.date.today().isoformat()
    project = custom_project("p6-partial")
    task = project["stages"][0]["tasks"][0]
    task["title"] = "部分完成任务"
    task["status"] = "todo"
    task["dueDate"] = today
    task["subtasks"] = [{ "id": "part-1", "title": "已完成项", "done": True }, { "id": "part-2", "title": "未完成项", "done": False, "children": [{ "id": "part-3", "title": "深层未完成", "done": False }] }]
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    try:
        seed_local_projects(page, url, [project])
        assert page.locator(".task-check.partial").count() >= 1
        open_project(page)
        expand_first_stage(page)
        task_row = page.locator(".stage-task", has_text="部分完成任务")
        assert task_row.locator(".task-status-icon.partial").count() == 1
        assert stored_task(page, task["id"])["status"] == "todo"

        task_row.locator(".task-status-icon").click()
        page.wait_for_timeout(300)
        assert stored_task(page, task["id"])["status"] == "done"
        assert task_row.locator(".task-status-icon.box-done").count() == 1
        task_row.locator(".task-status-icon").click()
        page.wait_for_timeout(300)
        assert stored_task(page, task["id"])["status"] == "doing"
        assert task_row.locator(".task-status-icon.partial").count() == 1
        assert not errors, errors
        print("PASS task boxes show empty/partial/done while manual completion still works")
    finally:
        context.close()


def test_project_archive_and_restore(browser, url):
    projects = project_set("p6-archive")
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    try:
        seed_local_projects(page, url, projects)
        assert "归档项目" not in page.locator(".project-grid").first.inner_text()
        page.locator('.sidebar .nav-item[data-nav="项目"]').click()
        page.wait_for_selector(".project-list-toolbar", timeout=5000)
        card = page.locator(".project-list-grid .project-card", has_text="高优先项目")
        card.locator('button[aria-label="项目操作"]').click()
        card.locator(".mini-menu").get_by_role("button", name="归档项目", exact=True).click()
        page.locator(".modal").get_by_role("button", name="归档项目", exact=True).click()
        page.wait_for_timeout(400)
        assert page.locator(".project-list-grid .project-card").count() == 2
        archived = next(project for project in page.evaluate("JSON.parse(localStorage.getItem('planflow-v1-projects'))") if project["id"] == "p6-archive-high")
        assert archived["status"] == "archived"
        assert archived["stages"][0]["tasks"][0]["id"] == "p6-archive-high-t1"

        page.locator('select[aria-label="归档筛选"]').select_option("archived")
        archived_card = page.locator(".project-list-grid .project-card", has_text="高优先项目")
        assert archived_card.count() == 1
        archived_card.locator('button[aria-label="项目操作"]').click()
        archived_card.locator(".mini-menu").get_by_role("button", name="恢复归档", exact=True).click()
        page.locator(".modal").get_by_role("button", name="恢复归档", exact=True).click()
        page.wait_for_timeout(400)
        assert page.locator(".project-list-grid .project-card").count() == 1
        assert next(project for project in page.evaluate("JSON.parse(localStorage.getItem('planflow-v1-projects'))") if project["id"] == "p6-archive-high")["status"] == "active"

        page.locator('select[aria-label="归档筛选"]').select_option("active")
        page.locator(".project-list-grid .project-card", has_text="低优先项目").click()
        page.wait_for_selector(".project-title-row h1", timeout=5000)
        page.locator(".project-more-btn").click()
        page.locator(".project-menu").get_by_role("button", name="归档项目", exact=True).click()
        page.locator(".modal").get_by_role("button", name="归档项目", exact=True).click()
        page.wait_for_timeout(400)
        low = next(project for project in page.evaluate("JSON.parse(localStorage.getItem('planflow-v1-projects'))") if project["id"] == "p6-archive-low")
        assert low["status"] == "archived" and low["stages"] and low["stages"][0]["tasks"]
        page.locator(".project-more-btn").click()
        page.locator(".project-menu").get_by_role("button", name="恢复归档", exact=True).click()
        page.locator(".modal").get_by_role("button", name="恢复归档", exact=True).click()
        page.wait_for_timeout(400)
        assert next(project for project in page.evaluate("JSON.parse(localStorage.getItem('planflow-v1-projects'))") if project["id"] == "p6-archive-low")["status"] == "active"

        page.locator(".project-more-btn").click()
        page.locator(".project-menu").get_by_role("button", name="归档项目", exact=True).click()
        page.locator(".modal").get_by_role("button", name="归档项目", exact=True).click()
        page.wait_for_timeout(400)
        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        page.locator('.sidebar .nav-item[data-nav="项目"]').click()
        page.wait_for_selector(".project-list-toolbar", timeout=5000)
        assert page.locator(".project-list-grid .project-card", has_text="低优先项目").count() == 0
        page.locator('select[aria-label="归档筛选"]').select_option("archived")
        assert page.locator(".project-list-grid .project-card", has_text="低优先项目").count() == 1
        assert not errors, errors
        print("PASS archive/restore confirmation, default hiding, archive filter and reload persistence")
    finally:
        context.close()


def test_project_list_filters_and_sort(browser, url):
    projects = project_set("p6-list")
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    try:
        seed_local_projects(page, url, projects)
        page.locator('.sidebar .nav-item[data-nav="项目"]').click()
        page.wait_for_selector(".project-list-toolbar", timeout=5000)
        assert page.locator(".project-list-grid .project-card").count() == 3
        assert "归档项目" not in page.locator(".project-list-grid").inner_text()

        page.locator('select[aria-label="项目状态筛选"]').select_option("paused")
        assert page.locator(".project-list-grid .project-card").count() == 1
        assert "暂停项目" in page.locator(".project-list-grid").inner_text()
        page.locator('select[aria-label="项目状态筛选"]').select_option("all")

        page.locator('select[aria-label="项目分类筛选"]').select_option("工作")
        assert page.locator(".project-list-grid .project-card").count() == 2
        page.locator('select[aria-label="项目分类筛选"]').select_option("all")

        page.locator('select[aria-label="归档筛选"]').select_option("all")
        assert page.locator(".project-list-grid .project-card").count() == 4
        page.locator('select[aria-label="归档筛选"]').select_option("archived")
        assert page.locator(".project-list-grid .project-card").count() == 1
        assert "归档项目" in page.locator(".project-list-grid").inner_text()
        page.locator('select[aria-label="归档筛选"]').select_option("active")

        page.locator('select[aria-label="项目排序"]').select_option("priority")
        assert "高优先项目" in page.locator(".project-list-grid .project-card").first.inner_text()
        page.locator('select[aria-label="项目排序"]').select_option("name")
        names = page.locator(".project-list-grid .project-card-title").all_inner_texts()
        sorted_names = page.evaluate("(names) => [...names].sort((a,b) => a.localeCompare(b, 'zh-CN'))", names)
        assert names == sorted_names, names
        page.locator('select[aria-label="项目排序"]').select_option("progress")
        assert "高优先项目" in page.locator(".project-list-grid .project-card").first.inner_text()
        page.locator('select[aria-label="项目排序"]').select_option("start-desc")
        assert "高优先项目" in page.locator(".project-list-grid .project-card").first.inner_text()

        page.locator(".project-list-search input").fill("低优任务")
        assert page.locator(".project-list-grid .project-card").count() == 1
        assert "低优先项目" in page.locator(".project-list-grid").inner_text()
        page.get_by_role("button", name="清除筛选").click()
        assert page.locator(".project-list-grid .project-card").count() == 3

        page.locator(".project-list-grid .project-card").first.click()
        page.wait_for_selector(".project-title-row h1", timeout=5000)
        assert not errors, errors
        print("PASS project list filters, archive view, progress/priority/date/name sorting and navigation")
    finally:
        context.close()


def test_nested_note_export_import(browser, url):
    project = custom_project("p6-export")
    project["status"] = "archived"
    task = project["stages"][0]["tasks"][0]
    task["subtasks"] = [{ "id": "ex-s1", "title": "导出一级", "done": False, "children": [{ "id": "ex-s2", "title": "导出二级", "done": False, "children": [{ "id": "ex-s3", "title": "导出三级", "done": True }, { "id": "ex-s4", "title": "导出未完成", "done": False }] }] }]
    task["notes"] = [{ "id": "ex-n1", "date": "2026-12-01", "content": "导出执行记录", "updatedAt": "2026-12-03T00:00:00.000Z" }]
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    tmp = Path(tempfile.mkdtemp(prefix="planflow-p6-export-"))
    try:
        seed_local_projects(page, url, [project])
        page.locator(".nav-item", has_text="设置与数据").click()
        page.wait_for_selector(".settings-panel", timeout=5000)
        with page.expect_download(timeout=10000) as info:
            page.get_by_role("button", name="导出 JSON").click()
        path = tmp / "backup.json"
        info.value.save_as(str(path))
        context.close()

        context, page = new_page(browser, errors, console)
        page.goto(url, wait_until="domcontentloaded")
        wait_app(page)
        page.locator(".nav-item", has_text="设置与数据").click()
        page.wait_for_selector(".settings-panel", timeout=5000)
        page.locator('input[type="file"]').set_input_files(str(path))
        page.wait_for_selector("text=确认导入数据", timeout=5000)
        page.get_by_role("button", name="确认导入").click()
        page.wait_for_selector("text=确认导入数据", state="detached", timeout=5000)
        page.locator('.sidebar .nav-item[data-nav="项目"]').click()
        page.wait_for_selector(".project-list-toolbar", timeout=5000)
        page.locator('select[aria-label="归档筛选"]').select_option("archived")
        assert page.locator(".project-list-grid .project-card", has_text="Phase4 项目").count() == 1
        page.locator(".project-list-grid .project-card", has_text="Phase4 项目").click()
        page.wait_for_selector(".stage-toggle", timeout=5000)
        expand_first_stage(page)
        page.locator(".stage-task-main").first.click()
        page.wait_for_selector(".task-drawer", timeout=5000)
        assert page.locator(".subtask-row", has_text="导出三级").count() == 1
        assert_checkbox_state(page, "导出一级", "partial")
        assert_checkbox_state(page, "导出二级", "partial")
        assert "导出执行记录" in page.locator(".note-item").first.inner_text()
        assert not errors, errors
        print("PASS nested checklist, note metadata and archived status survive JSON export/import")
    finally:
        context.close()
        import shutil
        shutil.rmtree(tmp, ignore_errors=True)


def test_mobile_project_list_and_checklist(browser, url):
    projects = project_set("p6-mobile")
    project = projects[0]
    project["stages"][0]["tasks"][0]["status"] = "todo"
    project["stages"][0]["tasks"][0]["subtasks"] = [{ "id": "m1", "title": "手机一级", "done": True, "children": [{ "id": "m2", "title": "手机二级", "done": False, "children": [{ "id": "m3", "title": "手机三级", "done": True }, { "id": "m4", "title": "手机三级未完成", "done": False }] }] }]
    errors = []
    context = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    try:
        seed_local_projects(page, url, projects)
        page.locator(".mobile-bottom-nav button[data-page=projects]").click()
        page.wait_for_selector(".project-list-toolbar", timeout=5000)
        page.locator(".mobile-bottom-nav button[data-page=more]").click()
        page.wait_for_selector(".mobile-more-list", timeout=5000)
        assert page.locator('.mobile-more-list button[data-page="project-list"]').count() == 0
        page.locator(".mobile-bottom-nav button[data-page=projects]").click()
        page.wait_for_selector(".project-list-toolbar", timeout=5000)
        assert page.evaluate("document.documentElement.scrollWidth - window.innerWidth") <= 2
        assert page.locator(".project-list-grid .project-card").count() == 3
        page.locator('select[aria-label="归档筛选"]').select_option("archived")
        assert page.locator(".project-list-grid .project-card", has_text="归档项目").count() == 1
        page.locator('select[aria-label="归档筛选"]').select_option("active")
        page.locator(".project-list-grid .project-card").first.click()
        page.wait_for_selector(".stage-toggle", timeout=5000)
        expand_first_stage(page)
        assert page.locator(".task-drag").first.is_hidden()
        assert page.locator(".task-move-btn").first.is_visible()
        assert page.locator(".stage-task .task-status-icon.partial").count() == 1
        page.locator(".stage-task-main").first.click()
        page.wait_for_selector(".task-drawer", timeout=5000)
        assert page.locator(".subtask-row", has_text="手机三级未完成").count() == 1
        assert_checkbox_state(page, "手机一级", "partial")
        assert page.evaluate("document.documentElement.scrollWidth - window.innerWidth") <= 2
        assert page.locator(".task-drawer").bounding_box()["width"] <= 391
        assert not errors, errors
        print("PASS 390px mobile project list and nested checklist without overflow")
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
                test_delete_task_stage_project_preserves_history(browser, url)
                test_checkin_date_rule_across_timezones(browser, url)
                test_actual_hours_reconciliation(browser, url)
                test_history_snapshots_review_project_and_delete_protection(browser, url)
                test_date_validation_and_import_warning(browser, url)
                test_template_draft_restore(browser, url)
                test_scroll_and_focus_management(browser, url)
                test_multi_tab_timer_consistency(browser, url)
                test_checklist_tristate_recursive(browser, url)
                test_note_editing(browser, url)
                test_nested_checklist(browser, url)
                test_drag_sort_stages_and_tasks(browser, url)
                test_unified_project_navigation(browser, url)
                test_subtask_partial_and_manual_done(browser, url)
                test_project_archive_and_restore(browser, url)
                test_project_list_filters_and_sort(browser, url)
                test_nested_note_export_import(browser, url)
                test_mobile_project_list_and_checklist(browser, url)
            finally:
                browser.close()
        print("ALL PHASE 6 TESTS PASSED")
    finally:
        if proc:
            stop_process(proc)


if __name__ == "__main__":
    main()
