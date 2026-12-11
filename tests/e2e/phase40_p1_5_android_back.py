"""P1-5 Android back regression: shared primary root, double-press exit, overlays.

Android PWA is simulated with an Android user agent and a display-mode
standalone matchMedia shim. This does not prove physical Android system-back
behavior; the real-device checklist is reported separately.
"""

import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))

from phase1_fixes import free_port, start_vite, stop_process, wait_app  # noqa: E402

ANDROID_UA = (
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"
)
STANDALONE_SHIM = """
(() => {
  const original = window.matchMedia.bind(window);
  window.matchMedia = (query) => {
    if (query === '(display-mode: standalone)') {
      return {
        matches: true, media: query, onchange: null,
        addListener() {}, removeListener() {}, addEventListener() {},
        removeEventListener() {}, dispatchEvent() { return false; },
      };
    }
    return original(query);
  };
})();
"""
CLOSE_STUB = """
(() => {
  window.__planflowCloseAttempts = 0;
  try {
    Object.defineProperty(window, 'close', {
      configurable: true,
      value: () => { window.__planflowCloseAttempts += 1; },
    });
  } catch {
    window.close = () => { window.__planflowCloseAttempts += 1; };
  }
})();
"""


def mobile_context(browser, standalone=False):
    context = browser.new_context(
        viewport={"width": 390, "height": 844},
        is_mobile=True,
        has_touch=True,
        user_agent=ANDROID_UA,
    )
    if standalone:
        context.add_init_script(STANDALONE_SHIM)
    context.add_init_script(CLOSE_STUB)
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    return context, page, errors


def open_app(page, url):
    page.goto(url, wait_until="domcontentloaded")
    wait_app(page)
    page.wait_for_timeout(500)


def history_info(page):
    return page.evaluate("""({
      length: history.length,
      state: history.state,
      hash: location.hash,
      closeAttempts: window.__planflowCloseAttempts || 0,
    })""")


def toast_text(page):
    return page.locator(".toast").inner_text() if page.locator(".toast").count() else ""


def nav(page, name, selector, expected_hash):
    page.locator(f'.mobile-bottom-nav [data-page="{name}"]').click()
    page.wait_for_selector(selector, timeout=8000)
    page.wait_for_function("(expected) => location.hash === expected", arg=expected_hash)
    page.wait_for_timeout(150)


def test_primary_tabs_share_one_root_history(browser, url):
    context, page, errors = mobile_context(browser)
    try:
        open_app(page, url)
        initial = history_info(page)
        assert initial["state"]["planflowIndex"] == 0, initial

        nav(page, "projects", ".project-list-grid", "#project-list")
        nav(page, "calendar", ".calendar-grid", "#calendar")
        nav(page, "checkin", ".checkin-heading", "#checkin")
        nav(page, "more", ".mobile-more-grid", "#more")
        nav(page, "home", ".welcome-row", "#home")

        current = history_info(page)
        assert current["length"] == initial["length"], (initial, current)
        assert current["state"]["planflowPage"] == "home", current
        assert current["state"]["planflowIndex"] == 0, current
        assert not errors
        print("PASS five primary tabs keep one root history entry")
    finally:
        context.close()


def test_root_back_prompts_then_attempts_exit(browser, url):
    context, page, errors = mobile_context(browser)
    try:
        open_app(page, url)
        baseline = history_info(page)

        page.evaluate("history.back()")
        page.wait_for_timeout(350)
        first = history_info(page)
        assert first["closeAttempts"] == 0, first
        assert first["hash"] == "#home", first
        assert "再按一次退出 PlanFlow" in toast_text(page)

        page.evaluate("history.back()")
        page.wait_for_timeout(650)
        second = history_info(page)
        assert second["closeAttempts"] == 1, second
        assert second["hash"] == "#home", second
        assert "浏览器不允许自动关闭" in toast_text(page)
        assert second["length"] == baseline["length"], (baseline, second)

        # A delayed second press must prompt again instead of exiting.
        page.wait_for_timeout(2600)
        page.evaluate("history.back()")
        page.wait_for_timeout(350)
        assert "再按一次退出 PlanFlow" in toast_text(page)
        page.wait_for_timeout(2300)
        page.evaluate("history.back()")
        page.wait_for_timeout(350)
        delayed = history_info(page)
        assert delayed["closeAttempts"] == 1, delayed
        assert "再按一次退出 PlanFlow" in toast_text(page)
        assert delayed["hash"] == "#home", delayed
        assert not errors
        print("PASS root back double-press exits with fallback; delayed press prompts again")
    finally:
        context.close()


