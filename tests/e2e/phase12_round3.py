"""Phase 12: round-3 mobile-first layout and real touch scheduling.

Touch scheduling uses Chrome DevTools Protocol touch events (touchStart /
touchMove / touchEnd) in a mobile context; it does not rely on HTML5 DnD.
"""

import copy
import json
import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))

from phase1_fixes import (  # noqa: E402
    free_port, seed_local_projects, start_vite, stop_process, wait_app, valid_project,
)
from phase4_ux import stored_task  # noqa: E402

WIDTHS = (320, 360, 375, 390, 430)


def mobile_context(browser, width=390, height=844, dpr=3):
    context = browser.new_context(viewport={"width": width, "height": height}, device_scale_factor=dpr, is_mobile=True, has_touch=True)
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    return context, page, errors


def overflow(page):
    return page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")


def column_count(page, selector):
    return page.evaluate("(sel) => getComputedStyle(document.querySelector(sel)).gridTemplateColumns.split(' ').filter(Boolean).length", selector)


def schedule_project(prefix):
    project = valid_project(prefix, "触摸拖动项目", "触摸任务 A")
    base = project["stages"][0]["tasks"][0]
    tasks = []
    for index, title in enumerate(("触摸任务 A", "触摸任务 B", "触摸任务 C")):
        task = copy.deepcopy(base)
        task["id"] = f"{prefix}-t{index}"
        task["title"] = title
        tasks.append(task)
    project["stages"][0]["tasks"] = tasks
    return project, [task["id"] for task in tasks]


def scroll_timeline_to(page, hour):
    page.evaluate("""(hour) => {
      const g = document.querySelector('.schedule-grid');
      const hh = parseFloat(getComputedStyle(g).getPropertyValue('--hour-height')) || 36;
      g.scrollTop = Math.max(0, hour * hh - g.clientHeight / 2);
    }""", hour)


def measure_target(page, hour):
    grid = page.locator(".schedule-grid").bounding_box()
    scroll = page.evaluate("() => { const g = document.querySelector('.schedule-grid'); return { top: g.scrollTop, height: g.scrollHeight } }")
    return grid["x"] + grid["width"] / 2, grid["y"] + scroll["height"] * (hour * 60) / 1440 - scroll["top"], grid, scroll


def touch_drag_element(page, context, card, hour, cancel=False):
    scroll_timeline_to(page, hour)
    card.scroll_into_view_if_needed()
    box = card.bounding_box()
    tx, ty, grid, scroll = measure_target(page, hour)
    assert grid["y"] <= ty <= grid["y"] + grid["height"], (grid, scroll, ty)
    sx, sy = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
    cdp = context.new_cdp_session(page)
    cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": sx, "y": sy}]})
    page.wait_for_timeout(340)  # P1-4.1: touch drag activates after a 280ms long press
    for step in range(1, 9):
        cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": sx + (tx - sx) * step / 8, "y": sy + (ty - sy) * step / 8}]})
        page.wait_for_timeout(35)
    if cancel:
        cdp.send("Input.dispatchTouchEvent", {"type": "touchCancel", "touchPoints": []})
    else:
        cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    page.wait_for_timeout(700)


def touch_schedule(page, context, title, hour, cancel=False):
    touch_drag_element(page, context, page.locator(".unscheduled-task", has_text=title).first, hour, cancel)


