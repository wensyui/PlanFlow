"""Phase 28: startup gate, offline snapshot and timeout regression tests.

No real Supabase connection. The Supabase Auth/REST endpoints are provided by
the local MockHandler in phase1_fixes.py.

Run from the repository root:
    python tests/e2e/phase28_startup_gate.py
"""

import json
import sys
import threading
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))

from phase1_fixes import (  # noqa: E402
    STATE,
    MockHandler,
    QuietServer,
    free_port,
    login,
    new_page,
    open_project,
    reset_state,
    seed_local_projects,
    start_vite,
    stop_process,
    valid_project,
    wait_app,
)

DEMO_TITLE = "基于检索增强的卡通插值算法研究与实现"


def abort_later(route):
    """Keep the startup gate visible long enough to assert, then fail offline."""
    time.sleep(0.8)
    route.abort()


def wait_boot(page, timeout=5000):
    page.wait_for_selector(".boot-screen", timeout=timeout)
    assert page.get_by_text(DEMO_TITLE).count() == 0, "demo data must not render behind the startup gate"


def wait_no_boot(page):
    assert page.locator(".boot-screen").count() == 0, "startup gate must be released"
    assert page.locator(".app-shell").count() == 1, "app shell must be rendered"


def wait_synced(page, timeout=15000):
    page.wait_for_selector(".sync-status:has-text('已同步')", timeout=timeout)


def wait_until(predicate, timeout=10.0, page=None):
    deadline = time.time() + timeout
    while time.time() < deadline:
        if predicate():
            return
        if page is not None:
            page.wait_for_timeout(100)
        else:
            time.sleep(0.1)
    raise AssertionError("timeout waiting for condition")


def token_for(mock_port, uid):
    request = urllib.request.Request(
        f"http://127.0.0.1:{mock_port}/auth/v1/token?grant_type=password",
        data=json.dumps({"email": f"{uid}@test.com", "password": "password1"}).encode(),
        headers={"Content-Type": "application/json", "apikey": "test-anon-key"},
        method="POST",
    )
    return json.loads(urllib.request.urlopen(request).read())


def auth_storage_key(page):
    return page.evaluate("Object.keys(localStorage).find(k => k.startsWith('sb-') && k.endsWith('-auth-token'))")


def broadcast_session(page, key, session):
    page.evaluate(
        """({ key, session }) => {
          localStorage.setItem(key, JSON.stringify(session));
          const channel = new BroadcastChannel(key);
          channel.postMessage({ event: 'SIGNED_IN', session });
          channel.close();
        }""",
        {"key": key, "session": session},
    )


def ack_raw(page, uid):
    return page.evaluate(f"localStorage.getItem('planflow-v2-cloud-ack:{uid}')")


def test_offline_ack_hides_demo(browser, cloud_url):
    reset_state()
    uid = "sg-ack"
    STATE["data"][uid] = [valid_project("ack-project", "离线 ACK 项目")]
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    try:
        page.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, f"{uid}@test.com")
        wait_synced(page)
        assert ack_raw(page, uid)

        page.route("**/rest/v1/user_projects*", abort_later)
        page.reload(wait_until="domcontentloaded")
        wait_boot(page)
        page.wait_for_selector(".app-shell", timeout=15000)
        page.wait_for_selector("text=离线 ACK 项目", timeout=15000)
        wait_no_boot(page)
        assert not errors, errors
        print("PASS offline ACK reload shows the startup gate, not demo data")
    finally:
        context.close()


def test_offline_pending_draft_restores(browser, cloud_url):
    reset_state()
    uid = "sg-draft"
    STATE["data"][uid] = [valid_project("cloud-base", "云端基线项目")]
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    try:
        page.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, f"{uid}@test.com")
        wait_synced(page)
        ack = json.loads(ack_raw(page, uid))
        tab_id = page.evaluate("sessionStorage.getItem('planflow-v2-tab-id')")
        draft = {
            "schemaVersion": 1,
            "userId": uid,
            "baseVersion": ack["version"],
            "localRev": 1,
            "savedAt": "2026-12-07T00:00:00.000Z",
            "writerTabId": tab_id,
            "stamp": "startup-draft",
            "projects": [valid_project("draft-project", "未同步草稿项目")],
        }
        page.evaluate(
            "({ key, value }) => localStorage.setItem(key, JSON.stringify(value))",
            {"key": f"planflow-v2-cloud-draft:{uid}", "value": draft},
        )

        page.route("**/rest/v1/user_projects*", abort_later)
        page.reload(wait_until="domcontentloaded")
        wait_boot(page)
        page.wait_for_selector(".app-shell", timeout=15000)
        page.wait_for_selector("text=未同步草稿项目", timeout=15000)
        wait_no_boot(page)
        assert not errors, errors
        print("PASS offline reload restores the pending draft after the startup gate")
    finally:
        context.close()


