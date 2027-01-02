"""Phase 5 acceptance tests: time validation, deletion integrity, daily plan,
standing check-ins, quadrant board, template visuals, Gantt click and mobile UX."""

import datetime
import json
import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))

from phase1_fixes import (  # noqa: E402
    expand_first_stage, free_port, new_page, open_project, seed_local_projects,
    start_vite, stop_process, valid_project, wait_app,
)
from phase4_ux import custom_project, stored_meta, stored_task  # noqa: E402


def today_text():
    return datetime.date.today().isoformat()


def day_offset(days):
    return (datetime.date.today() + datetime.timedelta(days=days)).isoformat()


def mobile_page(browser, errors):
    context = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    return context, page


def no_overflow(page):
    return page.evaluate("document.documentElement.scrollWidth - window.innerWidth") <= 2


def synthetic_preview(page, selector, y, preview_text):
    page.evaluate("(sel) => { window.__pfdt = new DataTransfer(); document.querySelector(sel).dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: window.__pfdt })) }", selector)
    page.wait_for_timeout(150)
    page.evaluate("(y) => { const block = document.querySelector('.schedule-block'); const rect = document.querySelector('.schedule-blocks').getBoundingClientRect(); block.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: window.__pfdt, clientY: rect.top + y })) }", y)
    page.wait_for_timeout(200)
    assert preview_text in page.locator(".schedule-drop-preview").inner_text(), page.locator(".schedule-drop-preview").inner_text()
    page.evaluate("(sel) => document.querySelector(sel).dispatchEvent(new DragEvent('dragend', { bubbles: true }))", selector)
    page.wait_for_timeout(150)


def test_task_time_validation(browser, url):
    project = custom_project("p5-time")
    task_id = project["stages"][0]["tasks"][0]["id"]
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    try:
        seed_local_projects(page, url, [project])
        open_project(page)
        expand_first_stage(page)
        page.locator(".stage-task-main").first.click()
        page.wait_for_selector(".task-drawer", timeout=5000)
        page.locator('.task-drawer button[aria-label="编辑任务"]').click()
        page.wait_for_selector(".task-form", timeout=5000)
        original_title = page.locator(".task-form input[name=title]").input_value()
        page.locator(".task-form input[name=title]").fill("")
        page.get_by_role("button", name="保存任务").click()
        assert "请填写任务名称" in page.locator(".form-error").inner_text()
        page.locator(".task-form input[name=title]").fill(original_title)

        page.locator(".task-form input[name=plannedStart]").fill("2026-12-03T15:00")
        page.locator(".task-form input[name=plannedEnd]").fill("2026-12-03T14:00")
        page.get_by_role("button", name="保存任务").click()
        assert "计划结束时间必须晚于计划开始时间" in page.locator(".form-error").inner_text()
        assert page.locator(".task-form").count() == 1
        assert not stored_task(page, task_id).get("plannedStart")

        page.locator(".task-form input[name=plannedStart]").fill("")
        page.locator(".task-form input[name=plannedEnd]").fill("")
        page.locator(".task-form input[name=startDate]").fill("2026-12-20")
        page.locator(".task-form input[name=dueDate]").fill("2026-12-10")
        page.get_by_role("button", name="保存任务").click()
        assert "开始日期不能晚于截止日期" in page.locator(".form-error").inner_text()

        page.locator(".task-form input[name=startDate]").fill("2026-12-01")
        page.locator(".task-form input[name=dueDate]").fill("2026-12-10")
        page.locator(".task-form input[name=plannedStart]").fill("2026-12-03T15:00")
        page.locator(".task-form input[name=plannedEnd]").fill("2026-12-03T16:00")
        page.get_by_role("button", name="保存任务").click()
        page.wait_for_timeout(400)
        saved = stored_task(page, task_id)
        assert saved["plannedStart"] == "2026-12-03T15:00"
        assert saved["plannedEnd"] == "2026-12-03T16:00"
        assert not errors, errors
        print("PASS task and plan times reject inverted or half-filled ranges")
    finally:
        context.close()


