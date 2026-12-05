"""Phase 9: unified select, dropdown and scrollbar styling.

Run from the repository root:
    python tests/e2e/phase9_ui_polish.py
"""

import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))

from phase1_fixes import (  # noqa: E402
    free_port,
    new_page,
    seed_local_projects,
    start_vite,
    stop_process,
    valid_project,
    wait_app,
)


def select_styles(page, selector):
    return page.locator(selector).evaluate_all("""els => els.map(el => {
      const s = getComputedStyle(el);
      return {
        height: s.height,
        radius: s.borderRadius,
        appearance: s.appearance,
        backgroundImage: s.backgroundImage,
        paddingRight: s.paddingRight,
        fontSize: s.fontSize,
      };
    })""")


def trigger_styles(page, selector):
    return page.locator(selector).evaluate_all("""els => els.map(el => {
      const s = getComputedStyle(el);
      return {
        height: el.getBoundingClientRect().height,
        radius: s.borderRadius,
        fontSize: s.fontSize,
        borderWidth: s.borderTopWidth,
        expanded: el.getAttribute('aria-expanded'),
        arrow: Boolean(el.querySelector('.select-arrow')),
      };
    })""")


def menu_styles(page, selector):
    return page.locator(selector).evaluate("""el => {
      const s = getComputedStyle(el);
      return { radius: s.borderRadius, padding: s.padding, shadow: s.boxShadow, background: s.backgroundColor };
    }""")


def scrollbar_styles(page, selector):
    return page.locator(selector).evaluate("""el => {
      const s = getComputedStyle(el);
      const w = getComputedStyle(el, '::-webkit-scrollbar');
      return { width: s.scrollbarWidth, color: s.scrollbarColor, webkitWidth: w.width, overflowY: s.overflowY };
    }""")


def test_desktop_select_and_dropdown_styles(browser, url):
    errors = []
    context, page = new_page(browser, errors, [])
    try:
        active = valid_project("ui-active", "UI 活动项目")
        archived = valid_project("ui-archived", "UI 归档项目")
        archived["status"] = "archived"
        seed_local_projects(page, url, [active, archived])
        page.locator('.sidebar .nav-item[data-nav="项目"]').click()
        page.wait_for_selector(".project-list-toolbar", timeout=5000)

        styles = select_styles(page, ".project-list-toolbar select")
        assert len(styles) >= 4, styles
        for style in styles:
            assert style["appearance"] == "none", style
        triggers = trigger_styles(page, ".project-list-toolbar .select-trigger")
        assert len(triggers) >= 4, triggers
        for style in triggers:
            assert style["height"] == 36, style
            assert style["radius"] == "9px", style
            assert style["fontSize"] == "12px", style
            assert style["borderWidth"] == "1px", style
            assert style["expanded"] == "false", style
            assert style["arrow"], style

        page.locator('select[aria-label="项目分类筛选"]').select_option(label="测试")
        page.wait_for_timeout(200)
        assert page.locator(".project-list-grid .project-card").count() >= 1
        page.locator('select[aria-label="项目分类筛选"]').select_option(label="全部分类")
        page.locator('select[aria-label="项目排序"]').select_option("name")
        page.wait_for_timeout(200)

        card = page.locator(".project-list-grid .project-card").first
        card.locator('button[aria-label="项目操作"]').click()
        menu = page.locator(".mini-menu").first
        menu.wait_for(timeout=5000)
        style = menu_styles(page, ".mini-menu")
        assert style["radius"] == "12px", style
        assert style["padding"] == "6px", style
        assert style["shadow"] != "none", style
        menu.get_by_role("button", name="编辑项目").click()
        page.wait_for_selector(".modal", timeout=5000)
        modal_styles = trigger_styles(page, ".modal .select-trigger")
        assert modal_styles
        for style in modal_styles:
            assert style["height"] == 36 and style["radius"] == "9px", style
            assert style["arrow"], style
        page.locator(".modal").get_by_role("button", name="取消").click()

        page.locator(".global-search input").fill("UI")
        page.wait_for_selector(".search-results", timeout=5000)
        search_style = menu_styles(page, ".search-results")
        assert search_style["radius"] == "12px", search_style
        assert search_style["shadow"] != "none", search_style
        page.locator(".search-results button").first.click()
        page.wait_for_selector(".project-title-row h1", timeout=5000)
        assert not errors, errors
        print("PASS desktop selects, custom menus and search dropdown share the unified style")
    finally:
        context.close()