def test_touch_schedule_and_layout(browser, url):
    errors_all = []
    for width in (390, 320):
        project, task_ids = schedule_project(f"touch{width}")
        context, page, errors = mobile_context(browser, width)
        try:
            seed_local_projects(page, url, [project])
            page.goto(f"{url}/#schedule", wait_until="domcontentloaded")
            wait_app(page)
            page.locator('input[aria-label="计划日期"]').fill("2026-12-04")
            page.wait_for_timeout(220)
            if page.locator(".phone-plan-summary button").is_visible():
                page.locator(".phone-plan-summary button").click()
            page.wait_for_selector(".unscheduled-task", timeout=5000)
            geometry = page.evaluate("""() => {
              const timeline = document.querySelector('.schedule-panel').getBoundingClientRect();
              const board = document.querySelector('.unscheduled-panel').getBoundingClientRect();
              const layout = document.querySelector('.schedule-layout').getBoundingClientRect();
              const grid = document.querySelector('.schedule-grid');
              return { timelineWidth: timeline.width, timelineRight: timeline.right, timelineTop: timeline.top, boardWidth: board.width, boardLeft: board.left, boardTop: board.top, layoutWidth: layout.width, gridScroll: grid.scrollHeight, gridClient: grid.clientHeight };
            }""")
            assert geometry["boardLeft"] >= geometry["timelineRight"] - 1, geometry
            assert abs(geometry["boardTop"] - geometry["timelineTop"]) <= 2, geometry
            assert geometry["boardWidth"] > geometry["timelineWidth"], geometry
            assert 0.40 <= geometry["timelineWidth"] / geometry["layoutWidth"] <= 0.50, geometry
            assert geometry["gridScroll"] > geometry["gridClient"], geometry
            assert overflow(page) <= 1

            touch_schedule(page, context, "触摸任务 A", 9)
            saved = stored_task(page, task_ids[0])
            assert saved and saved.get("plannedStart", "").startswith("2026-12-04T09:"), saved
            assert page.locator(".schedule-block", has_text="触摸任务 A").count() == 1
            assert page.locator(".unscheduled-task", has_text="触摸任务 A").count() == 0
            assert page.locator(".task-drawer").count() == 0
            assert overflow(page) <= 1

            page.reload(wait_until="domcontentloaded")
            wait_app(page)
            page.locator('input[aria-label="计划日期"]').fill("2026-12-04")
            page.wait_for_timeout(200)
            page.wait_for_selector(".schedule-block", timeout=5000)
            assert stored_task(page, task_ids[0])["plannedStart"].startswith("2026-12-04T09:")
            assert page.locator(".schedule-block", has_text="触摸任务 A").count() == 1

            # Drag an already arranged block to a new time; duration is preserved.
            touch_drag_element(page, context, page.locator(".schedule-block", has_text="触摸任务 A").first, 13)
            moved = stored_task(page, task_ids[0])
            assert moved["plannedStart"].startswith("2026-12-04T13:"), moved
            assert moved["plannedEnd"].startswith("2026-12-04T14:"), moved
            page.reload(wait_until="domcontentloaded")
            wait_app(page)
            page.locator('input[aria-label="计划日期"]').fill("2026-12-04")
            page.wait_for_timeout(200)
            page.wait_for_selector(".schedule-block", timeout=5000)
            assert stored_task(page, task_ids[0])["plannedStart"].startswith("2026-12-04T13:")

            assert not page.locator(".unscheduled-panel").is_visible()
            page.locator(".phone-plan-summary button").click()
            touch_schedule(page, context, "触摸任务 B", 10, cancel=True)
            assert not stored_task(page, task_ids[1]).get("plannedStart")
            assert page.locator(".unscheduled-task", has_text="触摸任务 B").count() == 1

            touch_schedule(page, context, "触摸任务 C", 13)
            assert not stored_task(page, task_ids[2]).get("plannedStart")
            assert "冲突" in page.locator(".conflict-warning").first.inner_text()
            assert page.locator(".unscheduled-task", has_text="触摸任务 C").count() == 1
            assert overflow(page) <= 1
            assert not errors, (width, errors)
        finally:
            context.close()
        errors_all.extend(errors)
    assert not errors_all, errors_all
    print("PASS real touch scheduling at 390/320: drag, cancel, conflict, refresh and side-by-side layout")


