"""Phase 14: desktop-only restoration for templates, check-in and review history.

Mobile (<=767px) keeps the current round-3/4 layouts. Desktop checks exercise
the visible operations instead of relying on CSS assertions alone.
"""

import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))

from phase1_fixes import (  # noqa: E402
    free_port,
    seed_local_projects,
    start_vite,
    stop_process,
    valid_project,
    wait_app,
)

WIDTHS = (320, 360, 375, 390, 430)


def mobile_context(browser, width, height):
    context = browser.new_context(
        viewport={"width": width, "height": height},
        device_scale_factor=3,
        is_mobile=True,
        has_touch=True,
    )
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    return context, page, errors


def overflow(page):
    return page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")


def plan_meta(checkin_count=5, review_count=3):
    tasks = []
    records = []
    for index in range(checkin_count):
        task_id = f"checkin-{index}"
        tasks.append({
            "id": task_id,
            "title": f"桌面习惯 {index + 1}",
            "description": "测试常驻任务",
            "startDate": "2026-12-01",
            "endDate": "2026-12-31" if index else "2026-11-30",
            "createdAt": "2026-12-01T08:00:00.000Z",
        })
        records.append({
            "id": f"record-{index}",
            "taskId": task_id,
            "date": "2026-12-04",
            "checkedAt": "2026-12-04T09:00:00.000Z",
        })
    reviews = []
    for index in range(review_count):
        reviews.append({
            "id": f"review-{index}",
            "weekStart": f"2026-11-{24 + index:02d}",
            "done": f"第{index + 1}周复盘内容",
            "unfinished": "",
            "reasons": "",
            "next": "",
            "createdAt": f"2026-11-{24 + index:02d}T10:00:00.000Z",
            "updatedAt": f"2026-11-{24 + index:02d}T10:00:00.000Z",
        })
    return {
        "id": "__planflow_meta__",
        "title": "PlanFlow 计划数据",
        "description": "周复盘、计时与专注记录（系统保留）",
        "category": "系统",
        "color": "#6d75df",
        "priority": "low",
        "status": "archived",
        "startDate": "",
        "endDate": "",
        "stages": [],
        "isSystem": True,
        "isTemplate": False,
        "isDemo": False,
        "planflowMeta": {
            "schemaVersion": 1,
            "reviews": reviews,
            "timeEntries": [],
            "focusSessions": [],
            "activeTimer": None,
            "activePomodoro": None,
            "pomodoroSettings": {"focusMinutes": 25, "shortBreakMinutes": 5, "longBreakMinutes": 15, "longBreakEvery": 4},
            "checkinTasks": tasks,
            "checkinRecords": records,
        },
    }


def seed_round5(page, url, prefix="r5"):
    project = valid_project(prefix, "第五轮布局项目")
    seed_local_projects(page, url, [project, plan_meta()])


def filter_metrics(page):
    return page.evaluate("""() => {
      const rect = el => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, top: r.top, bottom: r.bottom, right: r.right, width: r.width, height: r.height }; };
      const panel = document.querySelector('.review-history-panel');
      const filters = document.querySelector('.review-filters');
      const search = document.querySelector('.review-filters .review-search');
      const labels = [...document.querySelectorAll('.review-filters > label')];
      const clear = document.querySelector('.review-clear');
      return {
        panel: rect(panel),
        filters: rect(filters),
        search: rect(search),
        controls: labels.map(rect),
        clear: clear ? rect(clear) : null,
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      };
    }""")


def test_templates_desktop(browser, url):
    errors = []
    for width in (1280, 1440):
        context = browser.new_context(viewport={"width": width, "height": 900})
        page = context.new_page()
        page.on("pageerror", lambda error: errors.append(str(error)))
        try:
            seed_round5(page, url, f"r5-tpl-{width}")
            page.goto(f"{url}/#templates", wait_until="domcontentloaded")
            wait_app(page)
            page.wait_for_selector(".template-card", timeout=5000)
            cards = page.locator(".template-card")
            assert cards.count() >= 3
            meta = cards.first.locator(".template-meta")
            assert meta.is_visible()
            text = meta.inner_text()
            assert "任务" in text and len([line for line in text.splitlines() if line.strip()]) >= 3, text
            assert cards.first.locator(":scope > p").is_visible()
            assert cards.first.locator(".template-menu-btn").is_visible()
            assert cards.first.locator(".template-actions .primary-btn").is_visible()
            cols = page.locator(".template-section .project-grid").first.evaluate("el => getComputedStyle(el).gridTemplateColumns.split(' ').filter(Boolean).length")
            assert cols == 3, (width, cols)
            cards.first.locator(".template-menu-btn").click()
            cards.first.get_by_role("button", name="预览", exact=True).click()
            page.wait_for_selector(".modal", timeout=3000)
            assert page.locator(".template-preview").is_visible()
            page.locator(".modal [data-modal-close]").click()
            page.wait_for_selector(".modal", state="detached", timeout=3000)
            assert overflow(page) <= 1, (width, overflow(page))
            assert not errors, errors
        finally:
            context.close()
    print("PASS desktop templates 1280/1440: stage details visible, current menu still works")