def test_nested_delete_entries(browser, url):
    project = custom_project("p5-delete")
    task_id = project["stages"][0]["tasks"][0]["id"]
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    try:
        seed_local_projects(page, url, [project])
        open_project(page)
        expand_first_stage(page)
        page.locator(".stage-task-main").first.click()
        page.wait_for_selector(".task-drawer", timeout=5000)

        page.locator(".add-subtask-form input").fill("待删除子任务")
        page.locator(".add-subtask-form").get_by_role("button", name="添加").click()
        page.wait_for_timeout(300)
        page.locator('.task-drawer button[aria-label="删除子任务 待删除子任务"]').click()
        page.locator(".modal").get_by_role("button", name="删除子任务").click()
        page.wait_for_timeout(300)
        assert all(item["title"] != "待删除子任务" for item in stored_task(page, task_id)["subtasks"])

        page.locator("#note-input").fill("待删除执行记录")
        page.get_by_role("button", name="添加记录").click()
        page.wait_for_timeout(300)
        assert stored_task(page, task_id)["notes"][0]["content"] == "待删除执行记录"
        page.locator('.task-drawer button[aria-label="删除执行记录"]').click()
        page.locator(".modal").get_by_role("button", name="删除记录").click()
        page.wait_for_timeout(300)
        assert stored_task(page, task_id)["notes"] == []

        page.locator('.task-drawer button[aria-label="关闭任务详情"]').click()
        page.wait_for_selector(".task-drawer", state="detached", timeout=5000)
        assert not errors, errors
        print("PASS subtasks and execution records have confirmed delete entries")
    finally:
        context.close()


def test_daily_plan_filter_group_and_resize(browser, url):
    project = custom_project("p5-plan")
    first, second = project["stages"][0]["tasks"][0], project["stages"][1]["tasks"][0]
    first["title"] = "计划任务 A"
    first["status"] = "todo"
    first["estimatedHours"] = 2
    first.pop("plannedStart", None)
    first.pop("plannedEnd", None)
    second["title"] = "已完成任务 B"
    second["status"] = "done"
    second.pop("plannedStart", None)
    second.pop("plannedEnd", None)
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    try:
        page.set_viewport_size({"width": 1440, "height": 1200})
        seed_local_projects(page, url, [project])
        page.locator(".nav-item", has_text="每日计划").click()
        page.wait_for_selector(".schedule-panel", timeout=5000)
        plan_date = page.locator(".schedule-date-controls input").input_value()
        panel_text = page.locator(".unscheduled-panel").inner_text()
        assert "计划任务 A" in panel_text
        assert "已完成任务 B" not in panel_text
        assert "已完成任务 B" not in page.locator(".schedule-panel").inner_text()
        group = page.locator(".schedule-group").first
        assert project["title"] in group.inner_text()
        group.locator(".schedule-group-head").click()
        assert group.locator(".unscheduled-task").count() == 0
        group.locator(".schedule-group-head").click()
        page.locator(".unscheduled-task", has_text="计划任务 A").drag_to(page.locator(".schedule-hour").nth(9))
        page.wait_for_timeout(500)
        saved = stored_task(page, first["id"])
        assert saved["plannedStart"].startswith(f"{plan_date}T09:")
        block = page.locator(".schedule-block", has_text="计划任务 A")
        synthetic_preview(page, ".schedule-resize-start", 10.5 * 56, "开始时间 10:30")
        block.locator(".schedule-resize-start").drag_to(block, target_position={"x": 200, "y": 56})
        page.wait_for_timeout(500)
        page.wait_for_timeout(500)
        start_moved = stored_task(page, first["id"])
        assert start_moved["plannedStart"].startswith(f"{plan_date}T10:"), start_moved

        block.locator(".schedule-resize-start").drag_to(page.locator(".schedule-hour").nth(12))
        page.wait_for_timeout(500)
        page.wait_for_timeout(400)
        assert page.locator(".conflict-warning", has_text="开始时间必须早于结束时间").count() == 1
        assert stored_task(page, first["id"])["plannedStart"].startswith(f"{plan_date}T10:")

        block.locator(".schedule-resize:not(.schedule-resize-start)").drag_to(page.locator(".schedule-hour").nth(13))
        page.wait_for_timeout(500)
        page.wait_for_timeout(500)
        ended = stored_task(page, first["id"])
        assert ended["plannedEnd"].startswith(f"{plan_date}T13:"), ended

        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        page.locator(".nav-item", has_text="每日计划").click()
        page.wait_for_selector(".schedule-panel", timeout=5000)
        assert page.locator(".schedule-block", has_text="计划任务 A").count() == 1
        reloaded = stored_task(page, first["id"])
        assert reloaded["plannedStart"].startswith(f"{plan_date}T10:")
        assert reloaded["plannedEnd"].startswith(f"{plan_date}T13:")
        page.locator('.schedule-block button[aria-label^="调整 "]').click()
        page.wait_for_selector(".modal", timeout=5000)
        page.get_by_role("button", name="清除计划").click()
        assert "确认清除计划" in page.locator(".modal").inner_text()
        assert stored_task(page, first["id"])["plannedStart"]
        page.get_by_role("button", name="确认清除计划").click()
        page.wait_for_timeout(400)
        assert "plannedStart" not in stored_task(page, first["id"])
        assert not errors, errors
        print("PASS daily plan hides done tasks, groups by project and resizes both edges")
    finally:
        context.close()


