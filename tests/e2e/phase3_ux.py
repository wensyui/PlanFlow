"""Phase 3 (L1-L3, M2/M3/M9/M10/M12-M16) E2E and static acceptance tests."""

import datetime
import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))

from phase1_fixes import (  # noqa: E402
    ROOT, expand_first_stage, free_port, new_page, open_project, seed_local_projects,
    start_vite, stop_process, valid_project, wait_app,
)


def assert_static_structure():
    app = (ROOT / "src" / "App.tsx").read_text(encoding="utf-8")
    for component in ("TaskDrawer", "TaskModal", "ProjectModal", "StageBlock", "CalendarPage", "StatsPage", "SettingsPage"):
        assert f"function {component}(" not in app, f"{component} must live outside App.tsx"
    for path in ("src/components/common.tsx", "src/components/task.tsx", "src/components/project.tsx", "src/components/pages.tsx", "src/lib/plan.ts", "src/lib/reviews.ts"):
        assert (ROOT / path).exists(), f"missing {path}"
    assert "compact" not in app, "dead TaskLine compact prop must be removed"
    for path in ("src/App.tsx", "src/components/common.tsx", "src/components/task.tsx", "src/components/project.tsx", "src/components/pages.tsx"):
        text = (ROOT / path).read_text(encoding="utf-8")
        assert ": any" not in text and "as any" not in text, f"untyped any in {path}"
        assert "getElementById('note-input')" not in text, f"DOM note read in {path}"
        assert "window.confirm" not in text and "window.prompt" not in text
    print("PASS L1/L2/L3/M3 static structure and typing checks")


def test_m2_and_m9(browser, url):
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    try:
        page.goto(url, wait_until="domcontentloaded")
        wait_app(page)
        now = datetime.datetime.now()
        expected_date = now.strftime("%A, %B ") + str(now.day) + now.strftime(", %Y")
        assert expected_date.upper() in page.locator(".eyebrow").first.inner_text().upper()
        greeting = "夜深了" if now.hour < 5 else "早上好" if now.hour < 12 else "下午好" if now.hour < 18 else "晚上好"
        assert page.locator(".welcome-row h1").inner_text().startswith(greeting)

        assert page.locator(".sidebar .nav-item", has_text="今日任务").count() == 0
        assert page.locator(".today-panel .text-btn", has_text="今日任务").count() == 0
        page.goto(f"{url}/?legacy#today")
        page.wait_for_selector(".welcome-row h1", timeout=5000)


        page.locator(".nav-item", has_text="设置与数据").click()
        page.wait_for_selector(".settings-panel", timeout=5000)
        page.wait_for_selector(".nav-item.active:has-text('设置与数据')", timeout=5000)
        assert page.locator(".review-form").count() == 0, "settings page must not duplicate stats"

        page.locator(".nav-item", has_text="复盘统计").click()
        page.wait_for_selector(".review-form", timeout=5000)
        page.wait_for_selector(".nav-item.active:has-text('复盘统计')", timeout=5000)
        assert page.locator(".settings-panel").count() == 0
        assert not errors, errors
        print("PASS M2 dynamic date/greeting and M9 navigation semantics")
    finally:
        context.close()


def test_m10_and_m12(browser, url):
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    try:
        page.goto(url, wait_until="domcontentloaded")
        wait_app(page)
        open_project(page)
        expand_first_stage(page)
        before = page.locator(".stage-task").count()
        task = page.locator(".stage-task").first
        task.locator("button[aria-label^='删除']").click()
        dialog = page.get_by_role("dialog")
        dialog.wait_for(timeout=5000)
        assert "此操作不可撤销" in dialog.inner_text()
        dialog.get_by_role("button", name="取消", exact=True).click()
        page.wait_for_timeout(200)
        assert page.locator(".stage-task").count() == before

        page.locator(".stage-task").first.locator("button[aria-label^='删除']").click()
        page.get_by_role("dialog").get_by_role("button", name="删除任务", exact=True).click()
        page.wait_for_selector(".toast:has-text('任务已删除')", timeout=5000)
        assert page.locator(".stage-task").count() == before - 1

        page.get_by_role("button", name="编辑项目").click()
        page.wait_for_selector(".modal input[name=color]", timeout=5000)
        page.locator(".modal input[name=color]").fill("#123456")
        page.get_by_role("button", name="保存修改").click()
        page.wait_for_timeout(500)
        stored = page.evaluate("JSON.parse(localStorage.getItem('planflow-v1-projects'))")
        thesis = next(item for item in stored if item["id"] == "demo-thesis")
        assert thesis["color"] == "#123456", thesis["color"]
        assert not errors, errors
        print("PASS M10 modal delete confirmation and M12 editable project color")
    finally:
        context.close()


