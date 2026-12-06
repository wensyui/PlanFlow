"""Local Mock regression for Phase 26 C8-only restore.

Positive flow:
- Mock C starts at v19 with [phase26-b] and tombstone project:phase26-a.
- The fixed real v6 backup is read from tests/e2e/.c-backups (never written).
- The product import UI restores its projects.
- Exactly one base=19 save succeeds at v20.
- Full projects list deep-equals the backup; reload produces no extra save.
- Mock B data and the backup file SHA256 stay unchanged.

Negative checks cover backup hash, user_id, start version/projects/tombstone,
normalize result, extra RPC, and restored list mismatch. None touches real
Supabase.

Run from the repository root:
    python tests/e2e/phase26_c8_restore_mock.py
"""

import copy
import hashlib
import json
import sys
import tempfile
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))

import real_merge_fix as RM  # noqa: E402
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
from real_supabase import install_rpc_recorder  # noqa: E402

META_ID = "__planflow_meta__"


def compatible_meta():
    meta = meta_project()
    meta["description"] = "周复盘、计时与专注记录（系统保留）"
    meta["isTemplate"] = False
    meta["isDemo"] = False
    meta["planflowMeta"]["pomodoroSettings"]["longBreakEvery"] = 4
    meta["planflowMeta"]["activeTimer"] = None
    meta["planflowMeta"]["activePomodoro"] = None
    meta["planflowMeta"]["tombstones"] = [{
        "id": "phase26-a", "kind": "project", "deletedAt": "2026-12-06T14:00:00.000Z",
    }]
    meta["planflowMeta"].pop("cleanupLogs", None)
    return meta


def import_projects(page, projects, tmp_dir):
    page.get_by_role("button", name="设置与数据").first.click()
    page.wait_for_selector(".settings-panel", timeout=10000)
    source = Path(tmp_dir) / "c8-restore-source.json"
    source.write_text(json.dumps(projects, ensure_ascii=False), encoding="utf-8")
    page.locator('input[type="file"]').set_input_files(str(source))
    page.wait_for_selector("text=确认导入数据", timeout=10000)
    page.get_by_role("button", name="确认导入").click()
    page.wait_for_selector("text=确认导入数据", state="detached", timeout=10000)
    page.wait_for_selector(".sync-status:has-text('已同步')", timeout=20000)


def valid_event():
    return {
        "network": "ok",
        "page": "main",
        "request_phase": "restore-v6",
        "base": 19,
        "saved": True,
        "version": 20,
        "payload": {
            "project_ids": ["bc-c"],
            "has_meta": True,
            "tombstone_keys": [],
        },
    }


def write_bad_backup(tmp_dir):
    path = Path(tmp_dir) / "bad-backup.json"
    path.write_text("{}", encoding="utf-8")
    return path


def expect_error(label, callback):
    try:
        callback()
    except Exception as error:
        print(f"PASS negative {label}: {type(error).__name__}: {str(error)[:90]}")
        return
    raise AssertionError(f"{label} should have failed")