def test_stage_and_template_delete_entries(browser, url):
    project = custom_project("p5-stage-delete")
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    try:
        seed_local_projects(page, url, [project])
        open_project(page)
        assert page.locator(".stage-card").count() == 2
        page.locator(".stage-card").nth(1).locator('button[aria-label="阶段操作"]').click()
        page.locator(".stage-card").nth(1).locator(".mini-menu").get_by_role("button", name="删除阶段").click()
        page.locator(".modal").get_by_role("button", name="删除阶段").click()
        page.wait_for_timeout(400)
        assert page.locator(".stage-card").count() == 1
        remaining_ids = [stage["id"] for stage in page.evaluate("JSON.parse(localStorage.getItem('planflow-v1-projects')).find(p=>p.id==='p5-stage-delete').stages")]
        assert "p5-stage-delete-s2" not in remaining_ids

        page.get_by_role("button", name="存为模板").first.click()
        page.locator(".nav-item", has_text="项目模板").click()
        page.wait_for_selector("text=我的模板", timeout=5000)
        my_section = page.locator(".template-section").nth(1)
        assert my_section.locator(".template-card").count() == 1
        my_card = my_section.locator(".template-card").first
        my_card.locator(".template-menu-btn").click()
        my_card.get_by_role("button", name="删除", exact=True).click()
        page.locator(".modal").get_by_role("button", name="删除模板").click()
        page.wait_for_timeout(400)
        templates = page.evaluate("JSON.parse(localStorage.getItem('planflow-v1-projects')).filter(p=>p.isTemplate&&!p.isSystem)")
        assert templates == []
        assert not errors, errors
        print("PASS stage and template delete entries confirm and clean persisted data")
    finally:
        context.close()


