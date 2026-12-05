"""Phase 4 UX acceptance tests: project/template flows, Gantt, daily plan, timer, pomodoro, reviews."""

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


def custom_project(pid="p4"):
    project = valid_project(pid, "Phase4 项目", "Phase4 任务")
    project["startDate"] = "2026-11-01"
    project["endDate"] = "2027-01-31"
    project["stages"][0]["startDate"] = "2026-11-01"
    project["stages"][0]["endDate"] = "2026-12-31"
    project["stages"][0]["title"] = "第一阶段"
    project["stages"][0]["tasks"][0]["startDate"] = "2026-12-01"
    project["stages"][0]["tasks"][0]["dueDate"] = "2026-12-05"
    project["stages"][0]["tasks"][0]["title"] = "Gantt 任务 A"
    second_stage = json.loads(json.dumps(project["stages"][0]))
    second_stage["id"] = pid + "-s2"
    second_stage["title"] = "第二阶段"
    second_stage["startDate"] = "2027-01-01"
    second_stage["endDate"] = "2027-01-31"
    second_stage["tasks"][0]["id"] = pid + "-t2"
    second_stage["tasks"][0]["title"] = "Gantt 任务 B"
    second_stage["tasks"][0]["startDate"] = "2027-01-10"
    second_stage["tasks"][0]["dueDate"] = "2027-01-15"
    project["stages"].append(second_stage)
    return project


def wait_planned(page, task_id, prefix):
    deadline = time.time() + 5
    while time.time() < deadline:
        task = stored_task(page, task_id)
        if task and isinstance(task.get("plannedStart"), str) and task["plannedStart"].startswith(prefix):
            return
        time.sleep(0.1)
    raise AssertionError(f"task {task_id} was not planned with {prefix}: {stored_task(page, task_id)}")


def stored_task(page, task_id):
    data = page.evaluate("JSON.parse(localStorage.getItem('planflow-v1-projects'))")
    for project in data:
        for stage in project.get("stages", []):
            for task in stage.get("tasks", []):
                if task["id"] == task_id:
                    return task
    return None


def stored_meta(page):
    data = page.evaluate("JSON.parse(localStorage.getItem('planflow-v1-projects'))")
    for project in data:
        if project.get("id") == "__planflow_meta__":
            return project.get("planflowMeta")
    return None



def test_smart_inputs_and_template_creation(browser, url):
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    try:
        page.goto(url, wait_until="domcontentloaded")
        wait_app(page)
        page.locator(".topbar-create").click()
        page.wait_for_selector("text=创建新项目", timeout=5000)
        select = page.locator(".modal select[name=templateId]")
        assert select.count() == 1
        assert any("考研备考模板" in option for option in select.locator("option").all_inner_texts())
        select.select_option(label="考研备考模板")
        assert page.locator(".modal input[name=title]").input_value() == "考研备考"
        page.locator(".modal input[name=title]").fill("模板创建项目")
        page.get_by_role("button", name="创建项目").click()
        page.wait_for_selector(".project-title-row h1:has-text('模板创建项目')", timeout=5000)
        assert page.locator(".stage-card").count() == 4

        page.locator(".stage-card").first.locator(".stage-toggle").click()
        page.locator(".stage-card").first.locator(".add-task-row").click()
        page.wait_for_selector("text=添加任务", timeout=5000)
        page.locator(".modal input[name=title]").fill("智能输入任务")
        page.locator(".tag-editor input[aria-label='搜索或新建标签']").fill("智能标签")
        page.locator(".tag-editor input[aria-label='搜索或新建标签']").press("Enter")
        for value in ("第一步", "第二步", "第三步"):
            page.get_by_role("button", name="添加步骤", exact=True).click()
            page.locator(".list-editor-row input").last.fill(value)
        page.locator(".list-editor-row").nth(1).get_by_role("button", name="上移步骤").click()
        page.locator(".list-editor-row").last.get_by_role("button", name="删除步骤").click()
        page.locator(".list-editor-row").last.get_by_role("button", name="确认删除").click()
        assert page.locator(".modal input[name=steps]").input_value().splitlines() == ["第二步", "第一步"]
        page.get_by_role("button", name="添加资料", exact=True).click()
        page.locator(".resource-editor-row input").nth(0).fill("资料一")
        page.locator(".resource-editor-row input").nth(1).fill("https://example.com/one")
        page.get_by_role("button", name="添加资料", exact=True).click()
        page.locator(".resource-editor-row").nth(1).locator("input").nth(0).fill("资料二")
        page.locator(".resource-editor-row").nth(1).locator("input").nth(1).fill("https://example.com/two")
        page.locator(".resource-editor-row").nth(1).get_by_role("button", name="删除参考资料").click()
        page.locator(".resource-editor-row").nth(1).get_by_role("button", name="确认删除").click()
        page.get_by_role("button", name="保存任务").click()
        page.wait_for_selector(".stage-task:has-text('智能输入任务')", timeout=5000)
        assert page.locator(".stage-task", has_text="智能输入任务").locator(".task-tag").count() == 1

        page.locator(".stage-task", has_text="智能输入任务").locator("button[aria-label^='编辑']").click()
        page.wait_for_selector("text=编辑任务", timeout=5000)
        assert page.locator(".list-editor-row input").evaluate_all("els => els.map(el => el.value)") == ["第二步", "第一步"]
        assert page.locator(".resource-editor-row").count() == 1
        page.get_by_role("button", name="保存任务").click()

        page.get_by_role("button", name="编辑项目").click()
        assert page.locator("#planflow-category-options option").count() >= 1
        page.locator(".modal input[name=category]").fill("新分类")
        page.get_by_role("button", name="保存修改").click()
        page.wait_for_timeout(300)
        stored = page.evaluate("JSON.parse(localStorage.getItem('planflow-v1-projects'))")
        project = next(item for item in stored if item["title"] == "模板创建项目")
        assert project["category"] == "新分类"
        task = next(task for stage in project["stages"] for task in stage["tasks"] if task["title"] == "智能输入任务")
        assert task["steps"] == ["第二步", "第一步"]
        assert task["resources"][0]["url"] == "https://example.com/one"
        assert task["tags"] == ["智能标签"]
        assert not errors, errors
        print("PASS template-based project creation and smart category/tag/step/resource inputs")
    finally:
        context.close()


