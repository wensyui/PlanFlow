"""Mock test for a local pending edit plus a Realtime remote update.

Uses the Mock Supabase HTTP server and a routed Phoenix WebSocket. The scenario:
A holds its save request, B writes successfully, A receives a Realtime UPDATE,
A keeps its pending data, then resolves the CAS conflict with "keep both".

Run from the repository root:
    python tests/e2e/phase21_pending_conflict_mock.py
"""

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
from phase18_realtime_mock import RealtimeMock  # noqa: E402
from real_supabase import install_rpc_recorder  # noqa: E402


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


def wait_synced(page, timeout=20000):
    page.wait_for_selector(".sync-status:has-text('已同步')", timeout=timeout)


def project_titles(page):
    page.locator('.sidebar .nav-item[data-nav="项目"]').first.click()
    page.wait_for_selector(".project-list-toolbar", timeout=10000)
    return set(page.locator(".project-list-grid .project-card-title").all_inner_texts())


def test_pending_realtime_conflict(browser, url):
    reset_state()
    uid = "upc"
    STATE["data"][uid] = [valid_project("p1", "Mock基础项目", "任务")]
    STATE["versions"][uid] = 0
    errors_a, errors_b = [], []
    ctx_a, page_a = new_page(browser, errors_a, [])
    ctx_b, page_b = new_page(browser, errors_b, [])
    phase = {"value": "setup"}
    rpc_events = []
    install_rpc_recorder(page_a, "A", phase, rpc_events)
    install_rpc_recorder(page_b, "B", phase, rpc_events)
    mock_a = RealtimeMock()
    mock_b = RealtimeMock()
    ctx_a.route_web_socket("**/realtime/v1/websocket*", mock_a.handle)
    ctx_b.route_web_socket("**/realtime/v1/websocket*", mock_b.handle)
    held = []

    def hold_save(route):
        held.append(route)

    try:
        for page, mock in ((page_a, mock_a), (page_b, mock_b)):
            page.goto(url, wait_until="domcontentloaded")
            wait_app(page)
            login(page, f"{uid}@test.com")
            wait_synced(page)
            wait_until(lambda mock=mock: "UPDATE" in mock.binding_ids and mock.sockets,
                       20, "realtime subscription", page)

        assert STATE["versions"][uid] == 0
        page_a.route("**/rest/v1/rpc/save_user_projects*", hold_save)
        phase["value"] = "A-pending"
        edit_project_title(page_a, "A pending 修改")
        wait_until(lambda: held, 10, "A pending save held", page_a)
        assert STATE["versions"][uid] == 0
        assert project_titles(page_a) == {"A pending 修改"}

        phase["value"] = "B-edit"
        edit_project_title(page_b, "B 在线修改")
        wait_synced(page_b)
        assert STATE["versions"][uid] == 1
        assert STATE["successful"] == 1

        # The real server broadcasts B's UPDATE; deliver it to A only.
        mock_a.send_change(uid, "UPDATE", STATE["data"][uid], 1)
        wait_until(lambda: "云端有更新" in page_a.locator(".sync-status").inner_text(),
                   15, "A sees remote update pending", page_a)
        assert project_titles(page_a) == {"A pending 修改"}
        assert page_a.get_by_text("检测到同步冲突").count() == 0
        assert STATE["versions"][uid] == 1

        phase["value"] = "A-stale-submit"
        held.pop(0).continue_()
        page_a.unroute("**/rest/v1/rpc/save_user_projects*")
        page_a.wait_for_selector("text=检测到同步冲突", timeout=15000)
        phase["value"] = "A-merge"
        page_a.get_by_role("button", name="保留双方", exact=True).click()
        wait_synced(page_a, timeout=30000)
        assert STATE["versions"][uid] == 2
        assert STATE["successful"] == 2
        assert len(STATE["posts"]) == 3

        mock_b.send_change(uid, "UPDATE", STATE["data"][uid], 2)
        wait_until(lambda: len(project_titles(page_b)) == 2,
                   15, "B sees keep-both data", page_b)
        final_titles = project_titles(page_a)
        assert "A pending 修改" in final_titles
        assert any(title.startswith("B 在线修改（副本 ") for title in final_titles), final_titles

        for page in (page_a, page_b):
            page.reload(wait_until="domcontentloaded")
            wait_app(page)
            wait_synced(page)
        assert project_titles(page_a) == final_titles
        assert project_titles(page_b) == final_titles
        assert STATE["versions"][uid] == 2
        assert len(STATE["posts"]) == 3
        final_events = [event for event in rpc_events
                        if event.get("network") == "ok" and event.get("saved") is not None]
        assert [event["request_phase"] for event in final_events] == [
            "B-edit", "A-pending", "A-merge"
        ], final_events
        assert [event["phase"] for event in final_events] == [
            "B-edit", "A-stale-submit", "A-merge"
        ], final_events
        assert [event["saved"] for event in final_events] == [True, False, True], final_events
        assert [event["base"] for event in final_events] == [0, 0, 1], final_events
        assert [event["version"] for event in final_events] == [1, 1, 2], final_events
        assert not errors_a and not errors_b, (errors_a, errors_b)
        print("PASS Mock pending + Realtime conflict: pending kept, keep-both, 2 successful RPCs")
    finally:
        for route in held:
            try:
                route.abort()
            except Exception:
                pass
        ctx_a.close()
        ctx_b.close()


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
                test_pending_realtime_conflict(browser, url)
            finally:
                browser.close()
        print("ALL PHASE 21 PENDING CONFLICT MOCK TESTS PASSED")
    finally:
        if proc:
            stop_process(proc)
        server.shutdown()


if __name__ == "__main__":
    main()