def test_checkin_multiple_records_and_management(browser, url):
    project = valid_project("p5-checkin", "打卡测试项目", "普通任务")
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    try:
        seed_local_projects(page, url, [project])
        page.locator(".nav-item", has_text="常驻打卡").click()
        page.wait_for_selector("text=DAILY CHECK-IN", timeout=5000)
        page.locator(".page-actions").get_by_role("button", name="新建常驻任务").click()
        page.wait_for_selector(".checkin-form", timeout=5000)
        page.locator(".checkin-form input").first.fill("每日阅读")
        multiple = page.locator('.checkin-form [name=allowMultiplePerDay]')
        assert not multiple.is_checked()
        multiple.check()
        page.locator(".checkin-form textarea").fill("这是一段很长的说明，用来验证卡片不会因为描述长度改变高度，说明只在详情中展示。")
        page.get_by_role("button", name="创建任务").click()
        page.wait_for_timeout(400)
        assert len(stored_meta(page)["checkinTasks"]) == 1

        card = page.locator(".checkin-card", has_text="每日阅读")
        assert card.locator(".checkin-count-number").inner_text() == "0"
        card.locator(".primary-btn").click()
        page.wait_for_timeout(200)
        assert card.locator(".checkin-count-number").inner_text() == "1"
        card.locator(".primary-btn").click()
        page.wait_for_timeout(400)
        assert card.locator(".checkin-count-number").inner_text() == "2"
        meta = stored_meta(page)
        records = [record for record in meta["checkinRecords"] if record["taskId"] == meta["checkinTasks"][0]["id"]]
        assert len(records) == 2
        assert len({record["id"] for record in records}) == 2
        assert all(record["date"] == today_text() for record in records)
        assert len({record["checkedAt"] for record in records}) == 2
        assert all(isinstance(record.get("timezoneOffsetMinutes"), int) for record in records)
        assert all(isinstance(record.get("timeZone"), str) for record in records)

        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        page.locator(".nav-item", has_text="常驻打卡").click()
        page.wait_for_selector(".checkin-card", timeout=5000)
        assert len(stored_meta(page)["checkinRecords"]) == 2
        assert page.locator(".checkin-card", has_text="每日阅读").locator(".checkin-count-number").inner_text() == "2"
        page.get_by_role("button", name="历史与统计").click()
        page.wait_for_selector(".checkin-history", timeout=5000)
        page.get_by_role("button", name="按周").click()
        assert len(stored_meta(page)["checkinRecords"]) == 2

        page.locator(".checkin-record .danger-icon").first.click()
        page.locator(".modal").get_by_role("button", name="删除记录").click()
        page.wait_for_timeout(300)
        assert len(stored_meta(page)["checkinRecords"]) == 1
        page.locator(".checkin-history").get_by_role("button", name="关闭").click()

        page.locator(".page-actions").get_by_role("button", name="新建常驻任务").click()
        page.wait_for_selector(".checkin-form", timeout=5000)
        page.locator(".checkin-form input").first.fill("未来任务")
        page.locator(".checkin-form input[type=date]").nth(0).fill(day_offset(1))
        page.locator(".checkin-form input[type=date]").nth(1).fill(day_offset(2))
        page.get_by_role("button", name="创建任务").click()
        page.wait_for_timeout(400)
        future = page.locator(".checkin-card", has_text="未来任务")
        assert future.locator(".primary-btn").is_disabled()
        assert "今日不在有效期" in future.inner_text()
        assert "这是一段很长的说明" not in page.locator(".checkin-card", has_text="每日阅读").inner_text()
        geometry = page.evaluate("""() => [...document.querySelectorAll('.checkin-card')].map(card => { const r = card.getBoundingClientRect(); const a = card.querySelector('.checkin-card-actions').getBoundingClientRect(); return { w: r.width, h: r.height, action: a.y - r.y } })""")
        assert len(geometry) == 2
        assert len({round(item["w"], 1) for item in geometry}) == 1
        assert len({round(item["h"], 1) for item in geometry}) == 1
        assert len({round(item["action"], 1) for item in geometry}) == 1

        page.locator(".page-actions").get_by_role("button", name="新建常驻任务").click()
        page.wait_for_selector(".checkin-form", timeout=5000)
        page.locator(".checkin-form input").first.fill("非法区间")
        page.locator(".checkin-form input[type=date]").nth(0).fill(day_offset(2))
        page.locator(".checkin-form input[type=date]").nth(1).fill(day_offset(1))
        page.get_by_role("button", name="创建任务").click()
        assert "结束日期不能早于开始日期" in page.locator(".form-error").inner_text()
        page.locator(".checkin-form").get_by_role("button", name="取消").click()

        card = page.locator(".checkin-card", has_text="每日阅读")
        card.locator(".checkin-menu-btn").click()
        card.get_by_role("button", name="记录详情", exact=True).click()
        page.wait_for_selector(".checkin-detail", timeout=5000)
        assert "这是一段很长的说明" in page.locator(".checkin-detail").inner_text()
        assert "全部打卡记录" in page.locator(".checkin-detail").inner_text()
        page.locator(".checkin-detail").get_by_role("button", name="编辑任务").click()
        page.wait_for_selector(".checkin-form", timeout=5000)
        page.locator(".checkin-form input").first.fill("每日阅读 30 分钟")
        page.get_by_role("button", name="保存修改").click()
        page.wait_for_timeout(300)
        assert any(task["title"] == "每日阅读 30 分钟" for task in stored_meta(page)["checkinTasks"])

        future.locator(".checkin-menu-btn").click()
        future.get_by_role("button", name="记录详情", exact=True).click()
        page.wait_for_selector(".checkin-detail", timeout=5000)
        page.locator(".checkin-detail").get_by_role("button", name="删除任务").click()
        page.locator(".modal").get_by_role("button", name="删除常驻任务").click()
        page.wait_for_timeout(300)
        assert len(stored_meta(page)["checkinTasks"]) == 1

        edited_card = page.locator(".checkin-card", has_text="每日阅读 30 分钟")
        edited_card.locator(".checkin-menu-btn").click()
        edited_card.get_by_role("button", name="记录详情", exact=True).click()
        page.wait_for_selector(".checkin-detail", timeout=5000)
        page.locator(".checkin-detail").get_by_role("button", name="删除任务").click()
        page.locator(".modal").get_by_role("button", name="删除常驻任务").click()
        page.wait_for_timeout(300)
        assert stored_meta(page)["checkinTasks"] == []
        assert stored_meta(page)["checkinRecords"] == []
        assert not errors, errors
        print("PASS check-in supports optional ranges, repeated daily records, edit and safe delete")
    finally:
        context.close()