def test_task_form_mobile_scroll(browser, url):
    project = custom_project("form-scroll")
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    try:
        page.set_viewport_size({"width": 390, "height": 620})
        seed_local_projects(page, url, [project])
        page.locator('.mobile-bottom-nav button[data-page="projects"]').click()
        page.wait_for_selector(".project-list-grid .project-card", timeout=5000)
        page.locator(".project-list-grid .project-card").first.click()
        expand_first_stage(page)
        page.locator(".stage-task-main").first.click()
        page.wait_for_selector(".task-drawer", timeout=5000)
        page.locator(".task-drawer .drawer-tools button[aria-label='编辑任务']").click()
        page.wait_for_selector(".task-form", timeout=5000)
        metrics = page.evaluate("""() => { const el = document.querySelector('.task-form'); return { scroll: el.scrollHeight, client: el.clientHeight, overflow: getComputedStyle(el).overflowY }; }""")
        assert metrics["overflow"] == "auto", metrics
        assert metrics["scroll"] > metrics["client"], metrics
        page.evaluate("document.querySelector('.task-form').scrollTop = document.querySelector('.task-form').scrollHeight")
        assert page.get_by_role("button", name="保存任务").is_visible()
        assert page.evaluate("document.documentElement.scrollWidth - window.innerWidth") <= 2
        assert not errors, errors
        print("PASS task edit modal has a scrollable, mobile-safe form with reachable actions")
    finally:
        context.close()

def test_project_actions(browser, url):
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    try:
        page.goto(url, wait_until="domcontentloaded")
        wait_app(page)
        before = page.locator(".project-card").count()
        card = page.locator(".project-card").first
        card.locator(".project-card-actions .menu-wrap > button").click()
        menu = page.locator(".project-card .mini-menu")
        menu.wait_for(timeout=3000)
        assert "编辑项目" in menu.inner_text() and "复制项目" in menu.inner_text() and "删除项目" in menu.inner_text()
        menu.get_by_role("button", name="复制项目").click()
        page.wait_for_timeout(500)
        assert page.locator(".project-card").count() == before + 1

        page.locator(".project-card").first.click()
        page.wait_for_selector(".project-title-row h1", timeout=5000)
        assert page.locator(".project-switch-label select option").count() >= 2
        options = page.locator(".project-switch-label select option").all()
        other_value = next(option.get_attribute("value") for option in options if option.get_attribute("value") != page.locator(".project-switch-label select").input_value())
        page.locator(".project-switch-label select").select_option(other_value)
        page.wait_for_timeout(300)
        assert page.locator(".project-title-row h1").inner_text()

        count_before_delete = page.locator(".project-switch-label select option").count()
        page.locator(".title-actions .menu-wrap > button").click()
        page.locator(".title-actions .mini-menu").get_by_role("button", name="删除项目").click()
        dialog = page.get_by_role("dialog")
        dialog.wait_for(timeout=5000)
        assert "此操作不可撤销" in dialog.inner_text()
        dialog.get_by_role("button", name="取消", exact=True).click()
        page.wait_for_timeout(200)
        assert page.locator(".project-switch-label select option").count() == count_before_delete
        page.locator(".title-actions .menu-wrap > button").click()
        page.locator(".title-actions .mini-menu").get_by_role("button", name="删除项目").click()
        page.get_by_role("dialog").get_by_role("button", name="删除项目", exact=True).click()
        page.wait_for_selector(".welcome-row", timeout=5000)

        page.locator(".topbar-create").click()
        page.wait_for_selector("text=创建新项目", timeout=5000)
        page.locator("input[name=title]").fill("顶部新建项目")
        page.get_by_role("button", name="创建项目").click()
        page.wait_for_selector(".project-title-row h1:has-text('顶部新建项目')", timeout=5000)
        assert not errors, errors
        print("PASS project actions, switcher, topbar create and safe delete")
    finally:
        context.close()


