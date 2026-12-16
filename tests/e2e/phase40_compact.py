"""Local-only responsive layout and checklist regression."""
from playwright.sync_api import sync_playwright
from phase1_fixes import free_port, start_vite, stop_process, wait_app


def run(browser, url):
    page = browser.new_page(has_touch=True, viewport={"width": 390, "height": 844})
    page.set_default_timeout(6000)
    page.set_default_navigation_timeout(60000)
    errors = []
    page.on("pageerror", lambda err: errors.append(str(err)))

    def visit(name):
        page.goto(url + "/?" + name + "#" + name)
        wait_app(page)
        page.wait_for_timeout(220)

    def resize(width):
        page.set_viewport_size({"width": width, "height": 844})
        page.wait_for_timeout(100)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), width

    visit("home")
    assert not page.locator(".home-metrics").is_visible()
    assert not page.locator(".welcome-row>button").is_visible()
    print("local shell ms", page.evaluate("performance.now() - 220"))
    visit("checkin")
    page.locator(".checkin-heading .page-actions .secondary-btn").first.click()
    date = page.locator(".period-nav input")
    original = date.input_value()
    page.get_by_label("上一周期").click()
    assert date.input_value() != original
    page.get_by_label("下一周期").click()
    assert date.input_value() == original
    visit("schedule")
    assert not page.locator(".unscheduled-panel").is_visible()
    page.locator(".phone-plan-summary button").click()
    assert page.locator(".unscheduled-panel").is_visible()
    widths = [320, 360, 375, 390, 414, 430]
    visit("stats")
    assert not page.locator(".review-panel .panel-heading p").is_visible()
    for w in widths:
        resize(w)
        assert page.locator(".review-form-actions button").evaluate_all(
            "buttons=>buttons.length===3 && new Set(buttons.map(b=>b.offsetTop)).size===1")
    visit("calendar")
    page.locator(".calendar-tabs button").last.click()
    for w in widths + [1280, 1440, 1920]:
        resize(w)
        assert page.locator(".quadrant-card").evaluate_all(
            "els=>els.length===4 && new Set(els.map(e=>e.offsetTop)).size===2 && els.every(e=>e.clientWidth>=e.scrollWidth && e.clientHeight===els[0].clientHeight)")
    resize(390)
    visit("projects")
    assert not page.locator(".project-page-title .back-link").is_visible()
    assert not page.locator(".view-toolbar .toolbar-actions").is_visible()
    for w in widths:
        resize(w)
        switch = page.locator(".project-switch-label").bounding_box()
        menu = page.locator(".project-more-btn").bounding_box()
        assert abs(switch["y"] + switch["height"]/2 - menu["y"] - menu["height"]/2) < 2
        assert switch["x"] + switch["width"] <= menu["x"]
    resize(390)
    stage = page.locator(".stage-card").first
    if not stage.locator(".stage-number.complete").count():
        stage.get_by_label("阶段操作").click()
        stage.get_by_text("标记阶段完成").click()
        if page.locator(".modal .primary-btn").is_visible():
            page.locator(".modal .primary-btn").click()
    assert stage.locator(".stage-number.complete").inner_text() == "01"
    if not stage.locator(".stage-task").count():
        stage.locator(".stage-toggle").click()
    assert stage.locator(".task-status-icon.done svg").first.is_visible()
    assert not stage.locator(".status-pill.done").first.is_visible()
    page.locator(".project-more-btn").click()
    assert page.locator(".phone-edit").is_visible()
    page.locator(".project-overview").click()
    assert not page.locator(".phone-edit").is_visible()
    assert page.locator(".phone-stage").is_visible()
    if not page.locator(".stage-card").first.locator(".stage-task").count():
        page.locator(".stage-toggle").first.click()
    page.locator(".stage-task-main").first.click()
    page.wait_for_selector(".outline-row")
    rows = page.locator(".outline-row")
    rows.first.locator(".outline-add").click()
    page.locator(".modal input[name=title]").fill("快捷添加测试")
    page.locator(".modal .primary-btn").click()
    child = rows.filter(has_text="快捷添加测试")
    assert child.evaluate("e=>e.style.paddingLeft") == "14px"
    child.locator(".icon-btn").click()
    child.get_by_text("删除", exact=True).click()
    page.locator(".modal").get_by_role("button", name="删除子任务", exact=True).click()
    assert child.count() == 0
    rows.first.locator(".icon-btn").click()
    rows.first.get_by_text("删除", exact=True).click()
    page.locator(".modal").get_by_role("button", name="取消").click()
    rows.first.locator(".icon-btn").click()
    rows.first.get_by_text("编辑", exact=True).click()
    page.locator(".modal input[name=title]").fill("修改后的清单项")
    page.locator(".modal button[type=submit],.modal .primary-btn").last.click()
    assert rows.first.inner_text().strip() == "修改后的清单项"
    cdp = page.context.new_cdp_session(page)
    def drag(index, dx, dy):
        el = rows.nth(index).locator("span").first
        el.scroll_into_view_if_needed()
        box = el.bounding_box()
        x, y = box["x"]+35, box["y"]+15
        for action, points in [("touchStart", [{"x": x, "y": y}]),
                               ("touchMove", [{"x": x+dx, "y": y+dy}]), ("touchEnd", [])]:
            cdp.send("Input.dispatchTouchEvent", {"type": action, "touchPoints": points})
            page.wait_for_timeout(360 if action == "touchStart" else 100)
    drag(1, 38, 0)
    assert rows.nth(1).evaluate("e=>e.style.paddingLeft") == "14px"
    drag(1, -38, 0)
    assert rows.nth(1).evaluate("e=>e.style.paddingLeft") == "0px"
    target = rows.nth(1).bounding_box()
    start = rows.first.locator("span").first.bounding_box()
    drag(0, 0, target["y"] + target["height"] - start["y"] - 18)
    assert rows.nth(1).inner_text().strip() == "修改后的清单项", rows.all_inner_texts()
    page.reload()
    wait_app(page)
    if not page.locator(".stage-card").first.locator(".stage-task").count():
        page.locator(".stage-toggle").first.click()
    page.locator(".stage-task-main").first.click()
    assert rows.nth(1).inner_text().strip() == "修改后的清单项"
    resize(1440)
    visit("home")
    assert page.locator(".home-metrics").is_visible()
    assert "0" not in page.locator(".nav-item small").all_inner_texts()
    assert not errors, errors
    print("PASS compact UI and touch checklist")


if __name__ == "__main__":
    port = free_port()
    server = start_vite(port)
    try:
        with sync_playwright() as pw:
            try:
                browser = pw.chromium.launch(channel="chrome", headless=True)
            except Exception:
                browser = pw.chromium.launch(headless=True)
            run(browser, f"http://localhost:{port}")
            browser.close()
    finally:
        stop_process(server)
