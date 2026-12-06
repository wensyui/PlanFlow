"""Mock E2E for automatic-merge no-op and cross-missing preservation.

Two contexts use the same account. A holds a local pending import in its save
request. B edits/imports remote data while A is pending. Releasing A's stale
request triggers pendingConflictFromRemote -> automatic merge:

- merged == remote (A changed, B unchanged): no third save;
- merged == base with changed remote: save the union [A, B];
- cross-missing base=[A,B], local=[A,C], remote=[B,D]: save [A,B,C,D].

No valid one-sided project may be silently discarded.

Run from the repository root:
    python tests/e2e/phase24_auto_merge_noop.py
"""

import json
import shutil
import sys
import tempfile
import threading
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
from phase18_realtime_mock import edit_project_title  # noqa: E402
from phase8_p1 import meta_project  # noqa: E402


def project_titles(page):
    page.locator('.sidebar .nav-item[data-nav="项目"]').first.click()
    page.wait_for_selector(".project-list-toolbar", timeout=10000)
    return set(page.locator(".project-list-grid .project-card-title").all_inner_texts())


def wait_synced(page, timeout=20000):
    page.wait_for_selector(".sync-status:has-text('已同步')", timeout=timeout)


def run_case(browser, url, uid, scenario):
    reset_state()
    tmp_dir = Path(tempfile.mkdtemp(prefix="planflow-p24-"))
    project_a = valid_project("merge-a", "项目A", "任务A")
    project_b = valid_project("merge-b", "项目B", "任务B")
    project_c = valid_project("merge-c", "项目C", "任务C")
    project_d = valid_project("merge-d", "项目D", "任务D")
    meta = meta_project()
    meta["description"] = "周复盘、计时与专注记录（系统保留）"
    meta["isTemplate"] = False
    meta["isDemo"] = False
    meta["planflowMeta"]["pomodoroSettings"]["longBreakEvery"] = 4
    meta["planflowMeta"].pop("cleanupLogs", None)
    cloud = [project_a, project_b, meta]
    STATE["data"][uid] = cloud
    STATE["versions"][uid] = 10

    errors_main, errors_remote = [], []
    ctx_main, page_main = new_page(browser, errors_main, [])
    ctx_remote, page_remote = new_page(browser, errors_remote, [])
    held = []

    def hold_save(route):
        held.append(route)

    try:
        page_main.goto(url, wait_until="domcontentloaded")
        wait_app(page_main)
        login(page_main, f"{uid}@test.com")
        wait_synced(page_main)
        page_main.route("**/rest/v1/rpc/save_user_projects*", hold_save)

        # Main has a pending document containing A (and C in the cross case).
        local_projects = [project_a] + ([project_c] if scenario == "cross" else [])
        page_main.get_by_role("button", name="设置与数据").first.click()
        page_main.wait_for_selector(".settings-panel", timeout=10000)
        pending_file = tmp_dir / f"{uid}-pending.json"
        pending_file.write_text(json.dumps(local_projects, ensure_ascii=False), encoding="utf-8")
        page_main.locator('input[type="file"]').set_input_files(str(pending_file))
        page_main.wait_for_selector("text=确认导入数据", timeout=10000)
        page_main.get_by_role("button", name="确认导入").click()
        page_main.wait_for_selector("text=确认导入数据", state="detached", timeout=10000)
        page_main.wait_for_selector(".toast:has-text('正在同步云端')", timeout=5000)
        assert held, "main stale save must be held"

        # Remote changes cloud while main's stale save is still pending.
        page_remote.goto(url, wait_until="domcontentloaded")
        wait_app(page_remote)
        login(page_remote, f"{uid}@test.com")
        wait_synced(page_remote)
        if scenario == "remote":
            edit_project_title(page_remote, "项目A", "项目A-远端")
        else:
            remote_projects = [project_b] + ([project_d] if scenario == "cross" else [])
            page_remote.get_by_role("button", name="设置与数据").first.click()
            page_remote.wait_for_selector(".settings-panel", timeout=10000)
            remote_file = tmp_dir / f"{uid}-remote.json"
            remote_file.write_text(json.dumps(remote_projects, ensure_ascii=False), encoding="utf-8")
            page_remote.locator('input[type="file"]').set_input_files(str(remote_file))
            page_remote.wait_for_selector("text=确认导入数据", timeout=10000)
            page_remote.get_by_role("button", name="确认导入").click()
            page_remote.wait_for_selector("text=确认导入数据", state="detached", timeout=10000)
        wait_synced(page_remote)
        assert STATE["versions"][uid] == 11, STATE["versions"][uid]
        assert STATE["successful"] == 1, STATE["successful"]

        # Release the stale request: CAS fails, auto-merge should be a no-op.
        held.pop(0).continue_()
        page_main.unroute("**/rest/v1/rpc/save_user_projects*")
        wait_synced(page_main, timeout=25000)
        assert page_main.get_by_text("检测到同步冲突").count() == 0
        if scenario == "remote":
            assert STATE["versions"][uid] == 11, "merged==remote must not save"
            assert STATE["successful"] == 1
            assert len(STATE["posts"]) == 2, STATE["posts"]
            titles = project_titles(page_main)
            assert titles == {"项目A-远端", "项目B"}, titles
        else:
            assert STATE["versions"][uid] == 12, "merged==base-with-different-remote must save the union"
            assert STATE["successful"] == 2
            assert len(STATE["posts"]) == 3, STATE["posts"]
            titles = project_titles(page_main)
            if scenario == "base-cross":
                assert titles == {"项目A", "项目B"}, titles
            else:
                assert titles == {"项目A", "项目B", "项目C", "项目D"}, titles
        print(f"PASS auto-merge ({scenario}): no silent project loss")
    finally:
        for route in held:
            try:
                route.abort()
            except Exception:
                pass
        ctx_main.close()
        ctx_remote.close()
        shutil.rmtree(tmp_dir, ignore_errors=True)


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
                run_case(browser, url, "up24remote", "remote")
                run_case(browser, url, "up24base", "base-cross")
                run_case(browser, url, "up24cross", "cross")
            finally:
                browser.close()
        print("ALL PHASE 24 AUTO-MERGE NO-OP/CROSS TESTS PASSED")
    finally:
        if proc:
            stop_process(proc)
        server.shutdown()


if __name__ == "__main__":
    main()