def test_calendar_project_colors_and_sidebar(browser, url):
    today = datetime.date.today().isoformat()
    red = valid_project("color-red", "红色项目", "红色任务")
    red["color"] = "#e5484d"
    red["stages"][0]["tasks"][0]["dueDate"] = today
    red["stages"][0]["tasks"][0]["title"] = "红色任务"
    green = valid_project("color-green", "绿色项目", "绿色任务")
    green["color"] = "#2f9e44"
    green["stages"][0]["tasks"][0]["dueDate"] = today
    green["stages"][0]["tasks"][0]["title"] = "绿色任务"
    invalid = valid_project("color-invalid", "默认色项目", "默认色任务")
    invalid["color"] = "not-a-color"
    invalid["stages"][0]["tasks"][0]["dueDate"] = (datetime.date.today() + datetime.timedelta(days=1)).isoformat()
    invalid["stages"][0]["tasks"][0]["title"] = "默认色任务"
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    try:
        seed_local_projects(page, url, [red, green, invalid])
        page.locator(".sidebar .nav-item", has_text="日历").click()
        page.wait_for_selector(".calendar-panel", timeout=5000)
        page.locator(".segmented button", has_text="月").click()
        page.wait_for_timeout(300)
        red_event = page.locator(".calendar-event", has_text="红色任务").first
        green_event = page.locator(".calendar-event", has_text="绿色任务").first
        fallback_event = page.locator(".calendar-event", has_text="默认色任务").first
        red_style = red_event.get_attribute("style") or ""
        green_style = green_event.get_attribute("style") or ""
        fallback_style = fallback_event.get_attribute("style") or ""
        assert "rgb(229, 72, 77)" in red_style, red_style
        assert "rgb(47, 158, 68)" in green_style, green_style
        assert "rgb(109, 117, 223)" in fallback_style, fallback_style
        assert red_style != green_style

        assert page.locator(".sidebar .nav-item", has_text="今日任务").count() == 0
        toggle = page.locator(".sidebar-toggle")
        assert toggle.count() == 1
        toggle.click()
        assert page.locator(".sidebar.collapsed").count() == 1
        collapsed_calendar = page.locator('.sidebar .nav-item[title="日历"]')
        assert collapsed_calendar.count() == 1
        assert collapsed_calendar.inner_text().strip() == ""
        toggle.click()
        assert page.locator(".sidebar.collapsed").count() == 0
        assert "日历" in page.locator(".sidebar .nav-item", has_text="日历").inner_text()
        assert not errors, errors
        print("PASS calendar events use project colors with default fallback; sidebar collapses cleanly")
    finally:
        context.close()


def test_template_center(browser, url):
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    try:
        page.goto(url, wait_until="domcontentloaded")
        wait_app(page)
        open_project(page)
        page.get_by_role("button", name="存为模板").first.click()
        page.locator(".nav-item", has_text="项目模板").click()
        page.wait_for_selector("text=模板中心", timeout=5000)
        geometry = page.evaluate("""() => [...document.querySelectorAll('.template-section')[0].querySelectorAll('.template-card')].map(card => { const r = card.getBoundingClientRect(); const a = card.querySelector('.template-actions').getBoundingClientRect(); return { w: r.width, h: r.height, actionOffset: a.y - r.y } })""")
        assert len(geometry) == 5, geometry
        assert len({round(item["w"], 1) for item in geometry}) == 1, geometry
        assert len({round(item["h"], 1) for item in geometry}) == 1, geometry
        assert len({round(item["actionOffset"], 1) for item in geometry}) == 1, geometry
        user_section = page.locator(".template-section").nth(1)
        user_card = user_section.locator(".template-card").first
        assert user_card.count() == 1
        user_card.locator(".template-menu-btn").click()
        user_card.get_by_role("button", name="预览", exact=True).click()
        dialog = page.get_by_role("dialog")
        dialog.wait_for(timeout=5000)
        assert "个任务" in dialog.inner_text()
        dialog.get_by_role("button", name="编辑模板", exact=True).click()
        page.wait_for_selector("text=TEMPLATE EDITOR", timeout=5000)
        page.get_by_role("button", name="编辑信息").click()
        page.locator(".modal input[name=title]").fill("我的自定义模板")
        page.get_by_role("button", name="保存修改").click()
        page.locator(".stage-heading").get_by_role("button", name="添加阶段").click()
        page.wait_for_selector("text=添加阶段", timeout=5000)
        page.locator(".modal input[name=title]").fill("模板新阶段")
        page.locator(".modal").get_by_role("button", name="添加阶段").click()
        page.wait_for_selector(".stage-card:has-text('模板新阶段')", timeout=5000)
        page.get_by_role("button", name="返回模板中心").click()
        page.wait_for_selector("text=我的自定义模板", timeout=5000)
        work_count = page.evaluate("JSON.parse(localStorage.getItem('planflow-v1-projects')).filter(p=>!p.isTemplate&&!p.isSystem).length")
        page.locator(".template-section").nth(1).locator(".template-card").first.get_by_role("button", name="使用模板").click()
        page.wait_for_selector(".project-title-row h1:has-text('我的自定义')", timeout=5000)
        new_count = page.evaluate("JSON.parse(localStorage.getItem('planflow-v1-projects')).filter(p=>!p.isTemplate&&!p.isSystem).length")
        assert new_count == work_count + 1

        page.locator(".nav-item", has_text="项目模板").click()
        edit_card = page.locator(".template-section").nth(1).locator(".template-card").first
        edit_card.locator(".template-menu-btn").click()
        edit_card.get_by_role("button", name="编辑", exact=True).click()
        page.get_by_role("button", name="编辑信息").click()
        page.locator(".modal input[name=title]").fill("模板改名后")
        page.get_by_role("button", name="保存修改").click()
        page.get_by_role("button", name="返回模板中心").click()
        open_project(page)
        titles = page.locator(".switch-chip").all_inner_texts()
        assert any("我的自定义" in title for title in titles), titles
        assert all("模板改名后" not in title for title in titles), titles

        page.locator(".nav-item", has_text="项目模板").click()
        before_builtin_copy = page.evaluate("JSON.parse(localStorage.getItem('planflow-v1-projects')).filter(p=>p.isTemplate&&!p.isSystem).length")
        built_in = page.locator(".template-section").first.locator(".template-card").first
        built_in.locator(".template-menu-btn").click()
        built_in.get_by_role("button", name="预览", exact=True).click()
        page.get_by_role("dialog").get_by_role("button", name="编辑副本").click()
        page.wait_for_selector("text=TEMPLATE EDITOR", timeout=5000)
        assert "TEMPLATE EDITOR" in page.locator(".page-heading").inner_text()
        page.get_by_role("button", name="保存到我的模板").click()
        page.wait_for_selector("text=模板中心", timeout=5000)
        unchanged_count = page.evaluate("JSON.parse(localStorage.getItem('planflow-v1-projects')).filter(p=>p.isTemplate&&!p.isSystem).length")
        assert unchanged_count == before_builtin_copy, "unmodified built-in copy must not create a template"
        built_in.locator(".template-menu-btn").click()
        built_in.get_by_role("button", name="预览", exact=True).click()
        page.get_by_role("dialog").get_by_role("button", name="编辑副本").click()
        page.wait_for_selector("text=TEMPLATE EDITOR", timeout=5000)
        page.get_by_role("button", name="编辑信息").click()
        page.locator(".modal input[name=title]").fill("内置模板副本")
        page.get_by_role("button", name="保存修改").click()
        page.get_by_role("button", name="保存到我的模板").click()
        page.wait_for_selector("text=模板中心", timeout=5000)
        changed_count = page.evaluate("JSON.parse(localStorage.getItem('planflow-v1-projects')).filter(p=>p.isTemplate&&!p.isSystem).length")
        assert changed_count == before_builtin_copy + 1
        page.wait_for_selector("text=内置模板副本", timeout=5000)
        page.set_viewport_size({"width": 390, "height": 844})
        page.wait_for_timeout(200)
        assert page.evaluate("document.documentElement.scrollWidth - window.innerWidth") <= 2
        page.set_viewport_size({"width": 1440, "height": 1000})
        assert not errors, errors
        print("PASS template preview, edit copy, structure editing and safe instantiation")
    finally:
        context.close()


