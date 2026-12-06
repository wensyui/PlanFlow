"""Mock Realtime tests for the INSERT/UPDATE handlers.

Uses Playwright's WebSocket routing to emulate the Supabase Realtime Phoenix
protocol against the local Mock Supabase HTTP server. No real Supabase
connection is made.

Run from the repository root:
    python tests/e2e/phase18_realtime_mock.py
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


def wait_until(predicate, timeout=10.0, message="condition", page=None):
    deadline = time.time() + timeout
    while time.time() < deadline:
        if predicate():
            return
        if page is not None:
            page.wait_for_timeout(100)  # pump Playwright's WebSocket callbacks
        else:
            time.sleep(0.1)
    raise AssertionError(f"timeout waiting for {message}")


class RealtimeMock:
    def __init__(self):
        self.binding_ids = {}
        self.sockets = []
        self.joins = []

    def handle(self, websocket):
        self.sockets.append(websocket)
        def on_message(message):
            try:
                data = json.loads(message)
            except Exception:
                return
            if not (isinstance(data, list) and len(data) >= 5 and data[3] == "phx_join"):
                return
            try:
                join_ref, ref, topic, _, payload = data
                bindings = payload.get("config", {}).get("postgres_changes", [])
                response = []
                for index, binding in enumerate(bindings):
                    binding_id = index + 1
                    self.binding_ids[binding.get("event")] = binding_id
                    response.append({"id": binding_id, **binding})
                self.joins.append(topic)
                websocket.send(json.dumps([
                    join_ref, ref, topic, "phx_reply",
                    {"status": "ok", "response": {"postgres_changes": response}},
                ]))
            except Exception:
                pass

        websocket.on_message(on_message)

    def send_change(self, uid, event_type, projects, version):
        assert self.sockets, "Realtime socket is not connected"
        binding_id = self.binding_ids.get(event_type)
        assert binding_id, f"missing binding for {event_type}"
        updated_at = "2026-12-05T00:00:00Z"
        STATE["data"][uid] = projects
        STATE["versions"][uid] = version
        event = [
            None, None, f"realtime:planflow-{uid}", "postgres_changes",
            {
                "ids": [binding_id],
                "data": {
                    "schema": "public",
                    "table": "user_projects",
                    "commit_timestamp": updated_at,
                    "type": event_type,
                    "errors": None,
                    "columns": [
                        {"name": "user_id", "type": "uuid"},
                        {"name": "projects", "type": "jsonb"},
                        {"name": "version", "type": "int8"},
                        {"name": "updated_at", "type": "timestamptz"},
                    ],
                    "record": {
                        "user_id": uid,
                        "projects": projects,
                        "version": version,
                        "updated_at": updated_at,
                    },
                    "old_record": {"user_id": uid},
                },
            },
        ]
        self.sockets[-1].send(json.dumps(event))


def open_project_list(page):
    page.locator('.sidebar .nav-item[data-nav="项目"]').first.click()
    page.wait_for_selector(".project-list-toolbar", timeout=10000)


def project_titles(page):
    open_project_list(page)
    return set(page.locator(".project-list-grid .project-card-title").all_inner_texts())


def edit_project_title(page, current, next_title):
    open_project_list(page)
    card = page.locator(".project-list-grid .project-card", has_text=current).first
    card.locator(".project-card-actions .menu-wrap > button").click()
    page.locator(".project-menu").get_by_role("button", name="编辑项目", exact=True).click()
    page.wait_for_selector("text=编辑项目", timeout=5000)
    page.locator('input[name="title"]').fill(next_title)
    page.get_by_role("button", name="保存修改", exact=True).click()


def test_insert_update_and_duplicates(browser, url):
    reset_state()
    uid = "urt"
    STATE["data"][uid] = []
    STATE["versions"][uid] = 0
    context, page = new_page(browser, [], [])
    get_count = [0]
    realtime = RealtimeMock()

    def on_request(request):
        if request.method == "GET" and "/rest/v1/user_projects" in request.url:
            get_count[0] += 1

    page.on("request", on_request)
    context.route_web_socket("**/realtime/v1/websocket*", realtime.handle)
    try:
        page.goto(url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, f"{uid}@test.com")
        wait_until(lambda: page.locator(".sync-status").inner_text().startswith("已同步"), 15, "initial sync", page)
        wait_until(lambda: "INSERT" in realtime.binding_ids and len(realtime.sockets) >= 1, 20, "realtime join", page)
        baseline_gets = get_count[0]

        project = valid_project("rt-1", "实时项目", "实时任务")
        realtime.send_change(uid, "INSERT", [project], 1)
        wait_until(lambda: "实时项目" in project_titles(page), 15, "INSERT applied", page)
        wait_until(lambda: get_count[0] >= baseline_gets + 1, 10, "INSERT refresh GET", page)
        after_insert_gets = get_count[0]

        realtime.send_change(uid, "INSERT", [project], 1)
        page.wait_for_timeout(500)
        assert get_count[0] == after_insert_gets, "duplicate INSERT must not trigger another GET"

        updated = valid_project("rt-1", "实时更新项目", "实时任务")
        realtime.send_change(uid, "UPDATE", [updated], 2)
        wait_until(lambda: "实时更新项目" in project_titles(page), 15, "UPDATE applied", page)
        after_update_gets = get_count[0]
        assert after_update_gets == after_insert_gets, "UPDATE must not trigger an extra GET"

        realtime.send_change(uid, "UPDATE", [updated], 2)
        page.wait_for_timeout(500)
        assert get_count[0] == after_update_gets, "duplicate UPDATE must not trigger a GET"
        assert STATE["posts"] == [], "Realtime events must not create RPC writes"
        print("PASS Mock Realtime INSERT/UPDATE/duplicate: GET only on INSERT, no RPC")

        # A local pending edit must not be overwritten by a newer remote event.
        context.route("**/rest/v1/rpc/save_user_projects", lambda route: route.abort())
        edit_project_title(page, "实时更新项目", "本地待同步项目")
        page.wait_for_selector(".sync-status:has-text('同步失败')", timeout=15000)
        # Re-send a newer remote state while the local edit is pending.
        remote = valid_project("rt-1", "远端新项目", "实时任务")
        realtime.send_change(uid, "INSERT", [remote], 3)
        wait_until(lambda: page.get_by_text("本地待同步项目").count() > 0, 10, "pending local title kept", page)
        assert page.get_by_text("远端新项目").count() == 0
        assert STATE["successful"] == 0, "no local pending write may succeed while blocked"
        print("PASS Mock Realtime pending data is not overwritten by remote event")
    finally:
        context.close()


def test_disconnect_and_subscription_failure_fallback(browser, url):
    reset_state()
    uid = "urf"
    STATE["data"][uid] = []
    STATE["versions"][uid] = 0
    context, page = new_page(browser, [], [])
    realtime = RealtimeMock()
    get_count = [0]

    def on_request(request):
        if request.method == "GET" and "/rest/v1/user_projects" in request.url:
            get_count[0] += 1

    page.on("request", on_request)
    context.route_web_socket("**/realtime/v1/websocket*", realtime.handle)
    try:
        page.goto(url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, f"{uid}@test.com")
        wait_until(lambda: page.locator(".sync-status").inner_text().startswith("已同步"), 15, "initial sync", page)
        wait_until(lambda: realtime.joins, 20, "realtime join", page)
        page.wait_for_timeout(500)
        baseline_gets = get_count[0]

        # Simulate a receiver disconnect: close the socket and update only the
        # server state, without sending a postgres_changes event.
        remote = [valid_project("rf-1", "断线补拉项目", "任务")]
        STATE["data"][uid] = remote
        STATE["versions"][uid] = 1
        realtime.sockets[-1].close()
        page.evaluate("window.dispatchEvent(new Event('online'))")
        wait_until(lambda: "断线补拉项目" in project_titles(page), 15, "disconnect GET fallback", page)
        assert get_count[0] > baseline_gets, "disconnect fallback must use GET"
        assert STATE["posts"] == [], "disconnect fallback must not write"
        print("PASS Mock disconnect fallback recovers via GET without RPC")
    finally:
        context.close()

    reset_state()
    uid2 = "urs"
    STATE["data"][uid2] = []
    STATE["versions"][uid2] = 0
    context, page = new_page(browser, [], [])
    get_count = [0]

    def on_request2(request):
        if request.method == "GET" and "/rest/v1/user_projects" in request.url:
            get_count[0] += 1

    page.on("request", on_request2)
    try:
        page.goto(url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, f"{uid2}@test.com")
        wait_until(lambda: page.locator(".sync-status").inner_text().startswith("已同步"), 15, "initial sync", page)
        page.wait_for_timeout(500)
        baseline_gets = get_count[0]

        remote = [valid_project("rs-1", "订阅失败补拉项目", "任务")]
        STATE["data"][uid2] = remote
        STATE["versions"][uid2] = 1
        page.evaluate("window.dispatchEvent(new Event('online'))")
        wait_until(lambda: "订阅失败补拉项目" in project_titles(page), 15, "subscription fallback", page)
        assert get_count[0] > baseline_gets, "subscription failure must use GET fallback"
        assert STATE["posts"] == [], "subscription fallback must not write"
        print("PASS Mock subscription failure falls back to GET without RPC")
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
                test_insert_update_and_duplicates(browser, url)
                test_disconnect_and_subscription_failure_fallback(browser, url)
            finally:
                browser.close()
        print("ALL PHASE 18 REALTIME MOCK TESTS PASSED")
    finally:
        if proc:
            stop_process(proc)
        server.shutdown()


if __name__ == "__main__":
    main()