def test_scrollbars_desktop_and_mobile(browser, url):
    errors = []
    context, page = new_page(browser, errors, [])
    try:
        seed_local_projects(page, url, [valid_project("scroll-a", "滚动项目"), valid_project("scroll-b", "第二项目")])
        doc = scrollbar_styles(page, "html")
        assert doc["width"] == "thin", doc
        assert "rgb(199, 203, 220)" in doc["color"], doc
        assert doc["webkitWidth"] == "8px", doc

        page.get_by_role("button", name="新建项目").first.click()
        page.wait_for_selector(".modal", timeout=5000)
        modal = scrollbar_styles(page, ".modal")
        assert modal["width"] == "thin" and modal["overflowY"] == "auto", modal
        assert modal["webkitWidth"] == "8px", modal
        scrolled = page.locator(".modal").evaluate("el => { el.scrollTop = 120; return el.scrollTop }")
        assert scrolled > 0, scrolled
        page.locator(".modal").get_by_role("button", name="取消").click()
        context.close()

        context = browser.new_context(viewport={"width": 390, "height": 844}, accept_downloads=True)
        page = context.new_page()
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(url, wait_until="domcontentloaded")
        wait_app(page)
        seed_local_projects(page, url, [valid_project("mobile-ui", "手机 UI 项目")])
        page.locator('.mobile-bottom-nav button[data-page="projects"]').click()
        page.wait_for_selector(".project-list-toolbar", timeout=5000)
        mobile_styles = trigger_styles(page, ".project-list-toolbar .select-trigger")
        assert mobile_styles
        for style in mobile_styles:
            assert style["height"] == 44, style
            assert style["arrow"], style

        card = page.locator(".project-list-grid .project-card").first
        card.locator('button[aria-label="项目操作"]').click()
        menu = page.locator(".mini-menu").first
        menu.wait_for(timeout=5000)
        box = menu.bounding_box()
        assert box and box["x"] >= 0 and box["x"] + box["width"] <= 390, box
        menu.get_by_role("button", name="编辑项目").click()
        page.wait_for_selector(".modal", timeout=5000)
        modal = scrollbar_styles(page, ".modal")
        assert modal["width"] == "thin" and modal["webkitWidth"] == "6px", modal
        assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1")
        assert not errors, errors
        print("PASS page, modal and internal scrollbars are unified and mobile-safe")
    finally:
        context.close()


def test_data_page_filters_style(browser, url):
    errors = []
    context, page = new_page(browser, errors, [])
    try:
        seed_local_projects(page, url, [valid_project("data-ui", "数据 UI 项目")])
        page.locator('.sidebar .nav-item[data-nav="设置与数据"]').click()
        page.wait_for_selector('[data-storage="panel"]', timeout=5000)
        page.get_by_role("button", name="管理数据").first.click()
        page.wait_for_selector('[data-page="data-management"]', timeout=5000)
        page.locator('button[data-data-tab="history"]').click()
        page.wait_for_selector('[data-data-panel="history"]', timeout=5000)
        styles = trigger_styles(page, '[data-data-panel="history"] .select-trigger')
        assert styles
        for style in styles:
            assert style["height"] == 36 and style["radius"] == "9px", style
            assert style["borderWidth"] == "1px" and style["arrow"], style
        page.locator('button[data-history-kind="checkinRecords"]').click()
        page.wait_for_timeout(150)
        assert "active" in (page.locator('button[data-history-kind="checkinRecords"]').get_attribute("class") or "")
        assert not errors, errors
        print("PASS data management filters also use the unified select style and keep bindings")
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
                test_desktop_select_and_dropdown_styles(browser, url)
                test_scrollbars_desktop_and_mobile(browser, url)
                test_data_page_filters_style(browser, url)
            finally:
                browser.close()
        print("ALL PHASE 9 UI POLISH TESTS PASSED")
    finally:
        if proc:
            stop_process(proc)


if __name__ == "__main__":
    main()