def test_gantt_accuracy(browser, url):
    project = custom_project("gantt")
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    try:
        seed_local_projects(page, url, [project])
        open_project(page)
        page.get_by_role("button", name="时间轴").click()
        page.wait_for_selector(".gantt-panel", timeout=5000)
        months = page.locator(".gantt-month").all_inner_texts()
        assert any(month == "11月" for month in months)
        assert any(month == "12月" for month in months)
        assert any("2027年1月" in month for month in months)
        task_bar = page.locator("button.gantt-bar.task").first
        left = page.evaluate("(el)=>parseFloat(el.style.left)", task_bar.element_handle())
        width = page.evaluate("(el)=>parseFloat(el.style.width)", task_bar.element_handle())
        # Task A starts 30 days after the range start and spans 5 days; the ratio
        # must stay stable regardless of the adaptive pixels-per-day.
        assert abs(left / width - 6) < 0.05, (left, width)
        track_width = page.evaluate("() => parseFloat(document.querySelector('.gantt-track').style.width)")
        assert track_width > 0
        task_bar.hover()
        page.wait_for_timeout(300)
        assert page.locator(".gantt-tooltip").count() == 0, "hovering a task must not open a floating panel"
        task_bar.click()
        page.wait_for_selector(".task-drawer", timeout=5000)
        drawer_text = page.locator(".task-drawer").inner_text()
        assert "Gantt 任务 A" in drawer_text and "12月1日" in drawer_text and "12月5日" in drawer_text and "第一阶段" in drawer_text
        page.locator('.task-drawer button[aria-label="关闭任务详情"]').click()
        page.get_by_role("button", name="放大时间轴").click()
        page.wait_for_timeout(200)
        left_zoomed = page.evaluate("(el)=>parseFloat(el.style.left)", task_bar.element_handle())
        width_zoomed = page.evaluate("(el)=>parseFloat(el.style.width)", task_bar.element_handle())
        track_zoomed = page.evaluate("() => parseFloat(document.querySelector('.gantt-track').style.width)")
        assert abs(left_zoomed / width_zoomed - 6) < 0.05
        assert track_zoomed > track_width * 1.4, (track_width, track_zoomed)
        page.set_viewport_size({"width": 390, "height": 844})
        page.wait_for_timeout(200)
        assert page.evaluate("document.documentElement.scrollWidth - window.innerWidth") <= 2
        page.set_viewport_size({"width": 1440, "height": 1000})
        assert not errors, errors
        print("PASS Gantt date scale, cross-month labels, click-to-open and zoom")
    finally:
        context.close()