def test_m13_and_m3(browser, url):
    project = valid_project("phase3-unsafe", "链接安全项目", "检查资料链接")
    task = project["stages"][0]["tasks"][0]
    task["resources"] = [
        {"id": "bad-link", "title": "不安全资料", "url": "javascript:alert(1)"},
        {"id": "safe-link", "title": "安全资料", "url": "https://example.com/docs"},
    ]
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    try:
        seed_local_projects(page, url, [project])
        open_project(page)
        expand_first_stage(page)
        page.locator(".stage-task-main").first.click()
        page.wait_for_selector(".task-drawer", timeout=5000)
        assert page.locator("a.resource-link").count() == 1
        assert page.locator("a.resource-link").first.get_attribute("href") == "https://example.com/docs"
        assert page.locator(".resource-invalid").count() == 1
        assert "不安全资料" in page.locator(".resource-invalid").inner_text()

        note_input = page.locator("#note-input")
        note_input.fill("受控输入记录")
        page.get_by_role("button", name="添加记录").click()
        page.wait_for_selector(".note-item:has-text('受控输入记录')", timeout=5000)
        assert note_input.input_value() == ""
        note_input.fill("未提交的临时文本")
        page.locator(".task-drawer .drawer-tools button[aria-label='关闭任务详情']").click()
        page.locator(".stage-task-main").first.click()
        page.wait_for_selector(".task-drawer", timeout=5000)
        assert page.locator("#note-input").input_value() == ""
        assert not errors, errors
        print("PASS M13 safe resource URLs and M3 controlled note input")
    finally:
        context.close()


def test_m14_calendar_state(browser, url):
    project = valid_project("phase3-calendar", "日历状态项目")
    base_task = project["stages"][0]["tasks"][0]
    project["stages"][0]["tasks"] = []
    for index in range(4):
        task = json.loads(json.dumps(base_task))
        task["id"] = f"cal-task-{index}"
        task["title"] = f"日历任务 {index + 1}"
        task["dueDate"] = "2026-12-15"
        project["stages"][0]["tasks"].append(task)
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    try:
        seed_local_projects(page, url, [project])
        page.locator(".nav-item", has_text="日历").click()
        page.wait_for_selector(".calendar-panel", timeout=5000)
        cell = page.locator(".calendar-cell", has=page.locator(".calendar-day", has_text="15")).first
        cell.locator(".calendar-more").click()
        page.wait_for_selector(".day-agenda", timeout=5000)
        assert page.locator(".day-agenda .task-line").count() == 4

        page.locator(".nav-item", has_text="总览").click()
        page.wait_for_selector(".welcome-row", timeout=5000)
        page.locator(".nav-item", has_text="日历").click()
        page.wait_for_selector(".day-agenda", timeout=5000)
        assert "2026-12-15" in page.locator(".calendar-head h2").inner_text()
        assert not errors, errors
        print("PASS M14 calendar view/date state survives navigation and +N opens the day")
    finally:
        context.close()