def main():
    reset_state()
    backup_data = json.loads(RM.C8_BACKUP_PATH.read_text(encoding="utf-8"))
    backup_row = backup_data["row"]
    backup_projects = copy.deepcopy(backup_row["projects"])
    uid = backup_row["user_id"]
    b_uid = "mock-b-account"
    b_project = valid_project("mock-b-project", "B项目", "B任务")

    meta = compatible_meta()
    project_b = valid_project("phase26-b", "项目B", "任务B")
    STATE["data"][uid] = [project_b, meta]
    STATE["versions"][uid] = 19
    STATE["data"][b_uid] = [b_project]
    STATE["versions"][b_uid] = 82
    b_before = copy.deepcopy(STATE["data"][b_uid])
    backup_sha = hashlib.sha256(RM.C8_BACKUP_PATH.read_bytes()).hexdigest()
    assert backup_sha == RM.C8_BACKUP_SHA

    loaded_data, loaded_sha, loaded_row = RM.load_c8_backup(uid)
    assert loaded_sha == backup_sha
    assert loaded_row == backup_row
    assert loaded_data["account"] == "C"
    print("PASS Mock C8: fixed backup load, SHA, account and user_id validated")

    mock_port = free_port()
    server = QuietServer(("127.0.0.1", mock_port), MockHandler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    port = free_port()
    proc = None
    tmp_dir = Path(tempfile.mkdtemp(prefix="planflow-p26-c8-"))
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
            errors = []
            context, page = new_page(browser, errors, [])
            events = []
            phase = {"value": "restore-v6"}
            install_rpc_recorder(page, "main", phase, events)
            try:
                page.goto(url, wait_until="domcontentloaded")
                wait_app(page)
                login(page, f"{uid}@test.com")
                page.wait_for_selector(".sync-status:has-text('已同步')", timeout=20000)
                import_projects(page, backup_projects, tmp_dir)
                assert STATE["versions"][uid] == 20, STATE["versions"]
                assert STATE["successful"] == 1, STATE["successful"]
                assert len(STATE["posts"]) == 1, STATE["posts"]
                assert STATE["data"][uid] == backup_projects, "restored data is not exactly the v6 list"
                RM.validate_c8_events(events)
                assert hashlib.sha256(RM.C8_BACKUP_PATH.read_bytes()).hexdigest() == backup_sha
                assert STATE["data"][b_uid] == b_before, "B data changed"
                print("PASS Mock C8: one restore save, v19 -> v20, full list equal")

                page.reload(wait_until="domcontentloaded")
                wait_app(page)
                page.wait_for_selector(".sync-status:has-text('已同步')", timeout=20000)
                assert STATE["versions"][uid] == 20, STATE["versions"]
                assert STATE["successful"] == 1, STATE["successful"]
                assert len(STATE["posts"]) == 1, STATE["posts"]
                assert STATE["data"][uid] == backup_projects
                assert STATE["data"][b_uid] == b_before
                assert hashlib.sha256(RM.C8_BACKUP_PATH.read_bytes()).hexdigest() == backup_sha
                assert not errors, errors
                print("PASS Mock C8 reload: no extra save, full data and B unchanged")
            finally:
                context.close()
                browser.close()

        # Negative tests are pure validation checks; no browser write path.
        expect_error("backup hash mismatch", lambda: RM.load_c8_backup(
            expected_user_id=uid,
            path=write_bad_backup(tmp_dir),
            expected_sha=RM.C8_BACKUP_SHA,
        ))
        expect_error("user_id mismatch", lambda: RM.validate_c8_backup_data(
            backup_data, expected_user_id="not-the-c-user"))
        expect_error("start version mismatch", lambda: RM.validate_c8_prestate({
            "version": 18, "projects": [project_b, meta],
        }))
        expect_error("start project mismatch", lambda: RM.validate_c8_prestate({
            "version": 19, "projects": [valid_project("phase26-a", "项目A", "任务A"), meta],
        }))
        no_tombstone_meta = copy.deepcopy(meta)
        no_tombstone_meta["planflowMeta"]["tombstones"] = []
        expect_error("start tombstone mismatch", lambda: RM.validate_c8_prestate({
            "version": 19, "projects": [project_b, no_tombstone_meta],
        }))
        expect_error("normalize changed", lambda: RM.validate_c8_normalize({
            "changed": True, "equal": False, "repaired": 1, "dropped": 0,
        }))
        expect_error("extra RPC", lambda: RM.validate_c8_events([valid_event(), valid_event()]))
        expect_error("restored order mismatch", lambda: RM.validate_c8_restored(
            list(reversed(backup_projects)), backup_projects))
        expect_error("restored content mismatch", lambda: RM.validate_c8_restored([
            {**backup_projects[0], "title": "被修改"},
            backup_projects[1],
        ], backup_projects))
        print("ALL PHASE 26 C8 MOCK TESTS PASSED")
    finally:
        if proc:
            stop_process(proc)
        server.shutdown()


if __name__ == "__main__":
    main()