def test_daily_schedule_drag_and_conflict(browser, url):
    project = custom_project("schedule")
    project["stages"][0]["tasks"].append({**json.loads(json.dumps(project["stages"][0]["tasks"][0])), "id": "schedule-t2", "title": "第二安排任务"})
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    try:
        page.set_viewport_size({"width": 1440, "height": 1200})
        seed_local_projects(page, url, [project])
        page.locator(".nav-item", has_text="每日计划").click()
        page.wait_for_selector(".schedule-panel", timeout=5000)
        plan_date = page.locator(".schedule-date-controls input").input_value()
        task = page.locator(".unscheduled-task", has_text="Gantt 任务 A").first
        task.drag_to(page.locator(".schedule-hour").nth(9))
        wait_planned(page, project["stages"][0]["tasks"][0]["id"], f"{plan_date}T09:")
        saved = stored_task(page, project["stages"][0]["tasks"][0]["id"])
        assert saved and saved.get("plannedStart", "").startswith(f"{plan_date}T09:"), saved
        assert page.locator(".schedule-block", has_text="Gantt 任务 A").count() == 1

        start = saved["plannedStart"]
        block = page.locator(".schedule-block", has_text="Gantt 任务 A")
        block.drag_to(page.locator(".schedule-hour").nth(11))
        wait_planned(page, project["stages"][0]["tasks"][0]["id"], f"{plan_date}T11:")
        moved = stored_task(page, project["stages"][0]["tasks"][0]["id"])
        assert moved["plannedStart"] != start and moved["plannedStart"].startswith(f"{plan_date}T11:"), moved
        page.locator(".schedule-block", has_text="Gantt 任务 A").locator(".schedule-resize:not(.schedule-resize-start)").drag_to(page.locator(".schedule-hour").nth(12))
        page.wait_for_timeout(800)
        resized = stored_task(page, project["stages"][0]["tasks"][0]["id"])
        assert resized["plannedEnd"].startswith(f"{plan_date}T12:"), resized

        second = page.locator(".unscheduled-task", has_text="第二安排任务")
        second.locator(".schedule-task-menu-btn").click()
        second.get_by_role("button", name="精确安排").click()
        page.wait_for_selector(".modal", timeout=5000)
        page.locator(".modal input[type=date]").fill(moved["plannedStart"][:10])
        page.locator(".modal input[type=time]").fill(moved["plannedStart"][11:16])
        page.get_by_role("button", name="保存安排").click()
        page.wait_for_selector(".conflict-warning", timeout=3000)
        assert "冲突" in page.locator(".conflict-warning").first.inner_text()
        assert not stored_task(page, "schedule-t2").get("plannedStart")
        assert not errors, errors
        print("PASS daily plan drag, move, modal scheduling and conflict rejection")
    finally:
        context.close()


def test_schedule_mobile_cross_day(browser, url):
    project = custom_project("mobile-schedule")
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    try:
        page.set_viewport_size({"width": 390, "height": 844})
        seed_local_projects(page, url, [project])
        page.locator('.mobile-bottom-nav button[data-page="more"]').click()
        page.wait_for_selector(".mobile-more-list", timeout=5000)
        page.locator('.mobile-more-list button[data-page="schedule"]').click()
        page.wait_for_selector(".unscheduled-panel", timeout=5000)
        first = page.locator(".unscheduled-task").first
        first.locator(".schedule-task-menu-btn").click()
        first.get_by_role("button", name="精确安排").click()
        page.wait_for_selector(".modal", timeout=5000)
        page.locator(".modal input[type=date]").fill("2026-12-02")
        page.locator(".modal input[type=time]").fill("09:00")
        page.locator(".modal input[type=number]").fill("1200")
        page.get_by_role("button", name="保存安排").click()
        page.wait_for_timeout(500)
        saved = stored_task(page, project["stages"][0]["tasks"][0]["id"])
        assert saved["plannedStart"].startswith("2026-12-02T09:00")
        assert saved["plannedEnd"].startswith("2026-12-03"), saved
        page.locator('input[aria-label="计划日期"]').fill("2026-12-02")
        page.wait_for_timeout(300)
        assert page.locator(".schedule-block", has_text="跨天").count() >= 1
        assert not errors, errors
        print("PASS mobile schedule form and cross-day duration")
    finally:
        context.close()


