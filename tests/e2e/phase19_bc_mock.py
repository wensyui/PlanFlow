"""Mock B/C account isolation and switch tests.

No real Supabase connection. This covers account-scoped data, ACK keys and
same-context switching; real Realtime isolation is covered by real_supabase.py.

Run from the repository root:
    python tests/e2e/phase19_bc_mock.py
"""

import json
import sys
import threading
import time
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
    reset_state,
    start_vite,
    stop_process,
    valid_project,
    wait_app,
)
from phase2_sync import edit_project_title  # noqa: E402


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


class SwitchRealtimeMock:
    """Minimal Phoenix mock that records ordered joins/leaves and injects frames."""

    def __init__(self):
        self.joins = []
        self.leaves = []
        self.sockets = []
        self.topic_events = []

    def active_topics(self):
        active = set()
        for action, topic in self.topic_events:
            if action == "join":
                active.add(topic)
            else:
                active.discard(topic)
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
                bindings = payload.get("config", {}).get("postgres_changes", [])
                response = [{"id": index + 1, **binding}
                            for index, binding in enumerate(bindings)]
                self.joins.append(topic)
                self.topic_events.append(("join", topic))
                websocket.send(json.dumps([
                    join_ref, ref, topic, "phx_reply",
                    {"status": "ok", "response": {"postgres_changes": response}},
                ]))
            elif data[3] == "phx_leave":
                self.leaves.append(data[2])
                self.topic_events.append(("leave", data[2]))
                websocket.send(json.dumps([
                    data[0], data[1], data[2], "phx_reply",
                    {"status": "ok", "response": {}},
                ]))

        websocket.on_message(on_message)

    def send_event(self, topic, event_type="UPDATE"):
        assert self.sockets, "no realtime socket"
        self.sockets[-1].send(json.dumps([
            None, None, topic, "postgres_changes",
            {"ids": [1], "data": {"type": event_type, "record": {}, "columns": []}},
        ]))



def wait_synced(page, timeout=20000):
    page.wait_for_selector(".sync-status:has-text('已同步')", timeout=timeout)


def project_titles(page):
    page.locator('.sidebar .nav-item[data-nav="项目"]').first.click()
    page.wait_for_selector(".project-list-toolbar", timeout=10000)
    return set(page.locator(".project-list-grid .project-card-title").all_inner_texts())


def ui_logout(page):
    page.locator(".nav-item", has_text="退出登录").first.click()
    page.wait_for_selector('.nav-item:has-text("登录")', timeout=15000)


def test_bc_data_isolation(browser, url):
    reset_state()
    STATE["data"]["b"] = [valid_project("bc-b", "B隔离项目", "B任务")]
    STATE["data"]["c"] = [valid_project("bc-c", "C隔离项目", "C任务")]
    STATE["versions"]["b"] = 0
    STATE["versions"]["c"] = 0
    errors_b, errors_c = [], []
    ctx_b, page_b = new_page(browser, errors_b, [])
    ctx_c, page_c = new_page(browser, errors_c, [])
    try:
        for page, email in ((page_b, "b@test.com"), (page_c, "c@test.com")):
            page.goto(url, wait_until="domcontentloaded")
            wait_app(page)
            login(page, email)
            wait_synced(page)
        assert project_titles(page_b) == {"B隔离项目"}
        assert project_titles(page_c) == {"C隔离项目"}

        edit_project_title(page_b, "B隔离更新")
        wait_synced(page_b)
        assert STATE["versions"]["b"] == 1
        assert STATE["versions"]["c"] == 0
        assert project_titles(page_c) == {"C隔离项目"}
        assert [p for p in STATE["posts"] if p["uid"] == "c"] == []

        edit_project_title(page_c, "C隔离更新")
        wait_synced(page_c)
        assert STATE["versions"]["c"] == 1
        assert STATE["versions"]["b"] == 1
        assert project_titles(page_b) == {"B隔离更新"}
        assert any(p["uid"] == "b" for p in STATE["posts"])
        assert not errors_b and not errors_c, (errors_b, errors_c)
        print("PASS Mock B/C data isolation: no cross data or RPC")
    finally:
        ctx_b.close()
        ctx_c.close()


def test_bc_switch_same_context(browser, url):
    reset_state()
    STATE["data"]["b"] = [valid_project("switch-b", "B切换项目", "B任务")]
    STATE["data"]["c"] = [valid_project("switch-c", "C切换项目", "C任务")]
    STATE["versions"]["b"] = 0
    STATE["versions"]["c"] = 0
    errors = []
    context, page = new_page(browser, errors, [])
    mock = SwitchRealtimeMock()
    context.route_web_socket("**/realtime/v1/websocket*", mock.handle)
    try:
        page.goto(url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, "b@test.com")
        wait_synced(page)
        wait_until(lambda: any("planflow-b" in topic for topic in mock.joins),
                   20, "B subscription", page)
        b_topic = next(topic for topic in mock.joins if "planflow-b" in topic)
        assert mock.active_topics() == {b_topic}, mock.active_topics()
        assert project_titles(page) == {"B切换项目"}
        leave_marker = len(mock.topic_events)

        ui_logout(page)
        login(page, "c@test.com")
        wait_synced(page)
        wait_until(lambda: any("planflow-c" in topic for topic in mock.joins),
                   20, "C subscription", page)
        c_topic = next(topic for topic in mock.joins if "planflow-c" in topic)
        wait_until(lambda: mock.active_topics() == {c_topic},
                   20, "old B topic left and C topic active", page)
        assert ("leave", b_topic) in mock.topic_events[leave_marker:], \
            (b_topic, mock.topic_events[leave_marker:])
        assert project_titles(page) == {"C切换项目"}

        titles = project_titles(page)
        assert "B切换项目" not in titles
        keys = page.evaluate("Object.keys(localStorage)")
        assert "planflow-v2-cloud-ack:b" in keys
        assert "planflow-v2-cloud-ack:c" in keys
        assert not [key for key in keys if key.startswith("planflow-v2-cloud-draft:")]
        assert [p for p in STATE["posts"] if p["uid"] == "c"] == []
        assert not errors, errors
        print("PASS Mock B/C same-context switch: old topic left, C topic active, data/ACK isolated")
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
                test_bc_data_isolation(browser, url)
                test_bc_switch_same_context(browser, url)
            finally:
                browser.close()
        print("ALL PHASE 19 B/C MOCK TESTS PASSED")
    finally:
        if proc:
            stop_process(proc)
        server.shutdown()


if __name__ == "__main__":
    main()