def test_quadrant_board_and_task_consistency(browser, url):
    project = valid_project("p5-quadrant", "四象限项目", "任务 1")
    base = project["stages"][0]["tasks"][0]
    tasks = []
    settings = [
        ("任务 Q1", "high", "high", "high"),
        ("任务 Q2", "medium", "high", "low"),
        ("任务 Q3", "low", "low", "high"),
        ("任务 Q4", "low", "low", "low"),
        ("默认任务", "medium", None, None),
    ]
    for index, (title, priority, importance, urgency) in enumerate(settings):
        task = json.loads(json.dumps(base))
        task["id"] = f"p5-quadrant-t{index}"
        task["title"] = title
        task["priority"] = priority
        task["dueDate"] = "2026-12-20"
        if importance:
            task["importance"] = importance
        if urgency:
            task["urgency"] = urgency
        tasks.append(task)
    project["stages"][0]["tasks"] = tasks
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    try:
        seed_local_projects(page, url, [project])
        page.locator(".nav-item", has_text="日历").click()
        page.wait_for_selector(".calendar-panel", timeout=5000)
        page.locator(".calendar-tabs").get_by_role("button", name="四象限").click()
        page.wait_for_selector(".quadrant-panel", timeout=5000)
        q1 = page.locator(".quadrant-card.q1")
        q2 = page.locator(".quadrant-card.q2")
        q3 = page.locator(".quadrant-card.q3")
        q4 = page.locator(".quadrant-card.q4")
        assert "任务 Q1" in q1.inner_text()
        assert "任务 Q2" in q2.inner_text() and "默认任务" in q2.inner_text()
        assert "任务 Q3" in q3.inner_text()
        assert "任务 Q4" in q4.inner_text()
        assert "默认归类" in q2.inner_text()

        q4.get_by_role("button", name="任务 Q4", exact=False).click()
        page.wait_for_selector(".task-drawer", timeout=5000)
        page.locator('.task-drawer button[aria-label="编辑任务"]').click()
        page.wait_for_selector(".task-form", timeout=5000)
        page.locator(".task-form select[name=importance]").select_option("high")
        page.locator(".task-form select[name=urgency]").select_option("high")
        page.get_by_role("button", name="保存任务").click()
        page.wait_for_timeout(500)
        saved = stored_task(page, "p5-quadrant-t3")
        assert saved["importance"] == "high" and saved["urgency"] == "high"
        assert "任务 Q4" in page.locator(".quadrant-card.q1").inner_text()
        assert "任务 Q4" not in page.locator(".quadrant-card.q4").inner_text()

        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        page.locator(".nav-item", has_text="日历").click()
        page.wait_for_selector(".calendar-panel", timeout=5000)
        page.locator(".calendar-tabs").get_by_role("button", name="四象限").click()
        page.wait_for_selector(".quadrant-panel", timeout=5000)
        assert "任务 Q4" in page.locator(".quadrant-card.q1").inner_text()
        page.locator(".calendar-tabs").get_by_role("button", name="日历").click()
        page.wait_for_selector(".calendar-panel", timeout=5000)
        assert not errors, errors
        print("PASS quadrant tab groups tasks, opens details and edits shared task data")
    finally:
        context.close()


