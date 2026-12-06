"""Local Mock test for A+B read-only isolation.

A starts clean at v654, B at v82, C at v20. A and B log in and attempt a local
edit; every save_user_projects request is aborted. Cloud rows and versions must
remain unchanged, and cross-account project titles must not appear.

No real Supabase connection or write is made.
"""

import copy
import json
import sys
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))

import a_reset_common as A  # noqa: E402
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
from phase18_realtime_mock import edit_project_title  # noqa: E402
from real_supabase import install_rpc_recorder  # noqa: E402


def project_titles(page):
    page.locator('.sidebar .nav-item[data-nav="项目"]').first.click()
    page.wait_for_selector(".project-list-toolbar", timeout=10000)
    return page.locator(".project-list-grid .project-card-title").all_inner_texts()


def main():
    reset_state()
    a_uid, b_uid, c_uid = "up27ab-a", "up27ab-b", "up27ab-c"
    a_data = A.clean_projects()
    b_data = [valid_project("b-isolation", "B项目", "B任务")]
    c_data = [valid_project("c-isolation", "C项目", "C任务")]
    STATE["data"][a_uid] = a_data
    STATE["versions"][a_uid] = 654
    STATE["data"][b_uid] = b_data
    STATE["versions"][b_uid] = 82
    STATE["data"][c_uid] = c_data
    STATE["versions"][c_uid] = 20
    a_before = copy.deepcopy(a_data)
    b_before = copy.deepcopy(b_data)
    c_before = copy.deepcopy(c_data)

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
            errors_a, errors_b = [], []
            ctx_a, page_a = new_page(browser, errors_a, [])
            ctx_b, page_b = new_page(browser, errors_b, [])
            events = []
            phase_a = {"value": "ab-isolation-a"}
            phase_b = {"value": "ab-isolation-b"}
            install_rpc_recorder(page_a, "A", phase_a, events)
            install_rpc_recorder(page_b, "B", phase_b, events)
            aborted = []
            try:
                page_a.goto(url, wait_until="domcontentloaded")
                wait_app(page_a)
                login(page_a, f"{a_uid}@test.com")
                page_a.wait_for_selector(".sync-status:has-text('已同步')", timeout=20000)

                page_b.goto(url, wait_until="domcontentloaded")
                wait_app(page_b)
                login(page_b, f"{b_uid}@test.com")
                page_b.wait_for_selector(".sync-status:has-text('已同步')", timeout=20000)

                titles_a = project_titles(page_a)
                titles_b = project_titles(page_b)
                assert "A隔离测试项目" in titles_a, titles_a
                assert "B项目" not in titles_a, titles_a
                assert "B项目" in titles_b, titles_b
                assert "A隔离测试项目" not in titles_b, titles_b
                print("PASS Mock A+B isolation: UI titles do not cross accounts")

                handler = lambda route: (aborted.append(route.request.url), route.abort())
                page_a.route("**/rest/v1/rpc/save_user_projects*", handler)
                page_b.route("**/rest/v1/rpc/save_user_projects*", handler)
                edit_project_title(page_a, "A隔离测试项目", "A隔离测试项目-尝试")
                page_a.wait_for_timeout(1200)
                edit_project_title(page_b, "B项目", "B项目-尝试")
                page_b.wait_for_timeout(1200)
                assert aborted, "no save request was intercepted"
                assert STATE["data"][a_uid] == a_before, "A cloud data changed"
                assert STATE["data"][b_uid] == b_before, "B cloud data changed"
                assert STATE["data"][c_uid] == c_before, "C data changed"
                assert STATE["versions"][a_uid] == 654
                assert STATE["versions"][b_uid] == 82
                assert STATE["versions"][c_uid] == 20
                assert STATE["successful"] == 0, STATE["successful"]
                assert not [event for event in events if event.get("network") == "ok"], events
                assert A.validate_clean_projects(STATE["data"][a_uid])
                assert not errors_a and not errors_b, (errors_a, errors_b)
                print(f"PASS Mock A+B isolation: {len(aborted)} save request(s) aborted; "
                      "A/B/C rows and versions unchanged")
                print("ABORTED", json.dumps(aborted, ensure_ascii=False))
            finally:
                ctx_a.close()
                ctx_b.close()
                browser.close()
        print("ALL PHASE 27 A+B ISOLATION MOCK TESTS PASSED")
    finally:
        if proc:
            stop_process(proc)
        server.shutdown()


if __name__ == "__main__":
    main()