def test_mobile_round3_ui(browser, url):
    context, page, errors = mobile_context(browser, 390)
    try:
        project = valid_project("r3-ui", "移动端体验项目", "耗时任务")
        task = project["stages"][0]["tasks"][0]
        task["estimatedHours"] = 20
        task["actualHours"] = 0.009000000000000001
        task["manualActualHours"] = 0.009000000000000001
        seed_local_projects(page, url, [project])

        # Single-row header with an inline search field.
        header = page.evaluate("() => { const h = document.querySelector('.topbar').getBoundingClientRect(); const s = document.querySelector('.global-search input').getBoundingClientRect(); return { h: h.height, searchTop: s.top, searchHeight: s.height } }")
        assert header["h"] <= 60, header
        search_input = page.locator(".global-search input")
        assert search_input.is_visible()
        search_input.fill("测试")
        assert page.locator(".search-clear").is_visible()
        page.locator(".search-clear").click()
        assert search_input.input_value() == ""
        assert page.locator(".mobile-page-title").count() == 0

        # My page: one module per row.
        page.goto(f"{url}/#more", wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector(".mobile-more-grid")
        assert column_count(page, ".mobile-more-grid") == 1
        assert page.locator(".mobile-more-grid > button").first.bounding_box()["width"] > 300

        # Templates: 2 columns, title + description + apply, menu actions.
        page.goto(f"{url}/#templates", wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector(".template-card")
        cards = page.locator(".template-card")
        boxes = [cards.nth(i).bounding_box() for i in range(4)]
        assert abs(boxes[0]["y"] - boxes[1]["y"]) <= 2
        assert boxes[2]["y"] > boxes[0]["y"]
        assert page.locator(".template-card > p").first.is_visible()
        assert not page.locator(".template-card .template-meta").first.is_visible()
        cards.first.locator(".template-menu-btn").click()
        assert cards.first.get_by_role("button", name="预览", exact=True).is_visible()
        cards.first.get_by_role("button", name="预览", exact=True).click()
        page.wait_for_selector(".modal", timeout=5000)
        page.locator(".modal [data-modal-close]").click()

        # Stats: 2x2 on mobile, formatted hours.
        page.goto(f"{url}/#stats", wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector(".stats-grid")
        assert column_count(page, ".stats-grid") == 2
        stats_text = page.locator(".stats-grid").inner_text()
        assert "0.009000000000000001" not in stats_text, stats_text
        assert "20 / 0.01" in stats_text, stats_text
        page.set_viewport_size({"width": 320, "height": 844})
        page.wait_for_timeout(200)
        assert column_count(page, ".stats-grid") == 2
        assert overflow(page) <= 1
        page.set_viewport_size({"width": 390, "height": 844})

        # Settings storage cards: four-up on 390.
        page.goto(f"{url}/#settings", wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector('[data-storage="panel"]')
        assert column_count(page, ".storage-cards") == 4
        assert overflow(page) <= 1

        # Check-in card: no direct "记录" button, menu has detail/edit/delete.
        page.goto(f"{url}/#checkin", wait_until="domcontentloaded")
        wait_app(page)
        page.locator(".page-actions").get_by_role("button", name="新建常驻任务").click()
        page.wait_for_selector(".checkin-form")
        page.locator(".checkin-form input").first.fill("菜单打卡")
        page.get_by_role("button", name="创建任务").click()
        page.wait_for_timeout(300)
        card = page.locator(".checkin-card", has_text="菜单打卡")
        assert card.count() == 1
        assert card.get_by_role("button", name="记录", exact=True).count() == 0
        assert "同一天可重复打卡" not in card.inner_text()
        card.locator(".checkin-menu-btn").click()
        menu = card.locator(".checkin-menu")
        assert menu.is_visible()
        menu_box = menu.bounding_box()
        card_box = card.bounding_box()
        assert menu_box["x"] >= card_box["x"] and menu_box["x"] + menu_box["width"] <= card_box["x"] + card_box["width"] + 1, (card_box, menu_box)
        menu.get_by_role("button", name="记录详情", exact=True).click()
        page.wait_for_selector(".checkin-detail")
        page.locator(".checkin-detail").get_by_role("button", name="关闭").click()
        card.locator(".checkin-menu-btn").click()
        card.get_by_role("button", name="编辑", exact=True).click()
        page.wait_for_selector(".checkin-form")
        page.locator(".modal [data-modal-close]").click()
        card.locator(".checkin-menu-btn").click()
        card.get_by_role("button", name="删除", exact=True).click()
        page.wait_for_selector(".modal")
        page.locator(".modal").get_by_role("button", name="删除常驻任务", exact=True).click()
        page.wait_for_timeout(300)
        assert page.locator(".checkin-card", has_text="菜单打卡").count() == 0

        # Project detail: edit in menu and add stage below the list.
        page.goto(f"{url}/#projects", wait_until="domcontentloaded")
        wait_app(page)
        assert not page.locator(".project-edit-btn").is_visible()
        assert not page.locator(".project-add-stage-btn").is_visible()
        assert page.locator(".stage-list + .phone-stage").is_visible()
        assert not page.locator(".task-filters").is_visible()
        assert not page.locator(".toolbar-actions > button.secondary-btn").is_visible()
        page.locator(".project-more-btn").click()
        menu = page.locator(".project-menu")
        text = menu.inner_text()
        for label in ("编辑项目", "置顶项目", "复制项目", "保存为模板", "归档项目", "删除项目"):
            assert label in text, text
        page.locator(".project-more-btn").click()

        # Data management: compact status, one visible back, filters <=2 per row.
        page.goto(f"{url}/#data-management", wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector('[data-page="data-management"]')
        assert page.locator(".data-status-card").count() == 0
        assert page.locator(".data-status-line").is_visible()
        visible_back = page.evaluate("[...document.querySelectorAll('button')].filter(b => (b.getAttribute('aria-label')||'').includes('返回') && b.getBoundingClientRect().width > 0).length")
        assert visible_back == 1
        page.locator('button[data-data-tab="history"]').click()
        page.wait_for_selector('[data-data-panel="history"]')
        rows = page.evaluate("""() => {
          const labels = [...document.querySelectorAll('[data-data-panel="history"] .data-filters label')];
          const counts = {};
          labels.forEach(label => { const y = Math.round(label.getBoundingClientRect().y); counts[y] = (counts[y] || 0) + 1 });
          return Object.values(counts);
        }""")
        assert max(rows) <= 2, rows
        assert page.locator(".data-selection-bar").evaluate("el => getComputedStyle(el).backgroundColor") in ("rgba(0, 0, 0, 0)", "transparent")
        assert overflow(page) <= 1

        # Review history: full-width search + at most two filters per row.
        page.goto(f"{url}/#stats", wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector(".review-form")
        page.locator(".review-form textarea").first.fill("第一周复盘")
        page.locator(".review-form-actions").get_by_role("button", name="保存", exact=True).click()
        page.wait_for_timeout(250)
        page.locator(".review-form textarea").first.fill("第二周复盘")
        page.locator(".review-form-actions").get_by_role("button", name="保存", exact=True).click()
        page.wait_for_timeout(250)
        page.goto(f"{url}/#reviews", wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector(".review-history-panel")
        search = page.locator(".review-search input")
        assert search.is_visible()
        search_box = page.locator(".review-search").bounding_box()
        panel_box = page.locator(".review-history-panel").bounding_box()
        assert search_box["width"] > panel_box["width"] - 40
        rows = page.evaluate("""() => {
          const labels = [...document.querySelectorAll('.review-filters > label')];
          const counts = {};
          labels.forEach(label => { const y = Math.round(label.getBoundingClientRect().y); counts[y] = (counts[y] || 0) + 1 });
          return Object.values(counts);
        }""")
        assert sorted(rows) == [1, 3], rows
        search.fill("第一周")
        page.wait_for_timeout(150)
        assert page.locator(".review-history-list article").count() == 1
        assert overflow(page) <= 1

        # Narrow header and filter check at every required width.
        for width in (320, 360, 361, 375, 430):
            page.set_viewport_size({"width": width, "height": 844})
            page.goto(url, wait_until="domcontentloaded")
            wait_app(page)
            header_height = page.evaluate("() => document.querySelector('.topbar').getBoundingClientRect().height")
            assert header_height <= 60, (width, header_height)
            assert page.locator(".global-search input").is_visible(), width
            assert overflow(page) <= 1, (width, "header")
            page.goto(f"{url}/#data-management", wait_until="domcontentloaded")
            wait_app(page)
            page.locator('button[data-data-tab="history"]').click()
            page.wait_for_selector('[data-data-panel="history"]')
            data_rows = page.evaluate("""() => {
              const labels = [...document.querySelectorAll('[data-data-panel="history"] .data-filters label')];
              const counts = {};
              labels.forEach(label => { const y = Math.round(label.getBoundingClientRect().y); counts[y] = (counts[y] || 0) + 1 });
              return Object.values(counts);
            }""")
            assert max(data_rows) <= 2, (width, data_rows)
            assert overflow(page) <= 1, (width, "data")
            page.goto(f"{url}/#reviews", wait_until="domcontentloaded")
            wait_app(page)
            review_rows = page.evaluate("""() => {
              const labels = [...document.querySelectorAll('.review-filters > label')];
              const counts = {};
              labels.forEach(label => { const y = Math.round(label.getBoundingClientRect().y); counts[y] = (counts[y] || 0) + 1 });
              return Object.values(counts);
            }""")
            assert sorted(review_rows) == [1, 3], (width, review_rows)
            assert overflow(page) <= 1, (width, "reviews")

        assert not errors, errors
        print("PASS round-3 mobile UI: header, My, templates, stats, settings, check-in, project, data, reviews")
    finally:
        context.close()


def test_desktop_round3(browser, url):
    errors = []
    for width in (1280, 1440):
        context = browser.new_context(viewport={"width": width, "height": 1000})
        page = context.new_page()
        page.on("pageerror", lambda error: errors.append(str(error)))
        try:
            page.goto(url, wait_until="domcontentloaded")
            wait_app(page)
            page.goto(f"{url}/#templates", wait_until="domcontentloaded")
            wait_app(page)
            page.wait_for_selector(".template-card")
            assert page.locator(".topbar .global-search input").is_visible()
            page.goto(f"{url}/#settings", wait_until="domcontentloaded")
            wait_app(page)
            page.wait_for_selector('[data-storage="panel"]')
            data = page.evaluate("""() => {
              const cards = [...document.querySelectorAll('.storage-card')];
              const rows = {};
              cards.forEach(card => { const y = Math.round(card.getBoundingClientRect().y); rows[y] = (rows[y] || 0) + 1 });
              return { rows: Object.values(rows), overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
            }""")
            assert data["overflow"] <= 1
            assert max(data["rows"]) <= 7 and min(data["rows"]) >= 4, (width, data["rows"])
            page.goto(f"{url}/#schedule", wait_until="domcontentloaded")
            wait_app(page)
            page.wait_for_selector(".schedule-layout")
            layout = page.evaluate("() => { const t = document.querySelector('.schedule-panel').getBoundingClientRect(); const b = document.querySelector('.unscheduled-panel').getBoundingClientRect(); return { t: t.width, b: b.width, sameRow: Math.abs(t.top - b.top) <= 2 } }")
            assert layout["sameRow"] and layout["t"] > layout["b"], layout
            assert overflow(page) <= 1
        finally:
            context.close()
    assert not errors, errors
    print("PASS desktop 1280/1440 keeps wide timeline + right board and storage grid")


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
                test_touch_schedule_and_layout(browser, url)
                test_mobile_round3_ui(browser, url)
                test_desktop_round3(browser, url)
            finally:
                browser.close()
        print("ALL PHASE 12 ROUND-3 TESTS PASSED")
    finally:
        if proc:
            stop_process(proc)


if __name__ == "__main__":
    main()