def test_secondary_pages_back_and_forward_still_work(browser, url):
    context, page, errors = mobile_context(browser)
    try:
        open_app(page, url)
        nav(page, "more", ".mobile-more-grid", "#more")
        page.locator('.mobile-more-list [data-page="settings"]').click()
        page.wait_for_selector('[data-storage="panel"]', timeout=8000)
        assert history_info(page)["state"]["planflowIndex"] == 1

        page.evaluate("history.back()")
        page.wait_for_timeout(450)
        assert page.url.endswith("#more")
        assert page.locator(".mobile-more-grid").is_visible()
        assert history_info(page)["closeAttempts"] == 0
        assert toast_text(page) == ""

        page.evaluate("history.forward()")
        page.wait_for_timeout(450)
        assert page.url.endswith("#settings")
        assert page.locator('[data-storage="panel"]').is_visible()
        assert history_info(page)["closeAttempts"] == 0

        page.evaluate("history.back()")
        page.wait_for_timeout(450)
        assert page.url.endswith("#more")

        nav(page, "projects", ".project-list-grid", "#project-list")
        page.locator(".project-list-grid .project-card").first.click()
        page.wait_for_selector(".stage-card", timeout=8000)
        assert page.url.endswith("#projects")
        assert history_info(page)["state"]["planflowIndex"] == 1
        page.evaluate("history.back()")
        page.wait_for_timeout(450)
        assert page.url.endswith("#project-list")
        assert page.locator(".project-list-grid").is_visible()
        assert history_info(page)["closeAttempts"] == 0
        assert not errors
        print("PASS secondary pages keep back/forward history")
    finally:
        context.close()


def test_overlay_closes_before_root_exit(browser, url):
    context, page, errors = mobile_context(browser)
    try:
        open_app(page, url)
        page.locator(".bell-btn").click()
        page.wait_for_selector(".notification-panel", timeout=5000)
        page.evaluate("history.back()")
        page.wait_for_timeout(450)
        assert page.locator(".notification-panel").count() == 0
        assert page.url.endswith("#home")
        assert history_info(page)["closeAttempts"] == 0
        assert toast_text(page) == ""
        assert not errors
        print("PASS overlay closes before root exit")
    finally:
        context.close()


def test_android_pwa_refresh_and_foreground_keep_root_guard(browser, url):
    context, page, errors = mobile_context(browser, standalone=True)
    try:
        open_app(page, url)
        before = history_info(page)
        assert before["state"]["planflowRootGuarded"] is True, before

        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_timeout(500)
        after_reload = history_info(page)
        assert after_reload["length"] == before["length"], (before, after_reload)
        assert after_reload["state"]["planflowRootGuarded"] is True, after_reload

        # Simulate the visibility event a PWA receives when it returns to the
        # foreground. Playwright cannot change the real document visibility.
        page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
        page.wait_for_timeout(300)
        assert page.url.endswith("#home")
        page.evaluate("history.back()")
        page.wait_for_timeout(350)
        assert "再按一次退出 PlanFlow" in toast_text(page)
        assert history_info(page)["closeAttempts"] == 0
        assert not errors
        print("PASS Android PWA refresh and foreground keep one root guard")
    finally:
        context.close()


def test_hash_navigation_is_normalized(browser, url):
    context, page, errors = mobile_context(browser)
    try:
        open_app(page, url)
        page.goto(f"{url}/#more", wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector(".mobile-more-grid", timeout=8000)
        page.wait_for_timeout(350)
        primary = history_info(page)
        assert primary["state"]["planflowPage"] == "more", primary
        assert primary["state"]["planflowIndex"] == 0, primary
        assert primary["state"]["planflowRootGuarded"] is True, primary

        page.evaluate("history.back()")
        page.wait_for_timeout(350)
        assert page.url.endswith("#more")
        assert "再按一次退出 PlanFlow" in toast_text(page)
        assert history_info(page)["closeAttempts"] == 0

        page.goto(f"{url}/#stats", wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector(".stats-grid", timeout=8000)
        page.wait_for_timeout(350)
        secondary = history_info(page)
        assert secondary["state"]["planflowPage"] == "stats", secondary
        page.evaluate("history.back()")
        page.wait_for_timeout(450)
        assert page.url.endswith("#more")
        assert page.locator(".mobile-more-grid").is_visible()
        assert history_info(page)["closeAttempts"] == 0
        assert not errors
        print("PASS hash navigation is normalized without breaking root or secondary back")
    finally:
        context.close()


def main():
    port = free_port()
    proc = start_vite(port)
    url = f"http://localhost:{port}"
    try:
        with sync_playwright() as playwright:
            try:
                browser = playwright.chromium.launch(channel="chrome", headless=True)
            except Exception:
                browser = playwright.chromium.launch(headless=True)
            test_primary_tabs_share_one_root_history(browser, url)
            test_hash_navigation_is_normalized(browser, url)
            test_root_back_prompts_then_attempts_exit(browser, url)
            test_secondary_pages_back_and_forward_still_work(browser, url)
            test_overlay_closes_before_root_exit(browser, url)
            test_android_pwa_refresh_and_foreground_keep_root_guard(browser, url)
            browser.close()
        print("ALL P1-5 ANDROID BACK TESTS PASSED")
    finally:
        stop_process(proc)


if __name__ == "__main__":
    main()