def test_template_visuals_and_focus_delete(browser, url):
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    try:
        seed_local_projects(page, url, [valid_project("p5-template", "模板视觉项目", "模板任务")])
        page.evaluate("""() => {
          const data = JSON.parse(localStorage.getItem('planflow-v1-projects'));
          data.push({ id: '__planflow_meta__', title: 'PlanFlow 计划数据', description: '', category: '系统', color: '#6d75df', priority: 'low', status: 'archived', startDate: '', endDate: '', stages: [], isSystem: true,
            planflowMeta: { schemaVersion: 1, reviews: [], timeEntries: [], focusSessions: [{ id: 'focus-seed', mode: 'focus', startedAt: '2026-12-03T08:00:00.000Z', endedAt: '2026-12-03T08:25:00.000Z', minutes: 25, completed: true }], activeTimer: null, activePomodoro: null, pomodoroSettings: { focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15 }, checkinTasks: [], checkinRecords: [] } });
          localStorage.setItem('planflow-v1-projects', JSON.stringify(data));
        }""")
        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        page.locator(".nav-item", has_text="项目模板").click()
        page.wait_for_selector("text=模板中心", timeout=5000)
        icons = page.evaluate("""() => [...document.querySelectorAll('.template-section')[0].querySelectorAll('.template-thumb svg')].map(icon => [...icon.classList].join(' '))""")
        assert len(icons) == 5 and len(set(icons)) == 5, icons
        geometry = page.evaluate("""() => [...document.querySelectorAll('.template-section')[0].querySelectorAll('.template-card')].map(card => { const r = card.getBoundingClientRect(); const a = card.querySelector('.template-actions').getBoundingClientRect(); return { w: r.width, h: r.height, action: a.y - r.y } })""")
        assert len({round(item["w"], 1) for item in geometry}) == 1
        assert len({round(item["h"], 1) for item in geometry}) == 1
        assert len({round(item["action"], 1) for item in geometry}) == 1
        card = page.locator(".template-section").first.locator(".template-card").first
        card.hover()
        page.wait_for_timeout(200)
        border = page.evaluate("(el) => getComputedStyle(el).borderTopColor", card.element_handle())
        assert border != "rgb(36, 38, 58)", border

        open_project(page)
        page.get_by_role("button", name="编辑项目").click()
        page.wait_for_selector(".color-swatches", timeout=5000)
        swatch = page.locator(".color-swatches button").nth(2)
        swatch.click()
        active_border = page.evaluate("(el) => getComputedStyle(el).borderColor", swatch.element_handle())
        assert active_border != "rgb(48, 52, 73)", active_border
        page.locator(".modal [data-modal-close]").click()

        page.locator(".focus-btn").click()
        page.wait_for_selector(".focus-center", timeout=5000)
        page.get_by_role("button", name="历史", exact=True).click()
        assert page.locator(".focus-history").last.inner_text().count("专注") >= 1
        page.locator(".focus-history").last.locator(".danger-icon").click()
        page.locator(".modal").get_by_role("button", name="删除记录").click()
        page.wait_for_timeout(400)
        assert stored_meta(page)["focusSessions"] == []
        assert not errors, errors
        print("PASS template thumbnails/geometry/theme outline and focus record deletion")
    finally:
        context.close()