def test_no_session_hides_demo_until_auth_check(browser, cloud_url):
    reset_state()
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    try:
        page.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page)
        page.evaluate(
            "data => localStorage.setItem('planflow-v1-projects', JSON.stringify(data))",
            [valid_project("local-no-session", "无会话本地项目")],
        )
        page.reload(wait_until="domcontentloaded")
        page.wait_for_selector("text=无会话本地项目", timeout=15000)
        wait_no_boot(page)
        assert not errors, errors
        print("PASS no-session startup releases the gate and shows local data")
    finally:
        context.close()


def test_empty_login(browser, cloud_url):
    reset_state()
    uid = "sg-empty"
    STATE["missing_rows"].add(uid)
    errors = []
    context, page = new_page(browser, errors, [])
    try:
        page.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, f"{uid}@test.com")
        for attempt in range(2):
            if attempt:
                # Simulate a restored session without a local project snapshot.
                page.evaluate("localStorage.removeItem('planflow-v1-projects')")
                page.reload(wait_until="domcontentloaded")
                wait_app(page)
            wait_synced(page)
            page.wait_for_timeout(1200)
            assert not page.get_by_text(DEMO_TITLE).count()
            assert not STATE["posts"], (attempt, len(STATE["posts"]))
            assert not page.evaluate("uid => localStorage.getItem('planflow-v2-cloud-draft:' + uid)", uid)
            assert not page.get_by_text("检测到同步冲突").count()
        assert not errors, errors
        print("PASS empty account never saves demo on login or reload")
    finally:
        context.close()


def test_first_interactive_login(browser, cloud_url):
    reset_state()
    uid = "sg-login"
    STATE["data"][uid] = [valid_project("login-project", "首次登录项目")]
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    try:
        page.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, f"{uid}@test.com")
        wait_synced(page)
        open_project(page)
        assert "首次登录项目" in page.locator(".project-title-row h1").inner_text()
        wait_no_boot(page)
        assert not errors, errors
        print("PASS first interactive login still works without a stuck startup gate")
    finally:
        context.close()


def test_logout_returns_to_demo(browser, cloud_url):
    reset_state()
    uid = "sg-logout"
    STATE["data"][uid] = [valid_project("logout-project", "登出前项目")]
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    try:
        page.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, f"{uid}@test.com")
        wait_synced(page)
        page.get_by_role("button", name="退出登录").first.click()
        page.wait_for_selector('.nav-item:has-text("登录")', timeout=15000)
        page.wait_for_selector(f"text={DEMO_TITLE}", timeout=15000)
        wait_no_boot(page)
        assert page.get_by_text("登出前项目").count() == 0
        assert not errors, errors
        print("PASS logout returns to demo data and releases the startup gate")
    finally:
        context.close()


def test_account_switch_does_not_show_previous_data(browser, cloud_url):
    reset_state()
    STATE["data"]["sg-a"] = [valid_project("switch-a", "账号 A 项目")]
    STATE["data"]["sg-b"] = [valid_project("switch-b", "账号 B 项目")]
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    try:
        page.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, "sg-a@test.com")
        wait_synced(page)
        open_project(page)
        assert "账号 A 项目" in page.locator(".project-title-row h1").inner_text()

        page.get_by_role("button", name="退出登录").first.click()
        page.wait_for_selector('.nav-item:has-text("登录")', timeout=15000)
        login(page, "sg-b@test.com")
        wait_synced(page)
        open_project(page)
        assert "账号 B 项目" in page.locator(".project-title-row h1").inner_text()
        assert page.get_by_text("账号 A 项目").count() == 0
        wait_no_boot(page)
        assert not errors, errors
        print("PASS account switch never shows the previous account after switching")
    finally:
        context.close()


