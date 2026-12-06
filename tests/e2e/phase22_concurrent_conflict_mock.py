"""Mock test for two online writers racing on the same cloud base version.

Both contexts hold their save request before either response. Releasing both
must produce exactly one CAS success and one stale-base failure; the loser
auto-merges the disjoint project edits and uploads one merged document.

Run from the repository root:
    python tests/e2e/phase22_concurrent_conflict_mock.py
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
from phase18_realtime_mock import RealtimeMock, edit_project_title  # noqa: E402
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


def test_concurrent_conflict(browser, url):
    reset_state()
    uid = "ucc"
    STATE["data"][uid] = [
        valid_project("cc1", "Mock并发一", "任务一"),
        valid_project("cc2", "Mock并发二", "任务二"),
    ]
    STATE["versions"][uid] = 0
    errors_a, errors_b = [], []
    ctx_a, page_a = new_page(browser, errors_a, [])
    ctx_b, page_b = new_page(browser, errors_b, [])
    mock_a = RealtimeMock()
    mock_b = RealtimeMock()
    ctx_a.route_web_socket("**/realtime/v1/websocket*", mock_a.handle)
    ctx_b.route_web_socket("**/realtime/v1/websocket*", mock_b.handle)
    phase = {"value": "setup"}
    rpc_events = []
    install_rpc_recorder(page_a, "A", phase, rpc_events)
    install_rpc_recorder(page_b, "B", phase, rpc_events)
    held = []
    held_once = {"A": False, "B": False}

    def hold_a(route):
        if held_once["A"]:
            route.continue_()
            return
        held_once["A"] = True
        held.append(("A", route))

    def hold_b(route):
        if held_once["B"]:
            route.continue_()
            return
        held_once["B"] = True
        held.append(("B", route))

    try:
        for page, mock in ((page_a, mock_a), (page_b, mock_b)):
            page.goto(url, wait_until="domcontentloaded")
            wait_app(page)
            login(page, f"{uid}@test.com")
            wait_synced(page)
            wait_until(lambda mock=mock: "UPDATE" in mock.binding_ids and mock.sockets,
                       20, "realtime subscription", page)

        assert STATE["versions"][uid] == 0
        page_a.route("**/rest/v1/rpc/save_user_projects*", hold_a)
        phase["value"] = "A-edit"
        edit_project_title(page_a, "Mock并发一", "Mock并发一-A")
        wait_until(lambda: any(label == "A" for label, _ in held),
                   10, "A save held", page_a)

        page_b.route("**/rest/v1/rpc/save_user_projects*", hold_b)
        phase["value"] = "B-edit"
        edit_project_title(page_b, "Mock并发二", "Mock并发二-B")
        wait_until(lambda: any(label == "B" for label, _ in held),
                   10, "B save held", page_b)

        assert [label for label, _ in held] == ["A", "B"]
        assert STATE["versions"][uid] == 0
        assert STATE["posts"] == []
        print("PASS Mock concurrency precondition: both save requests held at base 0")

        phase["value"] = "concurrent-release"
        for _, route in held:
            route.continue_()
        held.clear()
        page_a.unroute("**/rest/v1/rpc/save_user_projects*")
        page_b.unroute("**/rest/v1/rpc/save_user_projects*")

        wait_until(lambda: len([event for event in rpc_events
                                if event.get("network") == "ok" and event.get("saved") is not None
                                and event.get("base") == 0]) == 2,
                   20, "two stale-base responses", page_a)
        initial = [event for event in rpc_events
                   if event.get("network") == "ok" and event.get("saved") is not None
                   and event.get("base") == 0]
        assert sorted(event["saved"] for event in initial) == [False, True], initial
        assert all(event["version"] == 1 for event in initial)
        assert max(event["request_at"] for event in initial) < \
            min(event["response_at"] for event in initial), initial
        assert sorted(event["request_phase"] for event in initial) == ["A-edit", "B-edit"]
        loser = next(event for event in initial if event["saved"] is False)
        print("PASS Mock concurrency: both requests initiated before any response, one CAS loss")

        wait_until(lambda: len([event for event in rpc_events
                                if event.get("network") == "ok" and event.get("saved") is True
                                and event.get("base") == 1]) == 1,
                   20, "auto-merge RPC", page_a)
        merge_event = [event for event in rpc_events
                       if event.get("network") == "ok" and event.get("saved") is True
                       and event.get("base") == 1][0]
        assert merge_event["page"] == loser["page"], (loser, merge_event)
        assert merge_event["version"] == 2
        assert STATE["versions"][uid] == 2
        assert STATE["successful"] == 2
        assert len(STATE["posts"]) == 3
        final_titles = {p["title"] for p in STATE["data"][uid]}
        assert final_titles == {"Mock并发一-A", "Mock并发二-B"}, final_titles

        mock_a.send_change(uid, "UPDATE", STATE["data"][uid], 2)
        mock_b.send_change(uid, "UPDATE", STATE["data"][uid], 2)
        wait_until(lambda: project_titles(page_a) == {"Mock并发一-A", "Mock并发二-B"},
                   15, "A converges", page_a)
        wait_until(lambda: project_titles(page_b) == {"Mock并发一-A", "Mock并发二-B"},
                   15, "B converges", page_b)

        for page in (page_a, page_b):
            page.reload(wait_until="domcontentloaded")
            wait_app(page)
            wait_synced(page)
        assert project_titles(page_a) == {"Mock并发一-A", "Mock并发二-B"}
        assert project_titles(page_b) == {"Mock并发一-A", "Mock并发二-B"}
        assert STATE["versions"][uid] == 2
        assert len(STATE["posts"]) == 3
        assert not errors_a and not errors_b, (errors_a, errors_b)
        print("PASS Mock concurrent conflict: keep both edits via auto-merge, final version +2")
    finally:
        for _, route in held:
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
                test_concurrent_conflict(browser, url)
            finally:
                browser.close()
        print("ALL PHASE 22 CONCURRENT CONFLICT MOCK TESTS PASSED")
    finally:
        if proc:
            stop_process(proc)
        server.shutdown()


if __name__ == "__main__":
    main()
