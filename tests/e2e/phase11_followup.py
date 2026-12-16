"""Phase 11: follow-up mobile/desktop layout verification.

Focuses on real rendered results: search input, My page contents, template
two-column cards, inline settings actions, data-management header, pomodoro
settings entry, completed-task filtering in the quadrant, project detail
footer, side-by-side daily schedule, and desktop storage-card rows.
"""

import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))

from phase1_fixes import (  # noqa: E402
    free_port, seed_local_projects, start_vite, stop_process, wait_app,
)
from phase4_ux import custom_project  # noqa: E402

WIDTHS = (320, 360, 375, 390, 430)
CHECK_PAGES = ("home", "calendar", "schedule", "checkin", "templates", "settings", "data-management", "more")


def mobile_context(browser, width=390, height=844, dpr=3):
    context = browser.new_context(viewport={"width": width, "height": height}, device_scale_factor=dpr, is_mobile=True, has_touch=True)
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    return context, page, errors


def overflow(page):
    return page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")


def seed_project(page, url):
    project = custom_project("followup")
    project["stages"][0]["tasks"][0]["status"] = "done"
    project["stages"][0]["tasks"][0]["completedAt"] = "2026-12-03"
    todo = project["stages"][1]["tasks"][0]
    todo["status"] = "todo"
    todo["plannedStart"] = "2026-12-04T09:00"
    todo["plannedEnd"] = "2026-12-04T10:30"
    extra = json.loads(json.dumps(project["stages"][0]["tasks"][0]))
    extra["id"] = "followup-extra"
    extra["title"] = "未安排任务"
    extra["status"] = "todo"
    extra.pop("completedAt", None)
    project["stages"][0]["tasks"].append(extra)
    seed_local_projects(page, url, [project])