def test_timer_persistence(browser, url):
    project = custom_project("timer")
    task_id = project["stages"][0]["tasks"][0]["id"]
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    try:
        seed_local_projects(page, url, [project])
        open_project(page)
        expand_first_stage(page)
        page.locator(".stage-task-main").first.click()
        page.wait_for_selector(".task-drawer", timeout=5000)
        page.get_by_role("button", name="开始计时").click()
        page.wait_for_selector(".focus-center", timeout=5000)
        page.locator(".focus-center").get_by_role("button", name="暂停", exact=True).click()
        page.wait_for_timeout(300)
        assert stored_meta(page)["activeTimer"]["runningSince"] is None
        page.locator(".focus-center").get_by_role("button", name="继续", exact=True).click()
        page.wait_for_timeout(300)
        assert stored_meta(page)["activeTimer"]["runningSince"] is not None
        page.locator(".modal [data-modal-close]").click()
        page.wait_for_timeout(1500)
        meta = stored_meta(page)
        assert meta and meta["activeTimer"] and meta["activeTimer"]["taskId"] == task_id, meta

        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector(".focus-btn.active", timeout=5000)
        page.locator(".focus-btn").click()
        page.wait_for_selector(".focus-center", timeout=5000)
        assert page.locator(".active-timer-card").count() == 1
        page.get_by_role("button", name="结束并保存").click()
        page.wait_for_timeout(600)
        meta = stored_meta(page)
        assert meta["activeTimer"] is None
        assert len(meta["timeEntries"]) == 1
        task = stored_task(page, task_id)
        assert task["actualHours"] > 0, task
        page.get_by_role("button", name="历史", exact=True).click()
        assert "计时历史" in page.locator(".focus-history").first.inner_text()
        assert "Gantt 任务 A" in page.locator(".focus-history").first.inner_text()
        page.locator(".focus-history").first.locator(".danger-icon").click()
        page.get_by_role("dialog").get_by_role("button", name="取消", exact=True).click()
        assert len(stored_meta(page)["timeEntries"]) == 1
        page.locator(".focus-history").first.locator(".danger-icon").click()
        page.get_by_role("dialog").get_by_role("button", name="删除记录", exact=True).click()
        page.wait_for_timeout(500)
        assert stored_meta(page)["timeEntries"] == []
        assert stored_task(page, task_id)["actualHours"] == 0
        assert not errors, errors
        print("PASS timer persists across reload, computes elapsed and accumulates actual hours")
    finally:
        context.close()



def test_single_timer_enforced(browser, url):
    project = custom_project("single-timer")
    task_id = project["stages"][0]["tasks"][0]["id"]
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    try:
        seed_local_projects(page, url, [project])
        open_project(page)
        expand_first_stage(page)
        page.locator(".stage-task-main").first.click()
        page.wait_for_selector(".task-drawer", timeout=5000)
        page.get_by_role("button", name="开始计时").click()
        page.wait_for_selector(".focus-center", timeout=5000)
        page.locator(".modal [data-modal-close]").click()
        page.locator(".task-drawer .drawer-tools button[aria-label='关闭任务详情']").click()
        page.locator(".stage-card").nth(1).locator(".stage-toggle").click()
        page.locator(".stage-task-main").nth(1).click()
        page.wait_for_selector(".task-drawer", timeout=5000)
        page.get_by_role("button", name="开始计时").click()
        page.wait_for_selector(".toast:has-text('已有计时器')", timeout=3000)
        assert stored_meta(page)["activeTimer"]["taskId"] == task_id
        assert stored_meta(page)["activeTimer"]["taskId"] != "single-timer-t2"
        assert not errors, errors
        print("PASS a second task timer is rejected while another timer is active")
    finally:
        context.close()

def test_deleting_task_clears_active_timer(browser, url):
    project = custom_project("delete-timer")
    task_id = project["stages"][0]["tasks"][0]["id"]
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    try:
        seed_local_projects(page, url, [project])
        open_project(page)
        expand_first_stage(page)
        page.locator(".stage-task-main").first.click()
        page.wait_for_selector(".task-drawer", timeout=5000)
        page.get_by_role("button", name="开始计时").click()
        page.wait_for_timeout(300)
        assert stored_meta(page)["activeTimer"]["taskId"] == task_id
        page.keyboard.press("Escape")
        page.wait_for_selector(".modal", state="detached", timeout=5000)
        page.locator('.task-drawer button[aria-label="删除任务"]').click()
        page.wait_for_selector(".modal", timeout=5000)
        page.locator(".modal").get_by_role("button", name="删除任务").click()
        page.wait_for_timeout(400)
        data = page.evaluate("JSON.parse(localStorage.getItem('planflow-v1-projects'))")
        task_ids = [task["id"] for item in data for stage in item.get("stages", []) for task in stage.get("tasks", [])]
        assert task_id not in task_ids
        assert stored_meta(page)["activeTimer"] is None
        assert not errors, errors
        print("PASS deleting a running task clears its active timer reference")
    finally:
        context.close()


