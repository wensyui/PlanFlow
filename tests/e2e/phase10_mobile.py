"""Phase 10 acceptance tests for the mobile overhaul.

Covers: bottom navigation on primary pages, secondary-page back navigation,
browser history / refresh restoration, 320-430px layouts, two-column cards,
schedule timeline alignment, and the automatic pomodoro cycle.
"""

import datetime
import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))

from phase1_fixes import (  # noqa: E402
    free_port, seed_local_projects, start_vite, stop_process, wait_app,
)
from phase4_ux import custom_project, stored_meta  # noqa: E402

MOBILE_WIDTHS = (320, 360, 375, 390, 430)


def mobile_context(browser, width, height=844):
    context = browser.new_context(viewport={"width": width, "height": height}, is_mobile=True, has_touch=True)
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    return context, page, errors


def no_overflow(page):
    return page.evaluate("document.documentElement.scrollWidth - window.innerWidth") <= 2


def column_count(page, selector):
    return page.evaluate(
        "(sel) => getComputedStyle(document.querySelector(sel)).gridTemplateColumns.split(' ').filter(Boolean).length",
        selector,
    )


def expire_current_phase(page):
    page.evaluate("""() => {
      const projects = JSON.parse(localStorage.getItem('planflow-v1-projects'));
      const meta = projects.find(p => p.id === '__planflow_meta__');
      meta.planflowMeta.activePomodoro.endsAt = new Date(Date.now() - 1000).toISOString();
      meta.planflowMeta.activePomodoro.remainingSeconds = null;
      localStorage.setItem('planflow-v1-projects', JSON.stringify(projects));
    }""")
    page.reload(wait_until="domcontentloaded")
    wait_app(page)
    page.wait_for_timeout(1700)