def test_mobile_followup_layout(browser, url):
    context, page, errors = mobile_context(browser)
    try:
        page.goto(url, wait_until="domcontentloaded")
        seed_project(page, url)
        wait_app(page)

        # Search is a real input, not a modal trigger.
        search = page.locator(".global-search input")
        assert search.is_visible()
        assert search.bounding_box()["width"] > 140
        search.fill("Gantt")
        page.wait_for_selector(".search-results", timeout=5000)
        assert "Gantt" in page.locator(".search-results").inner_text()
        assert page.get_by_role("dialog").count() == 0
        search.fill("")
        page.wait_for_timeout(150)

        # My page: no timer/new-project shortcuts and no explanatory note.
        page.goto(f"{url}/#more", wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector(".mobile-more-grid", timeout=5000)
        assert page.locator(".mobile-more-quick").count() == 0
        assert page.locator(".mobile-more-note").count() == 0
        assert "移动端说明" not in page.locator("body").inner_text()
        assert page.evaluate("getComputedStyle(document.querySelector('.mobile-more-grid')).gridTemplateColumns.split(' ').length") == 1
        assert page.locator('.mobile-more-grid > button').first.bounding_box()['width'] > 250

        # Templates: exactly two cards per row, long descriptions hidden.
        page.goto(f"{url}/#templates", wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector(".template-card", timeout=5000)
        cards = page.locator(".template-card")
        assert cards.count() >= 4
        boxes = [cards.nth(i).bounding_box() for i in range(4)]
        assert abs(boxes[0]["y"] - boxes[1]["y"]) <= 2, boxes
        assert boxes[2]["y"] > boxes[0]["y"]
        assert abs(boxes[0]["width"] - boxes[1]["width"]) <= 1
        assert page.locator(".template-card > p").first.is_visible() is True
        assert not page.locator(".template-card .template-meta").first.is_visible()
        assert page.locator(".template-card .template-actions").first.is_visible()
        assert page.locator(".template-card .template-menu-btn").first.is_visible()
        assert overflow(page) <= 1

        # Settings: action controls share the row with their description.
        page.goto(f"{url}/#settings", wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector('[data-storage="panel"]', timeout=8000)
        rows = page.locator(".settings-panel .setting-row")
        checked = 0
        for index in range(rows.count()):
            row = rows.nth(index)
            action = row.locator("button, .file-button, span.status-pill").first
            if action.count() == 0:
                continue
            row_box = row.bounding_box()
            action_box = action.bounding_box()
            assert action_box["y"] >= row_box["y"] - 1
            assert action_box["y"] + action_box["height"] <= row_box["y"] + row_box["height"] + 1
            checked += 1
        assert checked >= 4
        assert overflow(page) <= 1

        # Data management: topbar is the only back entry; duplicate heading hidden.
        page.goto(f"{url}/#data-management", wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector('[data-page="data-management"]', timeout=8000)
        assert page.locator(".data-page-heading").is_visible() is True
        assert page.locator(".data-page-heading h1").inner_text() == "数据管理"
        assert page.locator(".data-page-heading .page-actions").is_visible() is False
        assert page.get_by_role("button", name="返回设置").is_visible() is False
        visible_back = page.evaluate("[...document.querySelectorAll('button')].filter(b => (b.getAttribute('aria-label')||'').includes('返回') && b.getBoundingClientRect().width > 0).length")
        assert visible_back == 1, visible_back
        assert overflow(page) <= 1

        # Quadrant excludes completed tasks.
        page.goto(f"{url}/#calendar", wait_until="domcontentloaded")
        wait_app(page)
        page.locator(".calendar-tabs").get_by_role("button", name="四象限").click()
        page.wait_for_selector(".quadrant-panel", timeout=5000)
        assert page.locator(".quadrant-task.done").count() == 0
        assert "Gantt 任务 A" not in page.locator(".quadrant-panel").inner_text()
        assert "Gantt 任务 B" in page.locator(".quadrant-panel").inner_text()

        # Project detail bottom has no duplicate "新建" entry.
        page.goto(f"{url}/#projects", wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector(".all-projects-strip", timeout=5000)
        strip = page.locator(".all-projects-strip")
        assert "新建" not in strip.inner_text()
        assert strip.locator(".primary-btn").count() == 0

        # Pomodoro: timer first, settings hidden until explicitly opened.
        page.goto(f"{url}/#home", wait_until="domcontentloaded")
        wait_app(page)
        page.locator(".focus-btn").click()
        page.wait_for_selector(".focus-center")
        page.get_by_role("button", name="番茄钟", exact=True).click()
        assert page.locator(".pomodoro-settings").count() == 0
        assert page.get_by_role("button", name="开始专注（25 分钟）").is_visible()
        page.get_by_role("button", name="番茄钟设置").click()
        assert page.locator(".pomodoro-settings").is_visible()
        page.get_by_role("button", name="收起设置").click()
        assert page.locator(".pomodoro-settings").count() == 0
        page.locator(".modal [data-modal-close]").click()

        # Daily plan: labels stay on the left, blocks on the right, aligned.
        page.goto(f"{url}/#schedule", wait_until="domcontentloaded")
        wait_app(page)
        page.locator('input[aria-label="计划日期"]').fill("2026-12-04")
        page.wait_for_timeout(250)
        page.wait_for_selector(".schedule-block", timeout=5000)
        assert not page.locator(".unscheduled-panel").is_visible()
        page.locator(".phone-plan-summary button").click()
        geometry = page.evaluate("""() => {
          const label = document.querySelector('.schedule-hour-label').getBoundingClientRect();
          const blocks = document.querySelector('.schedule-blocks').getBoundingClientRect();
          const block = document.querySelector('.schedule-block').getBoundingClientRect();
          const hour = document.querySelectorAll('.schedule-hour')[9].getBoundingClientRect();
          const timeline = document.querySelector('.schedule-panel').getBoundingClientRect();
          const board = document.querySelector('.unscheduled-panel').getBoundingClientRect();
          const layout = document.querySelector('.schedule-layout').getBoundingClientRect();
          return { labelLeft: label.left, labelRight: label.right, blocksLeft: blocks.left, blockLeft: block.left, blockTop: block.top, hourTop: hour.top, blockWidth: block.width, blocksWidth: blocks.width, timelineWidth: timeline.width, boardWidth: board.width, boardLeft: board.left, timelineRight: timeline.right, boardTop: board.top, timelineTop: timeline.top, ratio: timeline.width / layout.width };
        }""")
        assert geometry["blocksLeft"] >= geometry["labelRight"] - 1, geometry
        assert geometry["blockLeft"] >= geometry["blocksLeft"] - 1, geometry
        assert geometry["blockWidth"] > 40, geometry
        assert geometry["blocksWidth"] > 55, geometry
        assert abs(geometry["blockTop"] - geometry["hourTop"]) <= 2, geometry
        assert geometry["boardLeft"] >= geometry["timelineRight"] - 1, geometry
        assert abs(geometry["boardTop"] - geometry["timelineTop"]) <= 2, geometry
        assert geometry["boardWidth"] > geometry["timelineWidth"], geometry
        assert 0.40 <= geometry["ratio"] <= 0.50, geometry
        assert overflow(page) <= 1

        assert not errors, errors
        print("PASS follow-up mobile layout: search, My, templates, settings, data, quadrant, pomodoro, schedule")
    finally:
        context.close()


def test_mobile_widths_and_ace_viewport(browser, url):
    errors_all = []
    widths = [(w, 844, 3, f"w{w}") for w in WIDTHS] + [(361, 794, 3.5, "ace5pro")]
    for width, height, dpr, label in widths:
        context, page, errors = mobile_context(browser, width, height, dpr)
        try:
            page.goto(url, wait_until="domcontentloaded")
            wait_app(page)
            seed_project(page, url)
            assert page.evaluate("document.querySelector('meta[name=viewport]').content").find("viewport-fit=cover") >= 0, label
            for key in CHECK_PAGES:
                page.goto(f"{url}/#{key}", wait_until="domcontentloaded")
                wait_app(page)
                page.wait_for_timeout(180)
                assert overflow(page) <= 1, (label, key, overflow(page))
            assert page.locator(".global-search input").is_visible(), label
            assert page.locator(".mobile-bottom-nav").count() in (0, 1), label
            # Search results and the pomodoro settings sheet must stay inside
            # the viewport even at 320px / Ace 5 Pro width.
            page.goto(url, wait_until="domcontentloaded")
            wait_app(page)
            page.locator(".global-search input").fill("Gantt")
            page.wait_for_selector(".search-results", timeout=5000)
            result_box = page.locator(".search-results").bounding_box()
            assert result_box["x"] >= 0 and result_box["x"] + result_box["width"] <= width + 1, (label, result_box)
            assert overflow(page) <= 1, (label, "search", overflow(page))
            page.locator(".global-search input").fill("")
            page.locator(".focus-btn").click()
            page.wait_for_selector(".focus-center")
            page.get_by_role("button", name="番茄钟", exact=True).click()
            page.get_by_role("button", name="番茄钟设置").click()
            settings_box = page.locator(".pomodoro-settings").bounding_box()
            assert settings_box["x"] >= 0 and settings_box["x"] + settings_box["width"] <= width + 1, (label, settings_box)
            assert overflow(page) <= 1, (label, "pomodoro", overflow(page))
            page.locator(".modal [data-modal-close]").click()

            # Clicking a mobile pending task opens exact scheduling directly.
            page.goto(f"{url}/#schedule", wait_until="domcontentloaded")
            wait_app(page)
            if page.locator(".phone-plan-summary button").is_visible():
                page.locator(".phone-plan-summary button").click()
            first_task = page.locator(".unscheduled-task").first
            assert first_task.locator(".schedule-task-menu-btn").count() == 0
            first_task.click()
            page.wait_for_selector(".modal", timeout=5000)
            assert "安排任务时间段" in page.locator(".modal").inner_text()
            assert page.locator(".modal").evaluate("el => el.scrollWidth - el.clientWidth") <= 1, (label, "schedule modal")
            assert overflow(page) <= 1, (label, "schedule modal page")
            page.locator(".modal [data-modal-close]").click()

            # Task edit form.
            page.goto(f"{url}/#projects", wait_until="domcontentloaded")
            wait_app(page)
            page.locator(".stage-toggle").first.click()
            page.locator(".stage-task-main").first.click()
            page.wait_for_selector(".task-drawer", timeout=5000)
            page.locator('.task-drawer button[aria-label="编辑任务"]').click()
            page.wait_for_selector(".task-form", timeout=5000)
            assert page.locator(".task-form").evaluate("el => el.scrollWidth - el.clientWidth") <= 1, (label, "task form")
            assert overflow(page) <= 1, (label, "task form page")
            page.locator(".modal [data-modal-close]").click()
            assert not errors, (label, errors)
            errors_all.extend(errors)
        finally:
            context.close()
    assert not errors_all, errors_all
    print("PASS 320/360/375/390/430 and 1+ Ace 5 Pro (361x794 @3.5, viewport-fit=cover) have no overflow")


def test_desktop_storage_grid(browser, url):
    errors = []
    for width in (1280, 1440):
        context = browser.new_context(viewport={"width": width, "height": 1000})
        page = context.new_page()
        page.on("pageerror", lambda error: errors.append(str(error)))
        try:
            page.goto(url, wait_until="domcontentloaded")
            seed_project(page, url)
            page.goto(f"{url}/#settings", wait_until="domcontentloaded")
            wait_app(page)
            page.wait_for_selector('[data-storage="panel"]', timeout=8000)
            data = page.evaluate("""() => {
              const cards = [...document.querySelectorAll('.storage-card')].map(card => { const r = card.getBoundingClientRect(); return { y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } });
              const rows = {};
              for (const card of cards) rows[card.y] = (rows[card.y] || 0) + 1;
              return { cards, rows, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
            }""")
            assert data["overflow"] <= 1, (width, data["overflow"])
            counts = sorted(data["rows"].values(), reverse=True)
            assert counts[0] <= 7, (width, counts)
            assert counts[-1] >= 4, (width, counts)
            assert all(card["w"] >= 100 for card in data["cards"]), (width, data["cards"])
            assert all(abs(card["h"] - 59) <= 2 for card in data["cards"]), (width, data["cards"])
            assert page.locator(".mobile-bottom-nav").is_visible() is False
            assert page.locator(".mobile-page-title").is_visible() is False
        finally:
            context.close()
    assert not errors, errors
    print("PASS desktop 1280/1440 storage cards keep compact size with balanced 7+4 rows")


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
                test_mobile_followup_layout(browser, url)
                test_mobile_widths_and_ace_viewport(browser, url)
                test_desktop_storage_grid(browser, url)
            finally:
                browser.close()
        print("ALL PHASE 11 FOLLOW-UP TESTS PASSED")
    finally:
        if proc:
            stop_process(proc)


if __name__ == "__main__":
    main()