def test_templates_mobile(browser, url):
    errors_all = []
    for width in WIDTHS:
        height = 568 if width == 320 else 844
        context, page, errors = mobile_context(browser, width, height)
        try:
            seed_round5(page, url, f"r5-tpl-m{width}")
            page.goto(f"{url}/#templates", wait_until="domcontentloaded")
            wait_app(page)
            page.wait_for_selector(".template-card", timeout=5000)
            assert not page.locator(".template-card .template-meta").first.is_visible()
            cols = page.locator(".template-section .project-grid").first.evaluate("el => getComputedStyle(el).gridTemplateColumns.split(' ').filter(Boolean).length")
            assert cols == 2, (width, cols)
            card = page.locator(".template-card").first
            assert card.locator(".template-menu-btn").is_visible()
            card.locator(".template-menu-btn").click()
            card.get_by_role("button", name="预览", exact=True).click()
            page.wait_for_selector(".modal", timeout=3000)
            page.locator(".modal [data-modal-close]").click()
            assert overflow(page) <= 1, (width, overflow(page))
            assert not errors, (width, errors)
        finally:
            context.close()
        errors_all.extend(errors)
    assert not errors_all, errors_all
    print("PASS mobile templates 320/360/375/390/430: meta hidden, two columns and menu unchanged")


