"""UI smoke tests for the expanded PlanFlow feature set (local mode).

Run from the repository root:
    python tests/e2e/ui_smoke.py
"""

import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))

from phase1_fixes import (  # noqa: E402
    free_port,
    new_page,
    start_vite,
    stop_process,
    wait_app,
)


def test_home_and_search(page):
    page.wait_for_selector(".focus-panel", timeout=10000)
    assert page.locator(".eyebrow").first.inner_text()
    page.locator(".global-search input").fill("论文")
    page.wait_for_selector(".search-results", timeout=5000)
    assert page.locator(".search-results button").count() > 0
    page.locator(".global-search input").fill("")


def test_project_workflow(page):
    page.get_by_role("button", name="新建项目").first.click()
    page.wait_for_selector("text=创建新项目", timeout=5000)
    page.locator("input[name=title]").fill("UI 冒烟项目")
    page.locator("textarea[name=description]").fill("验证新增字段")
    page.locator("textarea[name=notes]").fill("这是项目备注")
    page.locator("input[name=pinned]").check()
    page.locator("select[name=status]").select_option("paused")
    page.get_by_role("button", name="创建项目").click()
    page.wait_for_selector("text=UI 冒烟项目", timeout=5000)
    assert page.locator(".project-status.paused").count() >= 1
    assert page.get_by_text("这是项目备注").count() == 1

    # Stage modal: add and edit a stage.
    page.get_by_role("button", name="添加阶段").first.click()
    page.wait_for_selector("text=添加阶段", timeout=5000)
    page.locator("input[name=title]").fill("验收阶段")
    page.locator("textarea[name=description]").fill("阶段说明")
    page.get_by_role("button", name="添加阶段").last.click()
    page.wait_for_selector(".stage-card:has-text('验收阶段')", timeout=5000)
    if page.locator(".stage-card:has-text('验收阶段') .add-task-row").count() == 0:
        page.locator(".stage-card:has-text('验收阶段') .stage-toggle").click()
        page.wait_for_selector(".stage-card:has-text('验收阶段') .add-task-row", timeout=5000)

    # Task modal: add a task with tags, hours and resources.
    page.locator(".stage-card:has-text('验收阶段') .add-task-row").click()
    page.wait_for_selector("text=添加任务", timeout=5000)
    page.locator("input[name=title]").fill("验收任务")
    page.locator(".tag-editor input[aria-label='搜索或新建标签']").fill("验收")
    page.locator(".tag-editor").get_by_role("button", name="添加", exact=True).click()
    page.locator(".tag-editor input[aria-label='搜索或新建标签']").fill("冒烟")
    page.keyboard.press("Enter")
    page.get_by_role("button", name="添加步骤", exact=True).click()
    page.locator(".list-editor-row input").last.fill("第一步")
    page.get_by_role("button", name="添加步骤", exact=True).click()
    page.locator(".list-editor-row input").last.fill("第二步")
    page.get_by_role("button", name="添加资料", exact=True).click()
    page.locator(".resource-editor-row input").nth(0).fill("验收资料")
    page.locator(".resource-editor-row input").nth(1).fill("https://example.com")
    page.locator("input[name=manualActualHours]").fill("1.5")
    page.get_by_role("button", name="保存任务").click()
    page.wait_for_selector(".stage-card:has-text('验收任务')", timeout=5000)
    task_line = page.locator(".stage-task", has_text="验收任务")
    assert task_line.locator(".task-tag").count() >= 1

    # Toast timer is replaced rather than stacked (M6).
    task_line.click()
    page.wait_for_selector(".task-drawer", timeout=5000)
    page.locator("#note-input").fill("第一条记录")
    page.get_by_role("button", name="添加记录").click()
    page.locator("#note-input").fill("第二条记录")
    page.get_by_role("button", name="添加记录").click()
    assert page.locator(".toast").count() == 1
    page.wait_for_timeout(2900)
    assert page.locator(".toast").count() == 0
    page.locator(".task-drawer .drawer-tools button").last.click()

    # Kanban and timeline views.
    page.get_by_role("button", name="看板").click()
    page.wait_for_selector(".kanban-board", timeout=5000)
    assert page.locator(".kanban-card", has_text="验收任务").count() == 1
    page.locator(".task-filters select").first.select_option("done")
    assert page.locator(".kanban-card", has_text="验收任务").count() == 0
    page.locator(".task-filters select").first.select_option("all")
    done_column = page.locator(".kanban-column", has_text="已完成")
    page.locator(".kanban-card", has_text="验收任务").drag_to(done_column)
    page.wait_for_timeout(300)
    assert done_column.locator(".kanban-card", has_text="验收任务").count() == 1
    page.get_by_role("button", name="时间轴").click()
    page.wait_for_selector(".gantt-panel", timeout=5000)
    page.get_by_role("button", name="列表", exact=True).click()

    # Save as template and create from it.
    page.get_by_role("button", name="存为模板").first.click()
    page.get_by_role("button", name="项目模板").first.click()
    page.wait_for_selector("text=UI 冒烟项目模板", timeout=5000)
    page.get_by_role("button", name="使用模板").first.click()
    page.wait_for_selector(".project-title-row h1:has-text('UI 冒烟项目')", timeout=5000)


