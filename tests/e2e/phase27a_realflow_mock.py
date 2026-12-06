"""Run the actual Phase 27A real-flow functions against the local Mock.

This validates real_phase27a.py flow order, phase labels, wait_version, final
data and C v20 restore without connecting to real Supabase.

C starts at v32 with the business data from the approved v20 backup. Expected:
reviews 32->33, checkin 33->38, timer 38->49, restore 49->50.
"""

import copy
import json
import sys
import tempfile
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
    new_page,
    reset_state,
    start_vite,
    stop_process,
    valid_project,
    wait_app,
)
from phase8_p1 import meta_project  # noqa: E402

META_ID = "__planflow_meta__"
BACKUP = Path(__file__).resolve().parent / ".c-backups" / "c-pre-27a-v20-1796572168.json"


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


def main():
    reset_state()
    backup = json.loads(BACKUP.read_text(encoding="utf-8"))
    c_projects = copy.deepcopy(backup["row"]["projects"])
    uid = "up27a-realflow-c"
    b_uid, a_uid = "up27a-realflow-b", "up27a-realflow-a"
    STATE["data"][uid] = copy.deepcopy(c_projects)
    STATE["versions"][uid] = 32
    STATE["data"][b_uid] = [valid_project("b-project", "B项目", "B任务")]
    STATE["versions"][b_uid] = 82
    STATE["data"][a_uid] = [valid_project("a-clean", "A隔离测试项目", "A任务"), compatible_meta()]
    STATE["versions"][a_uid] = 655
    b_before = copy.deepcopy(STATE["data"][b_uid])
    a_before = copy.deepcopy(STATE["data"][a_uid])

    R._write_guard_passed = True
    R._authorized_emails = {f"{uid}@test.com"}
    R.PRIMARY_EMAIL = f"{uid}@test.com"
    R.PRIMARY_PASSWORD = "password1"
    config = {
        "url": "http://127.0.0.1:0",
        "key": "test-anon-key",
        "email_c": R.PRIMARY_EMAIL,
        "password_c": "password1",
    }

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
        token = f"token-{uid}"
        with sync_playwright() as playwright:
            try:
                browser = playwright.chromium.launch(channel="chrome", headless=True)
            except Exception:
                browser = playwright.chromium.launch(headless=True)
            try:
                events = []
                phase = {"value": "init"}
                tmp_dir = Path(tempfile.mkdtemp(prefix="planflow-p27a-flow-"))
                P.reviews_flow(browser, url, uid, config["email_c"], config["password_c"], token, config, events, phase)
                P.checkin_flow(browser, url, uid, config["email_c"], config["password_c"], token, config, events, phase)
                P.timer_flow(browser, url, uid, config["email_c"], config["password_c"], token, config, events, phase,
                             tmp_dir)
                assert STATE["versions"][uid] == 49, STATE["versions"]
                actual = [e for e in events if e.get("network") == "ok"]
                expected = [
                    "reviews-save", "checkin-create", "checkin-record-1", "checkin-record-2",
                    "checkin-edit", "checkin-delete", "timer-import", "timer-start", "timer-end",
                    "timer-subtask-1", "timer-subtask-2", "timer-subtask-3", "timer-note-add",
                    "timer-note-edit", "timer-reorder", "timer-archive", "timer-restore",
                ]
                assert [e.get("request_phase") for e in actual] == expected, actual
                assert [e.get("base") for e in actual] == list(range(32, 49)), actual
                assert [e.get("version") for e in actual] == list(range(33, 50)), actual
                print("PASS real-flow Mock: 17 phase events, v32->v49")
                print("EVENTS", json.dumps(events, ensure_ascii=False, default=str))

                restore_ctx, restore_page = new_page(browser, [], [])
                try:
                    restore_page.goto(url, wait_until="domcontentloaded")
                    wait_app(restore_page)
                    P.ui_login(restore_page, config["email_c"], config["password_c"])
                    R.wait_synced(restore_page)
                    P.import_ui(restore_page, backup["row"]["projects"], tmp_dir, "c-v20-restore")
                    P.wait_version(token, config, 50, restore_page)
                finally:
                    restore_ctx.close()
                assert STATE["data"][uid] == c_projects
                assert STATE["versions"][uid] == 50
                assert STATE["data"][b_uid] == b_before
                assert STATE["data"][a_uid] == a_before
                print("PASS real-flow Mock: C v20 restore v49->v50; A/B unchanged")
            finally:
                browser.close()
        print("ALL PHASE 27A REAL-FLOW MOCK TESTS PASSED")
    finally:
        if proc:
            stop_process(proc)
        server.shutdown()


if __name__ == "__main__":
    main()