def test_checkin_desktop(browser, url):
    errors = []
    for width in (1280, 1440):
        context = browser.new_context(viewport={"width": width, "height": 900})
        page = context.new_page()
        page.on("pageerror", lambda error: errors.append(str(error)))
        try:
            seed_round5(page, url, f"r5-check-{width}")
            page.goto(f"{url}/#checkin", wait_until="domcontentloaded")
            wait_app(page)
            page.wait_for_selector(".checkin-card", timeout=5000)
            cards = page.locator(".checkin-card")
            assert cards.count() == 5
            metrics = page.evaluate("""() => {
              const grid = document.querySelector('.checkin-card-grid');
              const cards = [...document.querySelectorAll('.checkin-card')];
              return {
                cols: getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length,
                cards: cards.map(card => {
                  const r = card.getBoundingClientRect();
                  const s = getComputedStyle(card);
                  const title = card.querySelector('.checkin-card-title').getBoundingClientRect();
                  const count = card.querySelector('.checkin-count').getBoundingClientRect();
                  const actions = card.querySelector('.checkin-card-actions').getBoundingClientRect();
                  const icon = card.querySelector('.checkin-card-icon').getBoundingClientRect();
                  const number = card.querySelector('.checkin-count-number');
                  const h3 = card.querySelector('.checkin-card-title h3');
                  const h3Rect = h3.getBoundingClientRect();
                  const menu = card.querySelector('.checkin-menu-btn');
                  const button = card.querySelector('.checkin-card-actions .primary-btn');
                  return {
                    width: r.width, height: r.height, padding: s.padding, scroll: card.scrollHeight, client: card.clientHeight,
                    menu: !!menu?.offsetParent, menuWidth: menu.getBoundingClientRect().width,
                    countFont: getComputedStyle(number).fontSize, countLine: getComputedStyle(number).lineHeight,
                    titleFont: getComputedStyle(h3).fontSize, titleLine: getComputedStyle(h3).lineHeight,
                    buttonHeight: button.getBoundingClientRect().height, buttonFont: getComputedStyle(button).fontSize,
                    noteCount: card.querySelectorAll('.checkin-card-note').length,
                    gapTitleCount: count.top - title.bottom, gapCountActions: actions.top - count.bottom,
                    titleOffset: title.top - r.top, visualTitleOffset: Math.min(icon.top, h3Rect.top) - r.top,
                    titleNumberGap: count.top - Math.max(icon.bottom, h3Rect.bottom),
                    menuOffset: menu.getBoundingClientRect().top - r.top,
                    buttonBottomGap: r.bottom - actions.bottom,
                  };
                }),
              };
            }""")
            assert metrics["cols"] == (4 if width == 1280 else 5), (width, metrics)
            measured = []
            for card in metrics["cards"]:
                ratio = card["width"] / card["height"]
                assert abs(card["width"] - card["height"]) <= 1, (width, card)
                assert 0.98 <= ratio <= 1.02, (width, card)
                assert card["padding"] == "12px 14px 11px", (width, card)
                assert card["countFont"] == "46px" and card["countLine"] == "46px", (width, card)
                assert card["titleFont"] == "14px" and card["titleLine"] == "18.75px", (width, card)
                assert card["menuWidth"] == 30, (width, card)
                assert card["buttonHeight"] == 36 and card["buttonFont"] == "12px", (width, card)
                assert card["noteCount"] == 0, (width, card)
                assert card["gapTitleCount"] >= -0.5 and card["gapCountActions"] >= -0.5, (width, card)
                assert card["titleOffset"] == 13 and card["buttonBottomGap"] == 12, (width, card)
                assert card["visualTitleOffset"] == 13 and card["menuOffset"] == 11, (width, card)
                assert card["titleNumberGap"] >= -0.5, (width, card)
                assert card["scroll"] <= card["client"] + 1, (width, card)
                assert card["menu"]
                measured.append((card["width"], card["height"], ratio))
            print(f"CHECKIN desktop {width}px:", measured)
            first = cards.first
            first.locator(".checkin-menu-btn").click()
            first.get_by_role("button", name="记录详情", exact=True).click()
            page.wait_for_selector(".checkin-detail", timeout=3000)
            detail_text = page.locator(".checkin-detail-meta").inner_text()
            assert "2026-12-01" in detail_text and "2026-11-30" in detail_text, detail_text
            page.locator(".checkin-detail").get_by_role("button", name="关闭").click()
            page.wait_for_selector(".checkin-detail", state="detached", timeout=3000)
            assert overflow(page) <= 1, (width, overflow(page))
            assert not errors, errors
        finally:
            context.close()
    print("PASS desktop check-in 1280/1440: square card geometry with 14px titles and current menu")