def test_mobile_navigation_all_pages(browser, url):
    errors = []
    context, page = mobile_page(browser, errors)
    try:
        page.goto(url, wait_until="domcontentloaded")
        wait_app(page)
        assert page.locator(".mobile-bottom-nav button").count() == 5
        for index in range(5):
            box = page.locator(".mobile-bottom-nav button").nth(index).bounding_box()
            assert box and box["height"] >= 44, box
        assert no_overflow(page)
        padding = page.evaluate("parseFloat(getComputedStyle(document.querySelector('.content-wrap')).paddingBottom)")
        assert padding >= 80, padding

        page.locator('.mobile-bottom-nav button[data-page="projects"]').click()
        page.wait_for_selector(".project-list-toolbar", timeout=5000)
        assert no_overflow(page)
        page.locator(".project-list-grid .project-card").first.click()
        page.wait_for_selector(".project-page-title", timeout=5000)
        page.wait_for_selector(".stage-toggle", timeout=5000)
        expand_first_stage(page)
        page.locator(".stage-task-main").first.click()
        page.wait_for_selector(".task-drawer", timeout=5000)
        page.locator('.task-drawer button[aria-label="编辑任务"]').click()
        page.wait_for_selector(".task-form", timeout=5000)
        modal_box = page.locator(".modal").bounding_box()
        assert modal_box and modal_box["height"] <= 844
        page.locator(".task-form .modal-actions button", has_text="保存任务").scroll_into_view_if_needed()
        page.locator(".modal [data-modal-close]").click()
        page.get_by_role("button", name="时间轴").click()
        page.wait_for_selector(".gantt-panel", timeout=5000)
        page.locator("button.gantt-bar.task").first.tap()
        page.wait_for_selector(".task-drawer", timeout=5000)
        page.locator('.task-drawer button[aria-label="关闭任务详情"]').click()

        page.locator('.mobile-bottom-nav button[data-page="calendar"]').click()
        page.wait_for_selector(".calendar-panel", timeout=5000)
        assert no_overflow(page)
        page.locator(".calendar-tabs").get_by_role("button", name="四象限").click()
        page.wait_for_selector(".quadrant-panel", timeout=5000)
        assert no_overflow(page)

        page.locator('.mobile-bottom-nav button[data-page="checkin"]').click()
        page.wait_for_selector("text=DAILY CHECK-IN", timeout=5000)
        page.wait_for_timeout(200)
        assert page.evaluate("window.scrollY") == 0
        assert no_overflow(page)
        page.locator(".page-actions").get_by_role("button", name="新建常驻任务").click()
        page.wait_for_selector(".checkin-form", timeout=5000)
        page.locator(".checkin-form input").first.fill("手机端打卡")
        page.get_by_role("button", name="创建任务").click()
        page.wait_for_timeout(300)
        mobile_card = page.locator(".checkin-card", has_text="手机端打卡")
        assert mobile_card.locator(".checkin-count-number").inner_text() == "0"
        mobile_card.get_by_role("button", name="打卡", exact=True).click()
        page.wait_for_timeout(300)
        assert mobile_card.locator(".checkin-count-number").inner_text() == "1"
        count_size = page.evaluate("(el) => parseFloat(getComputedStyle(el).fontSize)", mobile_card.locator(".checkin-count-number").element_handle())
        checked_button = mobile_card.get_by_role("button", name="取消打卡")
        assert checked_button.is_enabled()
        checked_button.click()
        assert mobile_card.locator(".checkin-count-number").inner_text() == "0"
        mobile_card.get_by_role("button", name="打卡", exact=True).click()
        button_box = checked_button.bounding_box()
        assert count_size >= 40, count_size
        assert button_box and button_box["height"] >= 44, button_box
        assert no_overflow(page)
        mobile_card.locator(".checkin-menu-btn").click()
        mobile_card.get_by_role("button", name="记录详情", exact=True).click()
        page.wait_for_selector(".checkin-detail", timeout=5000)
        detail_box = page.locator(".modal").bounding_box()
        assert detail_box and detail_box["height"] <= 844
        page.locator(".checkin-detail").get_by_role("button", name="关闭").click()

        page.locator('.mobile-bottom-nav button[data-page="more"]').click()
        page.wait_for_selector(".mobile-more-list", timeout=5000)
        assert no_overflow(page)
        for target in ("today", "schedule", "templates", "stats", "reviews", "settings"):
            page.locator(f'.mobile-more-list button[data-page="{target}"]').click()
            page.wait_for_timeout(250)
            assert no_overflow(page), target
            assert page.locator(".mobile-bottom-nav").count() == 0, target
            assert page.locator(".mobile-back-btn").is_visible(), target
            page.locator(".mobile-back-btn").click()
            page.wait_for_selector(".mobile-more-list", timeout=5000)
            assert page.locator('.mobile-bottom-nav button[data-page="more"]').is_visible()

        page.locator('.mobile-more-list button[data-page="templates"]').click()
        page.wait_for_selector("text=模板中心", timeout=5000)
        assert no_overflow(page)
        widths = page.evaluate("""() => [...document.querySelectorAll('.template-card')].slice(0,3).map(card => card.getBoundingClientRect().width)""")
        assert max(widths) - min(widths) <= 1, widths
        assert not errors, errors
        print("PASS real 390px mobile context: navigation, pages, overflow, modal and safe spacing")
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
                test_task_time_validation(browser, url)
                test_nested_delete_entries(browser, url)
                test_daily_plan_filter_group_and_resize(browser, url)
                test_stage_and_template_delete_entries(browser, url)
                test_checkin_multiple_records_and_management(browser, url)
                test_quadrant_board_and_task_consistency(browser, url)
                test_template_visuals_and_focus_delete(browser, url)
                test_mobile_navigation_all_pages(browser, url)
            finally:
                browser.close()
        print("ALL PHASE 5 UX TESTS PASSED")
    finally:
        if proc:
            stop_process(proc)


if __name__ == "__main__":
    main()