def test_pomodoro_persistence_and_finish(browser, url):
    project = custom_project("pomodoro")
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    try:
        seed_local_projects(page, url, [project])
        page.locator(".focus-btn").click()
        page.wait_for_selector(".focus-center", timeout=5000)
        page.get_by_role("button", name="番茄钟", exact=True).click()
        assert page.locator(".pomodoro-settings").count() == 0
        page.get_by_role("button", name="番茄钟设置").click()
        page.locator(".pomodoro-settings input").first.fill("30")
        page.locator(".pomodoro-settings input").nth(3).fill("2")
        page.get_by_role("button", name="保存设置").click()
        page.wait_for_timeout(300)
        settings = stored_meta(page)["pomodoroSettings"]
        assert settings["focusMinutes"] == 30
        assert settings["longBreakEvery"] == 2
        page.get_by_role("button", name="开始专注（30 分钟）").click()
        page.wait_for_timeout(500)
        active = stored_meta(page)["activePomodoro"]
        assert active["mode"] == "focus" and active["cycleFocusCount"] == 0
        assert active.get("sessionId")
        first_session_id = active["sessionId"]
        page.locator(".modal [data-modal-close]").click()
        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector(".focus-btn.active", timeout=5000)
        page.locator(".focus-btn").click()
        page.wait_for_selector(".focus-center", timeout=5000)
        page.get_by_role("button", name="番茄钟", exact=True).click()
        assert page.locator(".pomodoro-card").count() == 1
        assert "第 1 / 2 轮" in page.locator(".pomodoro-rounds").inner_text()
        page.locator(".focus-center").get_by_role("button", name="暂停", exact=True).click()
        page.wait_for_timeout(300)
        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        page.locator(".focus-btn").click()
        page.wait_for_selector(".focus-center", timeout=5000)
        page.get_by_role("button", name="番茄钟", exact=True).click()
        assert page.locator(".focus-center").get_by_role("button", name="继续", exact=True).count() == 1
        page.locator(".modal [data-modal-close]").click()

        def expire_current_phase():
            page.evaluate("""() => {
              const projects = JSON.parse(localStorage.getItem('planflow-v1-projects'));
              const meta = projects.find(p => p.id === '__planflow_meta__');
              meta.planflowMeta.activePomodoro.endsAt = new Date(Date.now() - 1000).toISOString();
              meta.planflowMeta.activePomodoro.remainingSeconds = null;
              localStorage.setItem('planflow-v1-projects', JSON.stringify(projects));
            }""")
            page.reload(wait_until="domcontentloaded")
            wait_app(page)
            page.wait_for_timeout(1800)

        # Focus completes -> automatic short break, one immutable focus record.
        expire_current_phase()
        meta = stored_meta(page)
        assert meta["activePomodoro"]["mode"] == "short"
        assert meta["activePomodoro"]["cycleFocusCount"] == 1
        assert len(meta["focusSessions"]) == 1
        assert meta["focusSessions"][0]["id"] == first_session_id
        assert meta["focusSessions"][0]["mode"] == "focus" and meta["focusSessions"][0]["completed"] is True

        # Break completes -> back to focus, break is also recorded once.
        expire_current_phase()
        meta = stored_meta(page)
        assert meta["activePomodoro"]["mode"] == "focus"
        assert meta["activePomodoro"]["cycleFocusCount"] == 1
        assert len(meta["focusSessions"]) == 2
        assert {item["mode"] for item in meta["focusSessions"]} == {"focus", "short"}

        # Skip does not write a new record and advances to the break.
        page.locator(".focus-btn").click()
        page.wait_for_selector(".focus-center", timeout=5000)
        page.get_by_role("button", name="番茄钟", exact=True).click()
        page.get_by_role("button", name="跳过", exact=True).click()
        page.wait_for_timeout(300)
        meta = stored_meta(page)
        assert meta["activePomodoro"]["mode"] == "short"
        assert len(meta["focusSessions"]) == 2

        # Reset clears the active phase without recording anything.
        page.get_by_role("button", name="重置", exact=True).click()
        page.wait_for_timeout(300)
        meta = stored_meta(page)
        assert meta["activePomodoro"] is None
        assert len(meta["focusSessions"]) == 2

        page.get_by_role("button", name="历史", exact=True).click()
        assert "专注历史" in page.locator(".focus-history").last.inner_text()
        assert "短休息" in page.locator(".focus-history").last.inner_text()
        assert not errors, errors
        print("PASS pomodoro automatic cycle, persistence, skip and reset")
    finally:
        context.close()


def test_reviews_and_account_menu(browser, url):
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    try:
        page.goto(url, wait_until="domcontentloaded")
        wait_app(page)
        assert page.locator(".account-menu").count() == 0
        assert "本地体验模式" in page.locator(".account-card").inner_text()
        page.locator(".nav-item", has_text="设置与数据").click()
        page.wait_for_selector(".settings-panel", timeout=5000)
        page.locator(".nav-item", has_text="复盘统计").click()
        page.wait_for_selector(".review-form", timeout=5000)
        page.locator(".review-form textarea").first.fill("阶段四复盘")
        page.get_by_role("button", name="保存本周复盘").click()
        page.wait_for_timeout(400)
        meta = stored_meta(page)
        assert len(meta["reviews"]) == 1
        assert page.locator(".review-history-panel").count() == 0
        page.locator(".nav-item", has_text="复盘历史").click()
        page.wait_for_selector(".review-history-panel", timeout=5000)
        assert page.locator(".review-form").count() == 0
        assert "阶段四复盘" in page.locator(".review-history-list").inner_text()
        page.locator(".review-history-list article").first.get_by_role("button", name="编辑复盘").click()
        page.locator(".modal textarea").first.fill("阶段四复盘（已编辑）")
        page.locator(".modal").get_by_role("button", name="保存修改").click()
        page.wait_for_timeout(400)
        assert stored_meta(page)["reviews"][0]["done"] == "阶段四复盘（已编辑）"
        page.locator('.review-filter input[type="month"]').fill("2026-12")
        assert page.locator(".review-history-list article").count() == 1
        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        page.locator(".nav-item", has_text="复盘历史").click()
        page.wait_for_selector(".review-history-list", timeout=5000)
        assert "阶段四复盘（已编辑）" in page.locator(".review-history-list").inner_text()
        page.locator(".review-history-list article").first.get_by_role("button", name="删除复盘").click()
        page.get_by_role("dialog").get_by_role("button", name="删除复盘", exact=True).click()
        page.wait_for_timeout(400)
        assert stored_meta(page)["reviews"] == []
        assert not errors, errors
        print("PASS review edit/filter/reload via cloud-compatible meta record and sidebar account entry")
    finally:
        context.close()