def test_checkin_mobile(browser, url):
    errors_all = []
    for width in WIDTHS:
        height = 568 if width == 320 else 844
        context, page, errors = mobile_context(browser, width, height)
        try:
            seed_round5(page, url, f"r5-check-m{width}")
            page.goto(f"{url}/#checkin", wait_until="domcontentloaded")
            wait_app(page)
            page.wait_for_selector(".checkin-card", timeout=5000)
            metrics = page.evaluate("""() => {
              const grid = document.querySelector('.checkin-card-grid');
              const cards = [...document.querySelectorAll('.checkin-card')];
              return {
                cols: getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length,
                cards: cards.map(card => {
                  const r = card.getBoundingClientRect();
                  const s = getComputedStyle(card);
                  const title = card.querySelector('.checkin-card-title').getBoundingClientRect();
                  const count = card.querySelector('.checkin-count').getBoundingClientRect();
                  const actions = card.querySelector('.checkin-card-actions').getBoundingClientRect();
                  const icon = card.querySelector('.checkin-card-icon').getBoundingClientRect();
                  const number = card.querySelector('.checkin-count-number');
                  const h3 = card.querySelector('.checkin-card-title h3');
                  const h3Rect = h3.getBoundingClientRect();
                  const label = card.querySelector('.checkin-count > span');
                  const menu = card.querySelector('.checkin-menu-btn');
                  const button = card.querySelector('.checkin-card-actions .primary-btn');
                  return {
                    width: r.width, height: r.height, padding: s.padding, scroll: card.scrollHeight, client: card.clientHeight,
                    menuWidth: menu.getBoundingClientRect().width,
                    countFont: getComputedStyle(number).fontSize, countLine: getComputedStyle(number).lineHeight,
                    titleFont: getComputedStyle(h3).fontSize, titleLine: getComputedStyle(h3).lineHeight,
                    buttonHeight: button.getBoundingClientRect().height, buttonFont: getComputedStyle(button).fontSize,
                    noteCount: card.querySelectorAll('.checkin-card-note').length,
                    labelOverflow: getComputedStyle(label).overflow,
                    labelFits: label.scrollWidth <= label.clientWidth + 1,
                    gapTitleCount: count.top - title.bottom, gapCountActions: actions.top - count.bottom,
                    titleOffset: title.top - r.top, visualTitleOffset: Math.min(icon.top, h3Rect.top) - r.top,
                    titleNumberGap: count.top - Math.max(icon.bottom, h3Rect.bottom),
                    menuOffset: menu.getBoundingClientRect().top - r.top,
                    buttonBottomGap: r.bottom - actions.bottom,
                  };
                }),
              };
            }""")
            assert metrics["cols"] == 2, (width, metrics)
            measured = []
            for item in metrics["cards"]:
                ratio = item["width"] / item["height"]
                assert abs(item["width"] - item["height"]) <= 1, (width, item)
                assert 0.98 <= ratio <= 1.02, (width, item)
                assert item["padding"] == "14px 10px 6px", (width, item)
                assert item["countFont"] == "48px" and item["countLine"] == "48px", (width, item)
                assert item["titleFont"] == "13px" and item["titleLine"] == "12.42px", (width, item)
                assert item["menuWidth"] == 34, (width, item)
                assert item["buttonHeight"] == 44 and item["buttonFont"] == "12px", (width, item)
                assert item["noteCount"] == 0, (width, item)
                assert item["labelOverflow"] == "visible" and item["labelFits"], (width, item)
                assert item["gapTitleCount"] >= -0.5 and item["gapCountActions"] >= -0.5, (width, item)
                assert item["titleOffset"] == 15 and item["buttonBottomGap"] == 7, (width, item)
                expected_visual = 15 + (6 if width >= 375 else 4 if width >= 341 else 0)
                assert item["visualTitleOffset"] == expected_visual, (width, item)
                assert item["titleNumberGap"] >= -0.5, (width, item)
                assert item["menuOffset"] == 5, (width, item)
                assert item["width"] < 200, (width, item)
                assert item["scroll"] <= item["client"] + 1, (width, item)
                measured.append((item["width"], item["height"], ratio))
            print(f"CHECKIN mobile {width}px:", measured)
            card = page.locator(".checkin-card").first
            card.locator(".checkin-menu-btn").click()
            assert card.locator(".checkin-menu").is_visible()
            card.get_by_role("button", name="记录详情", exact=True).click()
            page.wait_for_selector(".checkin-detail", timeout=3000)
            detail_text = page.locator(".checkin-detail-meta").inner_text()
            assert "2026-12-01" in detail_text and "2026-11-30" in detail_text, detail_text
            page.locator(".checkin-detail").get_by_role("button", name="关闭").click()
            assert overflow(page) <= 1, (width, overflow(page))
            assert not errors, (width, errors)
        finally:
            context.close()
        errors_all.extend(errors)
    assert not errors_all, errors_all
    print("PASS mobile check-in 320/360/375/390/430: two square columns with 13px titles and current menu")


def test_reviews_desktop(browser, url):
    errors = []
    for width in (1280, 1440):
        context = browser.new_context(viewport={"width": width, "height": 900})
        page = context.new_page()
        page.on("pageerror", lambda error: errors.append(str(error)))
        try:
            seed_round5(page, url, f"r5-review-{width}")
            page.goto(f"{url}/#reviews", wait_until="domcontentloaded")
            wait_app(page)
            page.wait_for_selector(".review-history-panel", timeout=5000)
            assert page.locator(".review-search").is_visible()
            assert page.locator(".review-count").is_visible()
            base = filter_metrics(page)
            assert base["search"]["width"] < base["panel"]["width"] * 0.6, (width, base)
            assert base["filters"]["right"] <= base["panel"]["right"] + 0.5, (width, base)
            search = page.locator(".review-search input")
            search.fill("第2周")
            page.wait_for_timeout(200)
            assert page.locator(".review-history-list article").count() == 1
            assert page.locator(".review-clear").is_visible()
            after = filter_metrics(page)
            controls = after["controls"] + [after["clear"]]
            assert all(abs(item["top"] - after["search"]["top"]) <= 4 for item in controls), (width, after)
            assert all(item["right"] <= after["panel"]["right"] + 0.5 for item in controls), (width, after)
            assert after["filters"]["height"] <= 38, (width, after)
            page.locator(".review-clear").click()
            page.wait_for_timeout(150)
            assert page.locator(".review-history-list article").count() == 3
            assert search.input_value() == ""
            assert overflow(page) <= 1, (width, overflow(page))
            assert not errors, errors
        finally:
            context.close()
    print("PASS desktop review history 1280/1440: search, filters and clear stay on one line")


