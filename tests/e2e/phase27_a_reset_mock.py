"""Local Mock test for A account reset: branch S and branch N.

A starts at v653 with an activePomodoro. Branch S (expired) causes one login
settlement save before the clean import; branch N (paused/future) does not.
The clean target is one a-clean project plus empty meta. B and C rows are
seeded and must remain unchanged.

No real Supabase connection or write is made.
"""

import copy
import json
import sys
import tempfile
import threading
import time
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
from real_supabase import install_rpc_recorder  # noqa: E402


def import_projects(page, projects, tmp_dir):
    page.get_by_role("button", name="设置与数据").first.click()
    page.wait_for_selector(".settings-panel", timeout=10000)
    source = Path(tmp_dir) / "a-clean.json"
    source.write_text(json.dumps(projects, ensure_ascii=False), encoding="utf-8")
    page.locator('input[type="file"]').set_input_files(str(source))
    page.wait_for_selector("text=确认导入数据", timeout=10000)
    page.get_by_role("button", name="确认导入").click()
    page.wait_for_selector("text=确认导入数据", state="detached", timeout=10000)
    page.wait_for_selector(".sync-status:has-text('已同步')", timeout=20000)


def old_a_projects(branch):
    project = valid_project("a-old", "A旧项目", "A旧任务")
    meta = A.empty_meta_project()
    pm = meta["planflowMeta"]
    if branch == "S":
        pm["activePomodoro"] = {
            "mode": "focus",
            "startedAt": "2026-12-06T03:00:00.000Z",
            "endsAt": "2026-12-06T03:25:00.000Z",
            "remainingSeconds": None,
            "deviceId": "a-device",
            "cycleFocusCount": 0,
            "minutes": 25,
            "sessionId": "a-session-old",
            "taskId": "a-old-t1",
        }
    else:
        pm["activePomodoro"] = {
            "mode": "focus",
            "startedAt": "2026-12-06T03:00:00.000Z",
            "endsAt": None,
            "remainingSeconds": 1500,
            "deviceId": "a-device",
            "cycleFocusCount": 0,
            "minutes": 25,
            "sessionId": "a-session-old",
            "taskId": "a-old-t1",
        }
    return [project, meta]


def wait_version(page, uid, version, timeout=15):
    deadline = time.time() + timeout
    while time.time() < deadline:
        if STATE["versions"].get(uid) == version:
            return
        page.wait_for_timeout(100)
    raise AssertionError(f"A version {STATE['versions'].get(uid)} != {version}")


def run_case(browser, url, tmp_dir, branch):
    reset_state()
    uid = f"up27a-{branch.lower()}"
    b_uid = f"up27b-{branch.lower()}"
    c_uid = f"up27c-{branch.lower()}"
    old = old_a_projects(branch)
    clean = A.clean_projects()
    b_data = [valid_project("b-isolation", "B项目", "B任务")]
    c_data = [valid_project("c-isolation", "C项目", "C任务")]
    STATE["data"][uid] = old
    STATE["versions"][uid] = 653
    STATE["data"][b_uid] = b_data
    STATE["versions"][b_uid] = 82
    STATE["data"][c_uid] = c_data
    STATE["versions"][c_uid] = 20
    b_before = copy.deepcopy(b_data)
    c_before = copy.deepcopy(c_data)

    backup = A.backup_payload(uid, {
        "user_id": uid, "projects": old, "version": 653, "updated_at": "2026-12-06T03:45:05Z",
    })
    path = A.write_backup(Path(tmp_dir) / f"a-{branch}.json", backup)
    assert A.restore_projects(json.loads(path.read_text(encoding="utf-8")), uid) == old

    errors = []
    context, page = new_page(browser, errors, [])
    events = []
    phase = {"value": "login-settle" if branch == "S" else "reset-import"}
    install_rpc_recorder(page, "main", phase, events)
    try:
        page.goto(url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, f"{uid}@test.com")
        page.wait_for_selector(".sync-status:has-text('已同步')", timeout=20000)
        if branch == "S":
            wait_version(page, uid, 654)
            page.wait_for_selector(".sync-status:has-text('已同步')", timeout=20000)
        else:
            assert STATE["versions"][uid] == 653, STATE["versions"]
        phase["value"] = "reset-import"
        import_projects(page, clean, tmp_dir)
        expected_version = 655 if branch == "S" else 654
        wait_version(page, uid, expected_version)
        assert STATE["data"][uid] == clean, "A clean target not applied exactly"
        assert A.validate_clean_projects(STATE["data"][uid])
        expected_success = 2 if branch == "S" else 1
        assert STATE["successful"] == expected_success, STATE["successful"]
        assert len(STATE["posts"]) == expected_success, STATE["posts"]
        assert STATE["data"][b_uid] == b_before
        assert STATE["data"][c_uid] == c_before
        assert [event["request_phase"] for event in events] == (
            ["login-settle", "reset-import"] if branch == "S" else ["reset-import"]
        ), events
        assert [event["saved"] for event in events] == [True] * expected_success, events
        print(f"PASS Mock A reset branch {branch}: v653 -> v{expected_version}, "
              f"{expected_success} success, B/C unchanged")
        print("EVENTS", branch, json.dumps(events, ensure_ascii=False, default=str))
        assert not errors, errors
    finally:
        context.close()


def expect_error(label, callback):
    try:
        callback()
    except Exception as error:
        print(f"PASS negative {label}: {type(error).__name__}: {str(error)[:90]}")
        return
    raise AssertionError(f"{label} should have failed")


def main():
    clean = A.clean_projects()
    A.validate_clean_projects(clean)
    assert A.branch_for(old_a_projects("S")) == "S"
    assert A.branch_for(old_a_projects("N")) == "N"
    assert A.budget(653, "S")["end"] == 655
    assert A.budget(653, "N")["end"] == 654
    expect_error("active timer branch", lambda: A.branch_for([{
        "id": "__planflow_meta__",
        "planflowMeta": {"activeTimer": {"taskId": "x"}, "activePomodoro": None},
    }]))
    dirty = copy.deepcopy(clean)
    dirty[1]["planflowMeta"]["activePomodoro"] = {"mode": "focus"}
    expect_error("dirty clean target", lambda: A.validate_clean_projects(dirty))
    expect_error("backup account mismatch", lambda: A.validate_backup(
        {"account": "C", "row": {"user_id": "x", "projects": clean}}, "x"))
    expect_error("backup user mismatch", lambda: A.validate_backup(
        A.backup_payload("u1", {"user_id": "u1", "projects": clean}), "u2"))

    mock_port = free_port()
    server = QuietServer(("127.0.0.1", mock_port), MockHandler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    port = free_port()
    proc = None
    tmp_dir = Path(tempfile.mkdtemp(prefix="planflow-p27-a-"))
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
                run_case(browser, url, tmp_dir, "S")
                run_case(browser, url, tmp_dir, "N")
            finally:
                browser.close()
        print("ALL PHASE 27 A RESET MOCK TESTS PASSED")
    finally:
        if proc:
            stop_process(proc)
        server.shutdown()


if __name__ == "__main__":
    main()