def test_export_import_meta(browser, url):
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    tmp = Path(tempfile.mkdtemp(prefix="planflow-export-"))
    try:
        page.goto(url, wait_until="domcontentloaded")
        wait_app(page)
        page.locator(".nav-item", has_text="复盘统计").click()
        page.wait_for_selector(".review-form", timeout=5000)
        page.locator(".review-form textarea").first.fill("导出恢复复盘")
        page.get_by_role("button", name="保存本周复盘").click()
        page.wait_for_timeout(400)
        page.locator(".nav-item", has_text="常驻打卡").click()
        page.wait_for_selector("text=DAILY CHECK-IN", timeout=5000)
        page.locator(".page-actions").get_by_role("button", name="新建常驻任务").click()
        page.locator(".checkin-form input").first.fill("导出打卡任务")
        page.get_by_role("button", name="创建任务").click()
        page.wait_for_timeout(300)
        page.locator(".checkin-card", has_text="导出打卡任务").locator(".primary-btn").click()
        page.wait_for_timeout(300)
        page.locator(".nav-item", has_text="设置与数据").click()
        page.wait_for_selector(".settings-panel", timeout=5000)
        with page.expect_download(timeout=10000) as info:
            page.get_by_role("button", name="导出 JSON").click()
        export_path = tmp / "backup.json"
        info.value.save_as(str(export_path))
        payload = json.loads(export_path.read_text(encoding="utf-8"))
        assert payload["version"] == 3
        assert any(project["id"] == "__planflow_meta__" for project in payload["projects"])
        assert any(review["done"] == "导出恢复复盘" for review in payload["reviews"])
        exported_meta = next(project["planflowMeta"] for project in payload["projects"] if project["id"] == "__planflow_meta__")
        assert any(task["title"] == "导出打卡任务" for task in exported_meta["checkinTasks"])
        assert len(exported_meta["checkinRecords"]) == 1
        context.close()

        context, page = new_page(browser, errors, console)
        page.goto(url, wait_until="domcontentloaded")
        wait_app(page)
        page.locator(".nav-item", has_text="设置与数据").click()
        page.wait_for_selector(".settings-panel", timeout=5000)
        page.locator('input[type="file"]').set_input_files(str(export_path))
        page.wait_for_selector("text=确认导入数据", timeout=5000)
        page.get_by_role("button", name="确认导入").click()
        page.wait_for_selector("text=确认导入数据", state="detached", timeout=5000)
        page.locator(".nav-item", has_text="复盘历史").click()
        page.wait_for_selector(".review-history-list", timeout=5000)
        assert "导出恢复复盘" in page.locator(".review-history-list").inner_text()
        page.locator(".nav-item", has_text="常驻打卡").click()
        page.wait_for_selector("text=DAILY CHECK-IN", timeout=5000)
        assert "导出打卡任务" in page.locator(".checkin-board").inner_text()
        assert stored_meta(page)["checkinRecords"] != []
        assert not errors, errors
        print("PASS export/import v3 backup preserves reviews and check-in metadata")
    finally:
        context.close()
        import shutil
        shutil.rmtree(tmp, ignore_errors=True)

def test_legacy_review_migration(browser, url):
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    try:
        page.goto(url, wait_until="domcontentloaded")
        wait_app(page)
        page.evaluate("""() => localStorage.setItem('planflow-v1-reviews', JSON.stringify([{id:'legacy-browser',weekStart:'2026-11-23',done:'旧复盘',unfinished:'',reasons:'',next:'',createdAt:'2026-11-29T00:00:00.000Z'}]))""")
        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_timeout(600)
        meta = stored_meta(page)
        assert meta and any(review["id"] == "legacy-browser" for review in meta["reviews"]), meta
        assert page.evaluate("localStorage.getItem('planflow-v1-reviews')"), "legacy key must be kept"
        assert not errors, errors
        print("PASS legacy local reviews migrate into synced meta without deleting original key")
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
                test_task_form_mobile_scroll(browser, url)
                test_project_actions(browser, url)
                test_calendar_project_colors_and_sidebar(browser, url)
                test_smart_inputs_and_template_creation(browser, url)
                test_template_center(browser, url)
                test_gantt_accuracy(browser, url)
                test_daily_schedule_drag_and_conflict(browser, url)
                test_schedule_mobile_cross_day(browser, url)
                test_timer_persistence(browser, url)
                test_single_timer_enforced(browser, url)
                test_deleting_task_clears_active_timer(browser, url)
                test_pomodoro_persistence_and_finish(browser, url)
                test_reviews_and_account_menu(browser, url)
                test_legacy_review_migration(browser, url)
                test_export_import_meta(browser, url)
            finally:
                browser.close()
        print("ALL PHASE 4 UX TESTS PASSED")
    finally:
        if proc:
            stop_process(proc)


if __name__ == "__main__":
    main()