def test_m15_and_m16(browser, url):
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    try:
        page.goto(url, wait_until="domcontentloaded")
        wait_app(page)
        trigger = page.get_by_role("button", name="新建项目").first
        trigger.click()
        dialog = page.get_by_role("dialog")
        dialog.wait_for(timeout=5000)
        assert dialog.get_attribute("aria-modal") == "true"
        assert page.evaluate("document.activeElement?.closest('.modal') !== null")
        page.keyboard.press("Escape")
        page.wait_for_selector(".modal", state="detached", timeout=5000)
        assert "新建项目" in (page.evaluate("document.activeElement?.textContent") or "")
        assert page.locator(".bell-btn").get_attribute("aria-label") == "查看提醒"

        trigger.click()
        dialog.wait_for(timeout=5000)
        label_size = page.evaluate("parseFloat(getComputedStyle(document.querySelector('.form-stack label')).fontSize)")
        assert label_size >= 11.5, label_size
        page.keyboard.press("Escape")
        body_size = page.evaluate("parseFloat(getComputedStyle(document.querySelector('.task-line-main b')).fontSize)")
        assert body_size >= 12, body_size

        page.set_viewport_size({"width": 390, "height": 844})
        page.wait_for_selector(".mobile-bottom-nav", timeout=5000)
        nav_size = page.evaluate("parseFloat(getComputedStyle(document.querySelector('.mobile-bottom-nav button')).fontSize)")
        assert nav_size >= 10, nav_size
        touch_size = page.evaluate("parseFloat(getComputedStyle(document.querySelector('.icon-btn')).width)")
        assert touch_size >= 36, touch_size
        assert not errors, errors
        print("PASS M15 dialog semantics/focus/Esc and M16 readable fonts/touch targets")
    finally:
        context.close()



def test_responsive_breakpoints(browser, url):
    errors, console = [], []
    viewports = [(1920, 1080), (1366, 768), (768, 1024), (390, 844)]
    desktop_pages = ['总览', '项目', '日历', '每日计划', '常驻打卡', '复盘统计', '复盘历史', '项目模板', '设置与数据']
    mobile_pages = [
        ('home', '总览'), ('project-list', '项目'), ('calendar', '日历'),
        ('schedule', '每日计划'), ('checkin', '常驻打卡'), ('stats', '复盘统计'),
        ('reviews', '复盘历史'), ('templates', '项目模板'), ('settings', '设置与数据'),
    ]
    context, page = new_page(browser, errors, console)
    try:
        for width, height in viewports:
            page.set_viewport_size({"width": width, "height": height})
            page.goto(url, wait_until="domcontentloaded")
            wait_app(page)
            if width <= 767:
                assert page.locator(".sidebar").is_visible() is False
                assert page.locator(".mobile-menu-btn").is_visible() is False
                assert page.locator(".mobile-bottom-nav").is_visible() is True
                for key, name in mobile_pages:
                    page.goto(f"{url}/#{key}", wait_until="domcontentloaded")
                    wait_app(page)
                    page.wait_for_timeout(200)
                    overflow = page.evaluate("document.documentElement.scrollWidth - window.innerWidth")
                    assert overflow <= 2, f"horizontal overflow {overflow}px at {width}x{height} on {name}"
                    assert page.locator(".content-wrap h1").first.is_visible()
                page.goto(f"{url}/#settings", wait_until="domcontentloaded")
                wait_app(page)
                page.wait_for_timeout(200)
                assert page.locator(".mobile-bottom-nav").count() == 0
                assert page.locator(".mobile-back-btn").is_visible()
            else:
                for name in desktop_pages:
                    if name == "项目":
                        page.locator('.sidebar .nav-item[data-nav="项目"]').click()
                        page.wait_for_selector(".project-list-toolbar", timeout=5000)
                    else:
                        page.locator(".sidebar .nav-item", has_text=name).click()
                    page.wait_for_timeout(250)
                    overflow = page.evaluate("document.documentElement.scrollWidth - window.innerWidth")
                    assert overflow <= 2, f"horizontal overflow {overflow}px at {width}x{height} on {name}"
                assert page.locator(".mobile-bottom-nav").is_visible() is False
                assert page.locator(".sidebar").is_visible() is True
        assert not errors, errors
        print("PASS responsive layouts have no horizontal overflow at 1920/1366/768/390")
    finally:
        context.close()

def main():
    assert_static_structure()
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
                test_m2_and_m9(browser, url)
                test_m10_and_m12(browser, url)
                test_m13_and_m3(browser, url)
                test_m14_calendar_state(browser, url)
                test_m15_and_m16(browser, url)
                test_responsive_breakpoints(browser, url)
            finally:
                browser.close()
        print("ALL PHASE 3 E2E TESTS PASSED")
    finally:
        if proc:
            stop_process(proc)


if __name__ == "__main__":
    main()