def test_reviews_mobile(browser, url):
    errors_all = []
    for width in WIDTHS:
        height = 568 if width == 320 else 844
        context, page, errors = mobile_context(browser, width, height)
        try:
            seed_round5(page, url, f"r5-review-m{width}")
            page.goto(f"{url}/#reviews", wait_until="domcontentloaded")
            wait_app(page)
            page.wait_for_selector(".review-history-panel", timeout=5000)
            metrics = page.evaluate("""() => {
              const box = el => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, center: r.x + r.width / 2 }; };
              const filters = box(document.querySelector('.review-filters'));
              const search = box(document.querySelector('.review-search'));
              const project = box(document.querySelector('.review-project-filter'));
              const month = box(document.querySelector('.review-month-filter'));
              const week = box(document.querySelector('.review-week-filter'));
              return {
                filters, search, project, month, week,
                searchWidth: search.width,
                filterWidth: filters.width,
                maxPerRow: 3,
                clearVisible: !!document.querySelector('.review-clear'),
              };
            }""")
            assert metrics["searchWidth"] >= metrics["filterWidth"] - 1, (width, metrics)
            assert abs(metrics["project"]["y"] - metrics["month"]["y"]) <= 1, (width, metrics)
            assert abs(metrics["month"]["y"] - metrics["week"]["y"]) <= 1, (width, metrics)
            assert abs(metrics["project"]["width"] - metrics["month"]["width"]) <= 1, (width, metrics)
            assert abs(metrics["month"]["width"] - metrics["week"]["width"]) <= 1, (width, metrics)
            gap1 = metrics["month"]["x"] - metrics["project"]["right"]
            gap2 = metrics["week"]["x"] - metrics["month"]["right"]
            assert abs(gap1 - gap2) <= 1, (width, metrics)
            group_center = (metrics["project"]["x"] + metrics["week"]["right"]) / 2
            assert abs(group_center - metrics["filters"]["center"]) <= 1, (width, metrics)
            assert page.locator(".review-count").is_visible()
            search = page.locator(".review-search input")
            search.fill("第2周")
            page.wait_for_timeout(180)
            assert page.locator(".review-history-list article").count() == 1
            clear = page.locator(".review-clear")
            assert clear.is_visible()
            clear_metrics = clear.evaluate("el => { const r = el.getBoundingClientRect(); return { center: r.x + r.width / 2, y: r.y, width: r.width }; }")
            filters_metrics = page.locator(".review-filters").evaluate("el => { const r = el.getBoundingClientRect(); return { center: r.x + r.width / 2, bottom: r.bottom }; }")
            assert abs(clear_metrics["center"] - filters_metrics["center"]) <= 1, (width, clear_metrics, filters_metrics)
            assert clear_metrics["y"] >= metrics["project"]["y"], (width, clear_metrics)
            print(f"REVIEW mobile {width}px:", {k: metrics[k] for k in ("filters", "project", "month", "week")}, "clear", clear_metrics)
            assert overflow(page) <= 1, (width, overflow(page))
            assert not errors, (width, errors)
        finally:
            context.close()
        errors_all.extend(errors)
    assert not errors_all, errors_all
    print("PASS mobile review history: full-width search, centered three-filter row and centered clear")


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
                test_templates_desktop(browser, url)
                test_templates_mobile(browser, url)
                test_checkin_desktop(browser, url)
                test_checkin_mobile(browser, url)
                test_reviews_desktop(browser, url)
                test_reviews_mobile(browser, url)
            finally:
                browser.close()
        print("ALL PHASE 14 DESKTOP RESTORE TESTS PASSED")
    finally:
        if proc:
            stop_process(proc)


if __name__ == "__main__":
    main()