def test_local_source_conflict_is_not_hidden(browser, cloud_url):
    reset_state()
    uid = "sg-multi"
    STATE["data"][uid] = [valid_project("multi-cloud", "本地来源云端项目")]
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    try:
        page.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, f"{uid}@test.com")
        wait_synced(page)
        tab_id = page.evaluate("sessionStorage.getItem('planflow-v2-tab-id')")
        draft = {
            "schemaVersion": 1, "userId": uid, "baseVersion": 1, "localRev": 1,
            "savedAt": "2026-12-07T00:00:00.000Z", "writerTabId": "other-tab",
            "stamp": "startup-shared", "projects": [valid_project("multi-shared", "启动共享草稿")],
        }
        emergency = {
            "schemaVersion": 1, "userId": uid, "baseVersion": 1, "localRev": 2,
            "savedAt": "2026-12-07T00:00:01.000Z", "writerTabId": tab_id,
            "stamp": "startup-emergency", "projects": [valid_project("multi-emergency", "启动本标签页草稿")],
        }
        page.evaluate(
            """({ draft, emergency, tabId }) => {
              localStorage.setItem('planflow-v2-cloud-draft:sg-multi', JSON.stringify(draft));
              localStorage.setItem('planflow-v2-cloud-draft-emergency:sg-multi:' + tabId, JSON.stringify(emergency));
            }""",
            {"draft": draft, "emergency": emergency, "tabId": tab_id},
        )
        page.reload(wait_until="domcontentloaded")
        page.wait_for_selector(".modal:has-text('发现多份未同步数据')", timeout=15000)
        wait_no_boot(page)
        assert not errors, errors
        print("PASS local-source picker is visible instead of being hidden by the startup gate")
    finally:
        context.close()


def test_cloud_failure_without_ack_releases_gate(browser, cloud_url):
    reset_state()
    uid = "sg-noack"
    STATE["data"][uid] = [valid_project("noack-cloud", "无 ACK 云端项目")]
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    try:
        page.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, f"{uid}@test.com")
        wait_synced(page)
        page.evaluate(
            "() => Object.keys(localStorage).filter(key => key.startsWith('planflow-v2-cloud-ack:')).forEach(key => localStorage.removeItem(key))"
        )
        page.route("**/rest/v1/user_projects*", abort_later)
        page.reload(wait_until="domcontentloaded")
        wait_boot(page)
        page.wait_for_selector(".app-shell", timeout=15000)
        page.wait_for_selector(f"text={DEMO_TITLE}", timeout=15000)
        wait_no_boot(page)
        assert "加载失败" in page.locator(".sync-status").inner_text()
        assert not errors, errors
        print("PASS cloud failure without ACK releases the gate to demo data")
    finally:
        context.close()


def test_manual_retry_does_not_restore_startup_gate(browser, cloud_url):
    reset_state()
    uid = "sg-retry"
    STATE["data"][uid] = [valid_project("retry-project", "手动重试项目")]
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    try:
        page.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, f"{uid}@test.com")
        wait_synced(page)
        page.evaluate(
            "() => Object.keys(localStorage).filter(key => key.startsWith('planflow-v2-cloud-ack:')).forEach(key => localStorage.removeItem(key))"
        )
        page.route("**/rest/v1/user_projects*", abort_later)
        page.reload(wait_until="domcontentloaded")
        page.wait_for_selector(".app-shell", timeout=15000)
        page.wait_for_selector(".sync-status:has-text('加载失败')", timeout=15000)
        wait_no_boot(page)

        page.locator(".sync-status").click()
        page.wait_for_timeout(1500)
        wait_no_boot(page)
        assert not errors, errors
        print("PASS manual retry keeps the app visible instead of re-showing the startup gate")
    finally:
        context.close()