def test_calendar_and_stats(page):
    page.get_by_role("button", name="日历").first.click()
    page.wait_for_selector(".calendar-panel", timeout=5000)
    page.get_by_role("button", name="周", exact=True).click()
    page.wait_for_selector(".week-grid", timeout=5000)
    page.get_by_role("button", name="月", exact=True).click()
    page.locator(".calendar-cell:not(.blank)").first.click()
    page.wait_for_selector(".day-agenda", timeout=5000)

    page.get_by_role("button", name="复盘统计").first.click()
    page.wait_for_selector(".review-form", timeout=5000)
    page.locator(".review-form textarea").first.fill("完成 UI 冒烟")
    page.get_by_role("button", name="保存本周复盘").click()
    page.get_by_role("button", name="复盘历史").first.click()
    page.wait_for_selector(".review-history-list", timeout=5000)
    assert page.get_by_text("完成 UI 冒烟").count() >= 1
    page.reload(wait_until="domcontentloaded")
    wait_app(page)
    page.get_by_role("button", name="复盘历史").first.click()
    page.wait_for_selector(".review-history-list", timeout=5000)
    assert page.get_by_text("完成 UI 冒烟").count() >= 1
    assert page.locator(".toast").count() == 0


def test_reminders_and_mobile(browser, url):
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    try:
        page.goto(url, wait_until="domcontentloaded")
        wait_app(page)
        page.locator(".bell-btn").click()
        page.wait_for_selector(".notification-panel", timeout=5000)
        page.locator(".bell-btn").click()
        page.set_viewport_size({"width": 390, "height": 844})
        page.wait_for_selector(".mobile-bottom-nav", timeout=5000)
        assert page.locator(".mobile-bottom-nav button").count() == 5
        page.locator(".mobile-bottom-nav button", has_text="我的").click()
        page.wait_for_selector(".mobile-more-list", timeout=5000)
        page.locator('.mobile-more-list button[data-page="templates"]').click()
        page.wait_for_selector("text=模板中心", timeout=5000)
        assert not errors, errors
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
                errors, console_errors = [], []
                context, page = new_page(browser, errors, console_errors)
                try:
                    page.goto(url, wait_until="domcontentloaded")
                    wait_app(page)
                    test_home_and_search(page)
                    test_project_workflow(page)
                    test_calendar_and_stats(page)
                    assert not errors, errors
                finally:
                    context.close()
                test_reminders_and_mobile(browser, url)
            finally:
                browser.close()
        print("ALL UI SMOKE TESTS PASSED")
    finally:
        if proc:
            stop_process(proc)


if __name__ == "__main__":
    main()
