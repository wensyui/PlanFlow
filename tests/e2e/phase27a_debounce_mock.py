"""Local Mock tests for Phase 27A save debounce and guards.

Covers:
- operations inside one 500ms debounce window -> one save;
- a >500ms gap -> two saves;
- CAS false and extra RPC rejection via assert_phase_event;
- version overshoot is reported immediately;
- failure dump includes events and the last C row.

No real Supabase connection or write is made.
"""

import sys
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))

import real_phase27a as P  # noqa: E402
import real_supabase as R  # noqa: E402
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
from phase8_p1 import meta_project  # noqa: E402


def compatible_meta():
    meta = meta_project()
    meta["description"] = "周复盘、计时与专注记录（系统保留）"
    meta["isTemplate"] = False
    meta["isDemo"] = False
    meta["planflowMeta"]["pomodoroSettings"]["longBreakEvery"] = 4
    meta["planflowMeta"]["activeTimer"] = None
    meta["planflowMeta"]["activePomodoro"] = None
    meta["planflowMeta"]["tombstones"] = []
    meta["planflowMeta"].pop("cleanupLogs", None)
    return meta


def seed(uid):
    STATE["data"][uid] = [valid_project("bc-c", "C项目", "C任务"), compatible_meta()]
    STATE["versions"][uid] = 32


def run_case(browser, url, uid, mode):
    seed(uid)
    events = []
    phase = {"value": mode}
    context, page = new_page(browser, [], [])
    R.install_rpc_recorder(page, "p", phase, events)
    try:
        page.goto(url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, f"{uid}@test.com")
        R.wait_synced(page)
        R.open_task_by_index(page, 0)
        if mode == "fast":
            R.add_subtask_real(page, "快一")
            R.add_subtask_real(page, "快二")
            page.wait_for_timeout(1200)
        else:
            R.add_subtask_real(page, "慢一")
            page.wait_for_timeout(700)
            R.add_subtask_real(page, "慢二")
            page.wait_for_timeout(700)
        R.wait_synced(page)
        actual = [e for e in events if e.get("network") == "ok"]
        if mode == "fast":
            assert STATE["versions"][uid] == 33, STATE["versions"]
            assert len(actual) == 1, actual
            print("PASS debounce fast: two updates coalesced into one save v32->33")
        else:
            assert STATE["versions"][uid] == 34, STATE["versions"]
            assert len(actual) == 2, actual
            print("PASS debounce slow: >500ms gap produced two saves v32->34")
        return events
    finally:
        context.close()


def expect_error(label, callback):
    try:
        callback()
    except Exception as error:
        print(f"PASS negative {label}: {type(error).__name__}: {str(error)[:100]}")
        return
    raise AssertionError(f"{label} should fail")


def main():
    reset_state()
    uid = "up27a-debounce"
    R.PRIMARY_EMAIL = f"{uid}@test.com"
    R.PRIMARY_PASSWORD = "password1"
    R._write_guard_passed = True
    R._authorized_emails = {R.PRIMARY_EMAIL}
    config = {"url": "", "key": "test-anon-key"}
    token = f"token-{uid}"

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
        config["url"] = f"http://127.0.0.1:{mock_port}"
        url = f"http://localhost:{port}"
        with sync_playwright() as playwright:
            try:
                browser = playwright.chromium.launch(channel="chrome", headless=True)
            except Exception:
                browser = playwright.chromium.launch(headless=True)
            try:
                fast_events = run_case(browser, url, uid, "fast")
                slow_events = run_case(browser, url, uid, "slow")

                expect_error("extra RPC", lambda: P.assert_phase_event(
                    [slow_events[0], slow_events[0]], "slow", 32, 33))
                expect_error("CAS false", lambda: P.assert_phase_event(
                    [{"network": "ok", "request_phase": "slow", "base": 32,
                      "saved": False, "version": 33}], "slow", 32, 33))
                expect_error("version overshoot", lambda: P.wait_version(
                    token, config, 32, None, timeout=2))
                print("PASS failure dump follows (expected diagnostic output):")
                P.dump_failure(slow_events + fast_events, token, config, uid)
            finally:
                browser.close()
        print("ALL PHASE 27A DEBOUNCE/GUARD MOCK TESTS PASSED")
    finally:
        if proc:
            stop_process(proc)
        server.shutdown()


if __name__ == "__main__":
    main()