def test_cloud_load_timeout_uses_ack_then_safe_fallback(browser, cloud_url):
    reset_state()
    uid = "sg-timeout"
    STATE["data"][uid] = [valid_project("timeout-project", "超时 ACK 项目")]
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    try:
        page.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, f"{uid}@test.com")
        wait_synced(page)
        page.add_init_script("""
          const original = window.setTimeout;
          window.setTimeout = function(fn, ms, ...args) {
            return original(fn, typeof ms === 'number' && ms > 1000 ? ms / 10 : ms, ...args);
          };
        """)
        STATE["get_delay"] = 5.0
        page.reload(wait_until="domcontentloaded")
        wait_boot(page)
        page.wait_for_selector("text=超时 ACK 项目", timeout=10000)
        wait_no_boot(page)

        # Without ACK, the timeout must fall back to safe local/demo data rather
        # than pretending the cloud load succeeded.
        page.evaluate(
            "() => Object.keys(localStorage).filter(key => key.startsWith('planflow-v2-cloud-ack:')).forEach(key => localStorage.removeItem(key))"
        )
        page.reload(wait_until="domcontentloaded")
        wait_boot(page)
        page.wait_for_selector(f"text={DEMO_TITLE}", timeout=10000)
        wait_no_boot(page)
        assert not errors, errors
        print("PASS cloud load timeout restores ACK, then falls back safely without ACK")
    finally:
        STATE["get_delay"] = 0.0
        context.close()


def test_direct_account_switch_hides_previous_and_ignores_late_a(browser, cloud_url, mock_port):
    reset_state()
    STATE["data"]["switch-a"] = [valid_project("switch-a-project", "账号 A 项目")]
    STATE["data"]["switch-b"] = [valid_project("switch-b-project", "账号 B 项目")]
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    held_a = []
    held_b = []

    def hold_by_account(route):
        url = route.request.url
        if "user_id=eq.switch-a" in url:
            held_a.append(route)
        elif "user_id=eq.switch-b" in url:
            held_b.append(route)
        else:
            route.continue_()

    try:
        page.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, "switch-a@test.com")
        wait_synced(page)
        key = auth_storage_key(page)
        session_b = token_for(mock_port, "switch-b")

        page.route("**/rest/v1/user_projects*", hold_by_account)
        page.evaluate("window.dispatchEvent(new Event('online'))")
        wait_until(lambda: len(held_a) > 0, 10, page)

        # Same Auth lifecycle: A -> B without logout. The B cloud request is held
        # so the startup gate is observable, and A's in-flight request stays pending.
        broadcast_session(page, key, session_b)
        page.wait_for_selector(".boot-screen", timeout=5000)
        wait_until(lambda: len(held_b) > 0, 10, page)
        assert page.get_by_text("账号 A 项目").count() == 0, "A data must not render during A->B switch"

        held_b[0].continue_()
        page.wait_for_selector("text=账号 B 项目", timeout=15000)
        wait_no_boot(page)
        assert page.locator('.avatar[title="switch-b@test.com"]').count() == 1

        # A's late response must not overwrite B.
        held_a[0].continue_()
        page.wait_for_timeout(1200)
        assert page.get_by_text("账号 B 项目").count() >= 1
        assert page.get_by_text("账号 A 项目").count() == 0
        wait_no_boot(page)
        assert not errors, errors
        print("PASS direct A->B switch shows the gate, hides A, and ignores A's late response")
    finally:
        context.close()