def test_mobile_navigation_history_and_refresh(browser, url):
    context, page, errors = mobile_context(browser, 390)
    try:
        page.goto(url, wait_until="domcontentloaded")
        wait_app(page)
        assert page.locator(".sidebar").is_visible() is False
        assert page.locator(".mobile-menu-btn").is_visible() is False
        assert page.locator(".mobile-bottom-nav").is_visible()
        assert page.locator(".mobile-bottom-nav button").count() == 5
        assert page.locator(".welcome-row h1").is_visible()
        assert page.url.endswith("#home")

        page.locator('.mobile-bottom-nav button[data-page="more"]').click()
        page.wait_for_selector(".mobile-more-list", timeout=5000)
        assert page.locator(".mobile-my-heading h1").inner_text() == "我的"
        assert page.url.endswith("#more")

        page.locator('.mobile-more-list button[data-page="stats"]').click()
        page.wait_for_selector(".stats-grid", timeout=5000)
        assert page.locator(".mobile-bottom-nav").count() == 0
        assert page.locator(".mobile-back-btn").is_visible()
        assert page.locator(".content-wrap h1").first.inner_text() == "复盘统计"
        assert page.url.endswith("#stats")

        page.locator(".mobile-back-btn").click()
        page.wait_for_selector(".mobile-more-list", timeout=5000)
        assert page.locator(".mobile-bottom-nav").is_visible()
        assert page.url.endswith("#more")

        # Nested secondary pages: my -> stats -> review history -> stats -> my.
        page.locator('.mobile-more-list button[data-page="stats"]').click()
        page.wait_for_selector(".stats-grid", timeout=5000)
        page.get_by_role("button", name="查看历史复盘").click()
        page.wait_for_selector(".review-history-panel", timeout=5000)
        assert page.locator(".content-wrap h1").first.inner_text() == "复盘历史"
        assert page.locator(".mobile-bottom-nav").count() == 0
        page.locator(".mobile-back-btn").click()
        page.wait_for_selector(".stats-grid", timeout=5000)
        page.locator(".mobile-back-btn").click()
        page.wait_for_selector(".mobile-more-list", timeout=5000)

        # Primary tabs share one root entry: browser back asks to exit instead
        # of walking through previously visited primary tabs.
        page.locator('.mobile-bottom-nav button[data-page="projects"]').click()
        page.wait_for_selector(".project-list-toolbar", timeout=5000)
        page.evaluate("history.back()")
        page.wait_for_timeout(450)
        assert page.url.endswith("#project-list")
        assert "再按一次退出 PlanFlow" in page.locator(".toast").inner_text()
        assert page.locator(".mobile-bottom-nav").is_visible()

        # Refresh keeps the current page; a directly opened secondary page
        # falls back to its parent when there is no in-app history.
        page.goto(f"{url}/#settings", wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector('[data-storage="panel"]', timeout=8000)
        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector('[data-storage="panel"]', timeout=8000)
        assert page.locator(".mobile-bottom-nav").count() == 0
        assert page.locator(".mobile-back-btn").is_visible()
        page.locator(".mobile-back-btn").click()
        page.wait_for_selector(".mobile-more-list", timeout=5000)
        assert page.locator(".mobile-bottom-nav").is_visible()

        page.goto(f"{url}/#reviews", wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector(".review-history-panel", timeout=5000)
        page.locator(".mobile-back-btn").click()
        page.wait_for_selector(".stats-grid", timeout=5000)
        assert page.locator(".content-wrap h1").first.inner_text() == "复盘统计"

        assert not errors, errors
        print("PASS mobile navigation, secondary back, browser history and refresh")
    finally:
        context.close()


def test_mobile_viewports_and_two_column_cards(browser, url):
    errors_all = []
    for width in MOBILE_WIDTHS:
        context, page, errors = mobile_context(browser, width)
        try:
            page.goto(url, wait_until="domcontentloaded")
            wait_app(page)
            assert no_overflow(page), width
            assert page.locator(".mobile-bottom-nav button").count() == 5, width

            page.goto(f"{url}/#stats", wait_until="domcontentloaded")
            wait_app(page)
            page.wait_for_selector(".stats-grid", timeout=5000)
            assert no_overflow(page), f"stats {width}"
            assert column_count(page, ".stats-grid") == 2, (width, "stats")
            assert page.locator(".mobile-bottom-nav").count() == 0

            page.goto(f"{url}/#more", wait_until="domcontentloaded")
            wait_app(page)
            page.wait_for_selector(".mobile-more-list", timeout=5000)
            assert no_overflow(page), f"more {width}"
            assert column_count(page, ".mobile-more-grid") == 1, (width, "more")

            page.goto(f"{url}/#checkin", wait_until="domcontentloaded")
            wait_app(page)
            page.wait_for_selector("text=DAILY CHECK-IN", timeout=5000)
            page.locator(".page-actions").get_by_role("button", name="新建常驻任务").click()
            page.wait_for_selector(".checkin-form", timeout=5000)
            page.locator(".checkin-form input").first.fill(f"移动打卡 {width}")
            page.get_by_role("button", name="创建任务").click()
            page.wait_for_timeout(300)
            page.wait_for_selector(".checkin-card-grid", timeout=5000)
            assert no_overflow(page), f"checkin {width}"
            assert column_count(page, ".checkin-card-grid") == 2, (width, "checkin")
            assert page.locator(".checkin-card", has_text=f"移动打卡 {width}").count() == 1

            page.goto(f"{url}/#settings", wait_until="domcontentloaded")
            wait_app(page)
            page.wait_for_selector('[data-storage="panel"]', timeout=8000)
            assert no_overflow(page), f"settings {width}"
            assert page.locator(".mobile-bottom-nav").count() == 0
            assert not errors, (width, errors)
        finally:
            context.close()

    context = browser.new_context(viewport={"width": 1280, "height": 900})
    page = context.new_page()
    page.on("pageerror", lambda error: errors_all.append(str(error)))
    try:
        page.goto(url, wait_until="domcontentloaded")
        wait_app(page)
        assert page.locator(".sidebar").is_visible()
        assert page.locator(".mobile-bottom-nav").is_visible() is False
        assert page.locator(".mobile-page-title").is_visible() is False
        assert no_overflow(page)
        assert not errors_all, errors_all
        print("PASS 320/360/375/390/430 layouts, 2-column cards and 1280 desktop")
    finally:
        context.close()


def test_mobile_schedule_alignment(browser, url):
    project = custom_project("align")
    task = project["stages"][0]["tasks"][0]
    task["plannedStart"] = "2026-12-04T09:00"
    task["plannedEnd"] = "2026-12-04T10:30"
    context, page, errors = mobile_context(browser, 390)
    try:
        seed_local_projects(page, url, [project])
        page.goto(f"{url}/#schedule", wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector(".schedule-panel", timeout=5000)
        page.locator('input[aria-label="计划日期"]').fill("2026-12-04")
        page.wait_for_timeout(300)
        assert page.locator(".schedule-block").count() == 1
        assert no_overflow(page)
        metrics = page.evaluate("""() => {
          const hour = document.querySelectorAll('.schedule-hour')[9].getBoundingClientRect();
          const block = document.querySelector('.schedule-block').getBoundingClientRect();
          const grid = document.querySelector('.schedule-grid').getBoundingClientRect();
          const timeline = document.querySelector('.schedule-panel').getBoundingClientRect();
          const board = document.querySelector('.unscheduled-panel').getBoundingClientRect();
          return {
            hourHeight: document.querySelector('.schedule-hour').getBoundingClientRect().height,
            topDelta: Math.abs(block.top - hour.top),
            blockHeight: block.height,
            blockRight: block.right,
            gridRight: grid.right,
            timelineRight: timeline.right,
            timelineWidth: timeline.width,
            boardLeft: board.left,
            boardTop: board.top,
            boardWidth: board.width,
            timelineTop: timeline.top,
          };
        }""")
        assert abs(metrics["hourHeight"] - 36) <= 1, metrics
        assert metrics["topDelta"] <= 2, metrics
        assert abs(metrics["blockHeight"] - 54) <= 3, metrics
        assert metrics["blockRight"] <= metrics["gridRight"] + 1, metrics
        assert metrics["boardLeft"] >= metrics["timelineRight"] - 1, metrics
        assert abs(metrics["boardTop"] - metrics["timelineTop"]) <= 2, metrics
        assert metrics["boardWidth"] > metrics["timelineWidth"], metrics
        assert not errors, errors
        print("PASS 390px schedule timeline and task blocks stay aligned")
    finally:
        context.close()


def test_mobile_pomodoro_full_cycle(browser, url):
    project = custom_project("mobile-pomodoro")
    context, page, errors = mobile_context(browser, 390)
    try:
        seed_local_projects(page, url, [project])
        page.locator(".focus-btn").click()
        page.wait_for_selector(".focus-center", timeout=5000)
        page.get_by_role("button", name="番茄钟", exact=True).click()
        assert page.locator(".pomodoro-settings").count() == 0
        page.get_by_role("button", name="番茄钟设置").click()
        inputs = page.locator(".pomodoro-settings input")
        inputs.nth(0).fill("20")
        inputs.nth(1).fill("5")
        inputs.nth(2).fill("10")
        inputs.nth(3).fill("2")
        page.get_by_role("button", name="保存设置").click()
        page.wait_for_timeout(250)
        page.get_by_role("button", name="开始专注（20 分钟）").click()
        page.wait_for_timeout(300)
        page.locator(".modal [data-modal-close]").click()

        # focus -> short
        expire_current_phase(page)
        meta = stored_meta(page)
        assert meta["activePomodoro"]["mode"] == "short", meta["activePomodoro"]
        assert meta["activePomodoro"]["cycleFocusCount"] == 1

        # short -> focus
        expire_current_phase(page)
        meta = stored_meta(page)
        assert meta["activePomodoro"]["mode"] == "focus"
        assert meta["activePomodoro"]["cycleFocusCount"] == 1

        # second focus -> long break after two rounds
        expire_current_phase(page)
        meta = stored_meta(page)
        assert meta["activePomodoro"]["mode"] == "long", meta["activePomodoro"]
        assert meta["activePomodoro"]["cycleFocusCount"] == 2
        page.locator(".focus-btn").click()
        page.wait_for_selector(".focus-center", timeout=5000)
        page.get_by_role("button", name="番茄钟", exact=True).click()
        assert "长休息" in page.locator(".pomodoro-phase-badge").inner_text()
        assert "下一阶段：专注" in page.locator(".pomodoro-rounds").inner_text()
        page.locator(".modal [data-modal-close]").click()

        # long -> focus with a reset cycle
        expire_current_phase(page)
        meta = stored_meta(page)
        assert meta["activePomodoro"]["mode"] == "focus"
        assert meta["activePomodoro"]["cycleFocusCount"] == 0
        assert len(meta["focusSessions"]) == 4
        assert [item["mode"] for item in reversed(meta["focusSessions"])] == ["focus", "short", "focus", "long"]

        # A reload after the transition must not duplicate records.
        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_timeout(1000)
        assert len(stored_meta(page)["focusSessions"]) == 4

        # Early finish records an incomplete focus and advances the cycle.
        page.evaluate("""() => {
          const projects = JSON.parse(localStorage.getItem('planflow-v1-projects'));
          const meta = projects.find(p => p.id === '__planflow_meta__');
          meta.planflowMeta.activePomodoro.startedAt = new Date(Date.now() - 2 * 60000).toISOString();
          localStorage.setItem('planflow-v1-projects', JSON.stringify(projects));
        }""")
        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector(".focus-btn.active", timeout=5000)
        page.locator(".focus-btn").click()
        page.wait_for_selector(".focus-center", timeout=5000)
        page.get_by_role("button", name="番茄钟", exact=True).click()
        page.get_by_role("button", name="提前结束", exact=True).click()
        page.wait_for_timeout(300)
        meta = stored_meta(page)
        assert meta["activePomodoro"]["mode"] == "short"
        assert meta["activePomodoro"]["cycleFocusCount"] == 1
        assert len(meta["focusSessions"]) == 5
        assert meta["focusSessions"][0]["completed"] is False
        assert meta["focusSessions"][0]["minutes"] >= 1

        assert page.locator(".pomodoro-notify-row").is_visible()
        assert not errors, errors
        print("PASS full pomodoro cycle, long break, dedupe and early finish")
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
                test_mobile_navigation_history_and_refresh(browser, url)
                test_mobile_viewports_and_two_column_cards(browser, url)
                test_mobile_schedule_alignment(browser, url)
                test_mobile_pomodoro_full_cycle(browser, url)
            finally:
                browser.close()
        print("ALL PHASE 10 MOBILE TESTS PASSED")
    finally:
        if proc:
            stop_process(proc)


if __name__ == "__main__":
    main()
