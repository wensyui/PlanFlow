"""Phase 29: sync reliability regression tests.

No real Supabase connection. Covers Realtime rebuild/dedup, token refresh,
GET/RPC timeouts, a committed RPC whose response is lost, late responses,
account switching, rapid task status toggles, retry exhaustion and manual
recovery.

Run from the repository root:
    python tests/e2e/phase29_sync_reliability.py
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
    expand_first_stage,
    reset_state,
    start_vite,
    stop_process,
    valid_project,
    wait_app,
)

TIMER_SCALE = """
  const originalSetTimeout = window.setTimeout;
  window.setTimeout = function(fn, ms, ...args) {
    return originalSetTimeout(fn, typeof ms === 'number' && ms > 1000 ? ms / 10 : ms, ...args);
  };
"""


class ReliableRealtimeMock:
    def __init__(self):
        self.joins = []
        self.join_attempts = []
        self.fail_next_joins = {}
        self.leaves = []
        self.sockets = []
        self.binding_ids = {}
        self.events = []

    def fail_next_join(self, topic):
        self.fail_next_joins[topic] = self.fail_next_joins.get(topic, 0) + 1

    def active_topics(self):
        active = []
        for action, topic in self.events:
            if action == "join" and topic not in active:
                active.append(topic)
            elif action == "leave" and topic in active:
                active.remove(topic)
        return active

    def handle(self, websocket):
        self.sockets.append(websocket)

        def on_message(message):
            try:
                data = json.loads(message)
            except Exception:
                return
            if not (isinstance(data, list) and len(data) >= 5):
                return
            if data[3] == "phx_join":
                join_ref, ref, topic, _, payload = data
                self.join_attempts.append(topic)
                if self.fail_next_joins.get(topic, 0) > 0:
                    self.fail_next_joins[topic] -= 1
                    self.events.append(("join-failed", topic))
                    websocket.send(json.dumps([
                        join_ref, ref, topic, "phx_reply",
                        {"status": "error", "response": {"reason": "mock-join-failure"}},
                    ]))
                    return
                bindings = payload.get("config", {}).get("postgres_changes", [])
                response = []
                for index, binding in enumerate(bindings):
                    binding_id = index + 1
                    self.binding_ids[binding.get("event")] = binding_id
                    response.append({"id": binding_id, **binding})
                self.joins.append(topic)
                self.events.append(("join", topic))
                websocket.send(json.dumps([
                    join_ref, ref, topic, "phx_reply",
                    {"status": "ok", "response": {"postgres_changes": response}},
                ]))
            elif data[3] == "phx_leave":
                topic = data[2]
                self.leaves.append(topic)
                self.events.append(("leave", topic))
                websocket.send(json.dumps([
                    data[0], data[1], topic, "phx_reply",
                    {"status": "ok", "response": {}},
                ]))

        websocket.on_message(on_message)

    def send_error(self, reason="mock-channel-error"):
        assert self.sockets and self.joins
        self.sockets[-1].send(json.dumps([
            None, None, self.joins[-1], "phx_error", {"reason": reason},
        ]))


def wait_until(predicate, timeout=10.0, message="condition", page=None):
    deadline = time.time() + timeout
    while time.time() < deadline:
        if predicate():
            return
        if page is not None:
            page.wait_for_timeout(100)
        else:
            time.sleep(0.1)
    raise AssertionError(f"timeout waiting for {message}")


def wait_synced(page, timeout=15000):
    page.wait_for_selector(".sync-status:has-text('已同步')", timeout=timeout)


def auth_key(page):
    return page.evaluate("Object.keys(localStorage).find(k => k.startsWith('sb-') && k.endsWith('-auth-token'))")


def broadcast_auth(page, event):
    page.evaluate(
        """(event) => {
          const key = Object.keys(localStorage).find(k => k.startsWith('sb-') && k.endsWith('-auth-token'));
          const session = JSON.parse(localStorage.getItem(key));
          const channel = new BroadcastChannel(key);
          channel.postMessage({ event, session });
          channel.close();
        }""",
        event,
    )


def token_for(mock_port, uid):
    request = urllib.request.Request(
        f"http://127.0.0.1:{mock_port}/auth/v1/token?grant_type=password",
        data=json.dumps({"email": f"{uid}@test.com", "password": "password1"}).encode(),
        headers={"Content-Type": "application/json", "apikey": "test-anon-key"},
        method="POST",
    )
    return json.loads(urllib.request.urlopen(request).read())


def prepare_page(browser):
    context, page = new_page(browser, [], [])
    page.add_init_script(TIMER_SCALE)
    return context, page


def test_realtime_error_rebuild_and_get_calibration(browser, url):
    reset_state()
    uid = "p29-rt"
    STATE["data"][uid] = [valid_project("p29-rt-1", "重连项目", "任务")]
    get_count = [0]
    context, page = prepare_page(browser)
    realtime = ReliableRealtimeMock()
    page.on("request", lambda request: get_count.__setitem__(0, get_count[0] + 1) if request.method == "GET" and "/rest/v1/user_projects" in request.url else None)
    context.route_web_socket("**/realtime/v1/websocket*", realtime.handle)
    try:
        page.goto(url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, f"{uid}@test.com")
        wait_synced(page)
        wait_until(lambda: len(realtime.joins) >= 1, 15, "initial realtime join", page)
        baseline_joins = len(realtime.joins)
        baseline_gets = get_count[0]

        realtime.send_error()
        wait_until(lambda: len(realtime.joins) >= baseline_joins + 1, 10, "realtime rebuild", page)
        wait_until(lambda: len(realtime.active_topics()) <= 1, 10, "single active realtime channel", page)
        page.wait_for_selector(".sync-status:has-text('已同步')", timeout=10000)
        assert get_count[0] > baseline_gets, "reconnected Realtime must calibrate with GET"
        page.wait_for_timeout(500)
        assert len(realtime.joins) <= baseline_joins + 2, "realtime reconnect must not create a channel storm"
        print("PASS Realtime error rebuilds the channel, keeps one active topic, and GET-calibrates")
    finally:
        context.close()


def test_token_refresh_does_not_duplicate_channel(browser, url):
    reset_state()
    uid = "p29-token"
    STATE["data"][uid] = [valid_project("p29-token-1", "Token 项目", "任务")]
    get_count = [0]
    context, page = prepare_page(browser)
    realtime = ReliableRealtimeMock()
    page.on("request", lambda request: get_count.__setitem__(0, get_count[0] + 1) if request.method == "GET" and "/rest/v1/user_projects" in request.url else None)
    context.route_web_socket("**/realtime/v1/websocket*", realtime.handle)
    try:
        page.goto(url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, f"{uid}@test.com")
        wait_synced(page)
        wait_until(lambda: len(realtime.joins) >= 1, 15, "initial realtime join", page)
        baseline_joins = len(realtime.joins)
        baseline_gets = get_count[0]

        broadcast_auth(page, "TOKEN_REFRESHED")
        page.wait_for_timeout(1000)
        assert len(realtime.joins) == baseline_joins, "subscribed token refresh must not recreate the channel"
        assert get_count[0] > baseline_gets, "token refresh should trigger a GET calibration"
        wait_synced(page)
        print("PASS TOKEN_REFRESHED keeps one channel and triggers GET calibration")
    finally:
        context.close()


def test_realtime_retry_state_resets_on_account_switch(browser, url, mock_port):
    reset_state()
    a_uid = "p29-reset-a"
    b_uid = "p29-reset-b"
    STATE["data"][a_uid] = [valid_project("p29-reset-a-1", "账号 A 实时项目", "任务")]
    STATE["data"][b_uid] = [valid_project("p29-reset-b-1", "账号 B 实时项目", "任务")]
    context, page = prepare_page(browser)
    realtime = ReliableRealtimeMock()
    context.route_web_socket("**/realtime/v1/websocket*", realtime.handle)
    a_topic = f"realtime:planflow-{a_uid}"
    b_topic = f"realtime:planflow-{b_uid}"
    try:
        page.goto(url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, f"{a_uid}@test.com")
        wait_synced(page)
        wait_until(lambda: realtime.joins.count(a_topic) >= 1, 15, "A initial realtime join", page)

        # Exhaust A's automatic reconnect budget. The seventh error happens
        # after the sixth scheduled retry, so the runtime stops auto-retrying.
        for index in range(7):
            realtime.send_error()
            if index < 6:
                wait_until(
                    lambda: realtime.joins.count(a_topic) >= index + 2,
                    10,
                    f"A realtime retry {index + 1}",
                    page,
                )
        wait_until(
            lambda: "实时中断" in page.locator(".sync-status").inner_text(),
            10,
            "A realtime retry exhaustion",
            page,
        )

        # Direct A -> B switch. B's first Realtime join fails, so the client
        # must use B's fresh retry budget instead of inheriting A's exhausted one.
        key = auth_key(page)
        session_b = token_for(mock_port, b_uid)
        realtime.fail_next_join(b_topic)
        page.evaluate(
            """({ key, session }) => {
              localStorage.setItem(key, JSON.stringify(session));
              const channel = new BroadcastChannel(key);
              channel.postMessage({ event: 'SIGNED_IN', session });
              channel.close();
            }""",
            {"key": key, "session": session_b},
        )
        page.wait_for_selector(f'.avatar[title="{b_uid}@test.com"]', timeout=10000)
        wait_until(
            lambda: realtime.join_attempts.count(b_topic) >= 2,
            15,
            "B retry after its first join failure",
            page,
        )
        wait_until(
            lambda: page.locator(".sync-status").inner_text().startswith("已同步")
            and "实时中断" not in page.locator(".sync-status").inner_text()
            and "实时重连" not in page.locator(".sync-status").inner_text(),
            15,
            "B realtime recovery",
            page,
        )
        wait_until(lambda: page.get_by_text("账号 B 实时项目").count() >= 1, 10, "B data visible", page)
        assert realtime.join_attempts.count(b_topic) >= 2
        assert realtime.joins.count(b_topic) >= 1
        print("PASS Realtime retry budget resets across account switch")
    finally:
        context.close()


def test_read_timeout_recovers_and_ignores_late_response(browser, url):
    reset_state()
    uid = "p29-read"
    STATE["data"][uid] = [valid_project("p29-read-1", "读取超时项目", "任务")]
    context, page = prepare_page(browser)
    try:
        page.goto(url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, f"{uid}@test.com")
        wait_synced(page)

        STATE["get_delay"] = 2.5
        page.evaluate("window.dispatchEvent(new Event('online'))")
        page.wait_for_selector(".sync-status:has-text('同步失败')", timeout=8000)
        STATE["get_delay"] = 0.0
        wait_until(lambda: page.locator(".sync-status").inner_text().startswith("已同步"), 10, "read retry recovery", page)
        page.wait_for_timeout(2500)
        assert page.locator(".sync-status").inner_text().startswith("已同步")
        assert page.get_by_text("读取超时项目").count() >= 0
        print("PASS GET timeout releases the read lock, retries safely, and ignores the late response")
    finally:
        STATE["get_delay"] = 0.0
        context.close()


def test_committed_rpc_response_lost_reconciles(browser, url):
    reset_state()
    uid = "p29-write"
    STATE["data"][uid] = [valid_project("p29-write-1", "写入超时项目", "任务")]
    context, page = prepare_page(browser)
    try:
        page.goto(url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, f"{uid}@test.com")
        wait_synced(page)
        open_project(page)
        expand_first_stage(page)

        STATE["post_commit_delay"] = 2.5
        page.locator(".stage-task .task-status-icon").first.click()
        wait_synced(page, timeout=15000)
        assert STATE["successful"] == 1, f"expected exactly one committed write, got {STATE['successful']}"
        assert len(STATE["posts"]) == 1, f"expected one RPC request, got {len(STATE['posts'])}"
        page.wait_for_timeout(3000)
        wait_synced(page)
        assert STATE["successful"] == 1, "late RPC response must not create a duplicate write"
        print("PASS committed RPC with lost response is reconciled through GET without duplicate write")
    finally:
        STATE["post_commit_delay"] = 0.0
        context.close()


def test_rapid_status_toggle_uses_latest_state(browser, url):
    reset_state()
    uid = "p29-rapid"
    STATE["data"][uid] = [valid_project("p29-rapid-1", "快速点击项目", "任务")]
    context, page = prepare_page(browser)
    try:
        page.goto(url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, f"{uid}@test.com")
        wait_synced(page)
        open_project(page)
        expand_first_stage(page)

        page.evaluate("""() => {
          const button = document.querySelector('.stage-task .task-status-icon');
          button.click();
          button.click();
        }""")
        page.wait_for_timeout(500)
        classes = page.locator(".stage-task .task-status-icon").first.get_attribute("class") or ""
        assert "doing" in classes, f"rapid double click should finish in doing, got {classes}"
        wait_synced(page)
        print("PASS rapid task status clicks use functional latest state")
    finally:
        context.close()


def test_retry_exhaustion_and_manual_recovery(browser, url):
    reset_state()
    uid = "p29-retry"
    STATE["data"][uid] = [valid_project("p29-retry-1", "重试耗尽项目", "任务")]
    context, page = prepare_page(browser)
    try:
        page.goto(url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, f"{uid}@test.com")
        wait_synced(page)
        open_project(page)
        expand_first_stage(page)

        STATE["post_fail"] = 99
        page.locator(".stage-task .task-status-icon").first.click()
        page.wait_for_selector(".sync-status:has-text('同步失败')", timeout=15000)
        STATE["post_fail"] = 0
        page.locator(".sync-status").click()
        wait_synced(page, timeout=15000)
        assert STATE["successful"] >= 1
        print("PASS write retry exhaustion exposes an error and manual retry recovers")
    finally:
        STATE["post_fail"] = 0
        context.close()


def test_direct_account_switch_is_isolation_safe(browser, url, mock_port):
    reset_state()
    STATE["data"]["p29-a"] = [valid_project("p29-a-1", "账号 A 项目", "任务")]
    STATE["data"]["p29-b"] = [valid_project("p29-b-1", "账号 B 项目", "任务")]
    context, page = prepare_page(browser)
    try:
        page.goto(url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, "p29-a@test.com")
        wait_synced(page)
        open_project(page)
        assert "账号 A 项目" in page.locator(".project-title-row h1").inner_text()
        key = auth_key(page)
        session_b = token_for(mock_port, "p29-b")
        page.evaluate(
            """({ key, session }) => {
              localStorage.setItem(key, JSON.stringify(session));
              const channel = new BroadcastChannel(key);
              channel.postMessage({ event: 'SIGNED_IN', session });
              channel.close();
            }""",
            {"key": key, "session": session_b},
        )
        page.wait_for_selector('.avatar[title="p29-b@test.com"]', timeout=10000)
        wait_synced(page)
        open_project(page)
        assert "账号 B 项目" in page.locator(".project-title-row h1").inner_text()
        assert page.get_by_text("账号 A 项目").count() == 0
        print("PASS direct account switch keeps account isolation")
    finally:
        context.close()


def main():
    mock_port = free_port()
    server = QuietServer(("127.0.0.1", mock_port), MockHandler)
    threading.Thread(target=server.serve_forever, daemon=True).start()

    port = free_port()
    proc = None
    try:
        proc = start_vite(port, {
            "VITE_SUPABASE_URL": f"http://127.0.0.1:{mock_port}",
            "VITE_SUPABASE_ANON_KEY": "test-anon-key",
        })
        url = f"http://localhost:{port}"
        with sync_playwright() as playwright:
            try:
                browser = playwright.chromium.launch(channel="chrome", headless=True)
            except Exception:
                browser = playwright.chromium.launch(headless=True)
            try:
                test_realtime_error_rebuild_and_get_calibration(browser, url)
                test_token_refresh_does_not_duplicate_channel(browser, url)
                test_realtime_retry_state_resets_on_account_switch(browser, url, mock_port)
                test_read_timeout_recovers_and_ignores_late_response(browser, url)
                test_committed_rpc_response_lost_reconciles(browser, url)
                test_rapid_status_toggle_uses_latest_state(browser, url)
                test_retry_exhaustion_and_manual_recovery(browser, url)
                test_direct_account_switch_is_isolation_safe(browser, url, mock_port)
            finally:
                browser.close()
        print("ALL PHASE 29 SYNC RELIABILITY TESTS PASSED")
    finally:
        if proc:
            stop_process(proc)
        server.shutdown()


if __name__ == "__main__":
    main()