def test_auth_timeout_releases_gate_and_ignores_late_session(browser, cloud_url, mock_port):
    reset_state()
    STATE["data"]["auth-a"] = [valid_project("auth-a-project", "Auth A 项目")]
    STATE["data"]["auth-b"] = [valid_project("auth-b-project", "Auth B 项目")]
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    try:
        page.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, "auth-a@test.com")
        wait_synced(page)
        key = auth_storage_key(page)
        session_b = token_for(mock_port, "auth-b")

        from android_actions import BRIDGE
        page.evaluate("localStorage.setItem('planflow-android-reminder-owner','auth-a')")
        page.add_init_script(BRIDGE)
        # Hold the Auth storage read so getSession() stays pending. Timers >1000ms
        # are shortened so the 5s startup timeout runs quickly in this test.
        page.add_init_script("""
          const originalSetTimeout = window.setTimeout;
          window.setTimeout = function(fn, ms, ...args) {
            return originalSetTimeout(fn, typeof ms === 'number' && ms > 1000 ? ms / 10 : ms, ...args);
          };
          const originalGetItem = Storage.prototype.getItem;
          window.__holdAuthRead = true;
          window.__authReadResolvers = [];
          Storage.prototype.getItem = function(key) {
            if (window.__holdAuthRead && String(key).includes('auth-token')) {
              const value = originalGetItem.call(this, key);
              return new Promise(resolve => {
                window.__authReadResolvers.push(() => resolve(value));
              });
            }
            return originalGetItem.call(this, key);
          };
        """)
        page.reload(wait_until="domcontentloaded")
        wait_boot(page)
        page.wait_for_selector(".app-shell", timeout=8000)
        wait_no_boot(page)

        page.wait_for_timeout(250)
        assert page.evaluate("localStorage.getItem('planflow-android-reminder-owner')") == 'auth-a'
        assert page.evaluate("window.pendingQueries") == 0
        # Switch to B while the original A session read is still pending, then
        # release it. The late A result must be ignored by the auth sequence guard.
        page.evaluate("window.__holdAuthRead = false")
        broadcast_session(page, key, session_b)
        page.wait_for_selector('.avatar[title="auth-b@test.com"]', timeout=8000)
        page.evaluate("window.__authReadResolvers.forEach(resolve => resolve())")
        page.wait_for_selector("text=Auth B 项目", timeout=15000)
        wait_no_boot(page)
        page.wait_for_timeout(1000)
        assert page.get_by_text("Auth B 项目").count() >= 1
        assert page.get_by_text("Auth A 项目").count() == 0
        wait_no_boot(page)
        assert not errors, errors
        print("PASS Auth timeout releases the gate and ignores the late A session")
    finally:
        context.close()


def test_local_mode_and_first_use_unchanged(browser, local_url):
    reset_state()
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    try:
        page.goto(local_url, wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector(f"text={DEMO_TITLE}", timeout=10000)
        wait_no_boot(page)

        seed_local_projects(page, local_url, [valid_project("local-saved", "本地持久化项目")])
        page.wait_for_selector("text=本地持久化项目", timeout=10000)
        wait_no_boot(page)
        assert not errors, errors
        print("PASS local mode and first use remain immediate, with no startup gate")
    finally:
        context.close()


def main():
    mock_port = free_port()
    server = QuietServer(("127.0.0.1", mock_port), MockHandler)
    threading.Thread(target=server.serve_forever, daemon=True).start()

    local_port = free_port()
    cloud_port = free_port()
    local_proc = None
    cloud_proc = None
    try:
        local_proc = start_vite(local_port)
        cloud_proc = start_vite(cloud_port, {
            "VITE_SUPABASE_URL": f"http://127.0.0.1:{mock_port}",
            "VITE_SUPABASE_ANON_KEY": "test-anon-key",
        })
        local_url = f"http://localhost:{local_port}"
        cloud_url = f"http://localhost:{cloud_port}"

        with sync_playwright() as playwright:
            try:
                browser = playwright.chromium.launch(channel="chrome", headless=True)
            except Exception:
                browser = playwright.chromium.launch(headless=True)
            try:
                test_offline_ack_hides_demo(browser, cloud_url)
                test_offline_pending_draft_restores(browser, cloud_url)
                test_no_session_hides_demo_until_auth_check(browser, cloud_url)
                test_first_interactive_login(browser, cloud_url)
                test_empty_login(browser, cloud_url)
                test_logout_returns_to_demo(browser, cloud_url)
                test_account_switch_does_not_show_previous_data(browser, cloud_url)
                test_local_source_conflict_is_not_hidden(browser, cloud_url)
                test_cloud_failure_without_ack_releases_gate(browser, cloud_url)
                test_manual_retry_does_not_restore_startup_gate(browser, cloud_url)
                test_cloud_load_timeout_uses_ack_then_safe_fallback(browser, cloud_url)
                test_direct_account_switch_hides_previous_and_ignores_late_a(browser, cloud_url, mock_port)
                test_auth_timeout_releases_gate_and_ignores_late_session(browser, cloud_url, mock_port)
                test_local_mode_and_first_use_unchanged(browser, local_url)
            finally:
                browser.close()
        print("ALL PHASE 28 STARTUP GATE TESTS PASSED")
    finally:
        if local_proc:
            stop_process(local_proc)
        if cloud_proc:
            stop_process(cloud_proc)
        server.shutdown()


if __name__ == "__main__":
    main()
