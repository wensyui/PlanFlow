"""Local fixtures only. Simulates the Android CloseWatcher signal separately from popstate."""
from playwright.sync_api import sync_playwright
from phase1_fixes import start_vite, stop_process, wait_app, free_port
from phase39_p1_4_2_fixes import mobile_context


def run(browser, url):
    context, page, errors = mobile_context(browser, android=True, standalone=True)
    page.add_init_script("""
      window.CloseWatcher=class extends EventTarget {
        constructor(){super();window.currentWatcher=this}
        destroy(){window.currentWatcher=null}
      }
      localStorage.setItem('planflow-history-debug','1')
    """)
    page.set_default_timeout(5000)
    page.set_default_navigation_timeout(60000)

    def back():
        page.wait_for_timeout(200)
        page.evaluate("currentWatcher.dispatchEvent(new Event('close'))")
        page.wait_for_timeout(320)

    page.goto(url + "/#assistant")
    wait_app(page)
    page.wait_for_selector("[data-ai-assistant]")
    back()
    assert page.url.endswith("#more"), page.url
    page.goto(url + "/?task#projects")
    wait_app(page)
    page.locator(".stage-task-main").first.click()
    page.wait_for_selector(".task-drawer")
    back()
    assert page.locator(".task-drawer").count() == 0
    assert page.url.endswith("#projects"), page.url
    page.locator(".stage-task-main").first.click()
    page.wait_for_selector(".task-drawer")
    page.go_back()
    page.wait_for_timeout(350)
    assert not page.locator(".task-drawer").count()
    assert page.url.endswith("#projects")
    assert page.evaluate("JSON.parse(localStorage.getItem('planflow-return-trace')).length") > 0
    task = page.locator(".task-status-icon").first
    was_done = task.evaluate("e=>e.classList.contains('done')")
    task.tap()
    assert task.evaluate("e=>e.classList.contains('done')") != was_done
    page.locator(".toast button").tap()
    assert task.evaluate("e=>e.classList.contains('done')") == was_done
    page.goto(url + "/?quadrant#calendar")
    wait_app(page)
    page.locator(".calendar-tabs button").last.click()
    page.wait_for_selector(".quadrant-tasks .live-check")
    items = page.locator(".quadrant-task")
    count = items.count()
    page.locator(".quadrant-tasks .live-check").first.tap()
    assert items.count() == count - 1
    assert not page.locator(".task-drawer").count()
    page.locator(".toast button").tap()
    assert items.count() == count
    page.goto(url + "/?main#home")
    wait_app(page)
    assert not page.locator(".task-line button.task-check:disabled").count()
    assert page.locator(".task-line .live-check").count()
    back()
    assert "再按一次退出" in page.locator(".toast").inner_text()
    assert page.evaluate("!window.currentWatcher && history.state.planflowRootGuard")
    page.wait_for_timeout(2100)
    assert page.evaluate("!!window.currentWatcher && !history.state.planflowRootGuard")
    assert not page.locator(".toast").count()
    assert not errors, errors
    context.close()
    print("PASS Android close requests, browser back, task toggle and undo")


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
