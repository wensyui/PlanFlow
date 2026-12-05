"""Generate round-3 after screenshots for the required pages."""

import copy
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))
from phase1_fixes import free_port, seed_local_projects, start_vite, stop_process, wait_app, valid_project

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "docs" / "mobile-ui-shots" / "round3"
OUT.mkdir(parents=True, exist_ok=True)


def seed(page, url):
    project = valid_project("r3", "移动端复核项目", "检查每日计划对齐")
    base = project["stages"][0]["tasks"][0]
    tasks = []
    for index, title in enumerate(("未安排任务 A", "未安排任务 B", "已安排任务")):
        task = copy.deepcopy(base)
        task["id"] = f"r3-t{index}"
        task["title"] = title
        tasks.append(task)
    tasks[0]["status"] = "doing"
    tasks[2]["plannedStart"] = "2026-12-04T09:00"
    tasks[2]["plannedEnd"] = "2026-12-04T10:30"
    project["stages"][0]["tasks"] = tasks
    done = valid_project("r3-done", "已完成项目", "已完成任务")
    done["stages"][0]["tasks"][0]["status"] = "done"
    done["stages"][0]["tasks"][0]["completedAt"] = "2026-12-03"
    seed_local_projects(page, url, [project, done])


_counter = 0

def go(page, url, key):
    global _counter
    _counter += 1
    page.goto(f"{url}/?shot={_counter}#{key}", wait_until="domcontentloaded")
    wait_app(page)


def shot(page, name, full=True):
    page.evaluate("window.scrollTo(0, 0); document.querySelector('.toast')?.remove()")
    page.wait_for_timeout(120)
    page.screenshot(path=str(OUT / f"{name}.png"), full_page=full)


def main():
    port = free_port()
    proc = None
    try:
        proc = start_vite(port)
        url = f"http://localhost:{port}"
        with sync_playwright() as p:
            try:
                browser = p.chromium.launch(channel="chrome", headless=True)
            except Exception:
                browser = p.chromium.launch(headless=True)
            context = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=3, is_mobile=True, has_touch=True)
            page = context.new_page()
            page.goto(url, wait_until="domcontentloaded")
            seed(page, url)

            go(page, url, "schedule")
            page.wait_for_selector(".unscheduled-task")
            page.wait_for_timeout(300)
            shot(page, "mobile-schedule")
            # Capture the visible touch-drag target before dropping.
            card = page.locator(".unscheduled-task").first.bounding_box()
            grid = page.locator(".schedule-grid").bounding_box()
            scroll = page.evaluate("() => { const g=document.querySelector('.schedule-grid'); return {top:g.scrollTop,height:g.scrollHeight} }")
            sx, sy = card["x"] + card["width"] / 2, card["y"] + card["height"] / 2
            tx = grid["x"] + grid["width"] / 2
            ty = grid["y"] + scroll["height"] * 10 / 24 - scroll["top"]
            cdp = context.new_cdp_session(page)
            cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": sx, "y": sy}]})
            page.wait_for_timeout(90)
            cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": sx - 36, "y": sy}]})
            page.wait_for_timeout(90)
            for step in range(1, 7):
                cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": sx + (tx - sx) * step / 6, "y": sy + (ty - sy) * step / 6}]})
                page.wait_for_timeout(35)
            shot(page, "mobile-schedule-dragging", full=False)
            cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
            page.wait_for_timeout(500)

            go(page, url, "templates")
            page.wait_for_selector(".template-card")
            shot(page, "mobile-templates")

            go(page, url, "more")
            page.wait_for_selector(".mobile-more-grid")
            shot(page, "mobile-more")

            go(page, url, "checkin")
            page.locator(".page-actions").get_by_role("button", name="新建常驻任务").click()
            page.wait_for_selector(".checkin-form")
            page.locator(".checkin-form input").first.fill("每日阅读")
            page.get_by_role("button", name="创建任务").click()
            page.wait_for_timeout(300)
            shot(page, "mobile-checkin")
            page.locator(".checkin-card", has_text="每日阅读").locator(".checkin-menu-btn").click()
            page.wait_for_timeout(200)
            shot(page, "mobile-checkin-menu")
            page.locator(".checkin-menu").get_by_role("button", name="记录详情", exact=True).click()
            page.wait_for_selector(".checkin-detail")
            page.locator(".checkin-detail").get_by_role("button", name="关闭").click()

            go(page, url, "stats")
            page.wait_for_selector(".review-form")
            page.locator(".review-form textarea").first.fill("完成移动端布局复核")
            page.locator(".review-form textarea").nth(1).fill("每日计划触摸拖动")
            page.get_by_role("button", name="保存本周复盘").click()
            page.wait_for_timeout(300)
            shot(page, "mobile-stats")

            go(page, url, "reviews")
            page.wait_for_selector(".review-history-panel")
            shot(page, "mobile-reviews")

            go(page, url, "data-management")
            page.wait_for_selector('[data-page="data-management"]')
            shot(page, "mobile-data-archive")
            page.locator('button[data-data-tab="history"]').click()
            page.wait_for_selector('[data-data-panel="history"]')
            page.wait_for_timeout(200)
            shot(page, "mobile-data-history")

            go(page, url, "settings")
            page.wait_for_selector('[data-storage="panel"]')
            shot(page, "mobile-settings")

            go(page, url, "projects")
            page.wait_for_selector(".project-title-row")
            shot(page, "mobile-project-detail")

            go(page, url, "calendar")
            page.locator(".calendar-tabs").get_by_role("button", name="四象限").click()
            page.wait_for_selector(".quadrant-panel")
            shot(page, "mobile-quadrant")

            go(page, url, "home")
            page.locator(".focus-btn").click()
            page.wait_for_selector(".focus-center")
            page.get_by_role("button", name="番茄钟", exact=True).click()
            page.wait_for_timeout(200)
            shot(page, "mobile-pomodoro", full=False)
            page.get_by_role("button", name="番茄钟设置").click()
            page.wait_for_timeout(200)
            shot(page, "mobile-pomodoro-settings", full=False)
            context.close()

            for width in (1280, 1440):
                ctx = browser.new_context(viewport={"width": width, "height": 1000})
                p2 = ctx.new_page()
                p2.goto(url, wait_until="domcontentloaded")
                seed(p2, url)
                go(p2, url, "settings")
                p2.wait_for_selector('[data-storage="panel"]')
                shot(p2, f"desktop-{width}-settings")
                go(p2, url, "schedule")
                p2.wait_for_selector(".schedule-layout")
                shot(p2, f"desktop-{width}-schedule")
                ctx.close()
            browser.close()
        print(OUT)
    finally:
        stop_process(proc)


if __name__ == "__main__":
    main()
