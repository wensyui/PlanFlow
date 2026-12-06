"""Phase 26 C-only real-Supabase acceptance for the merge fixes.

This script is intentionally C-only. B is read-only: it is never logged into,
never imported into, and its full ``user_projects`` row is compared before and
after the suite. A is never used. D is not created or enabled.

The suite is ordered and must run as a prefix of the published list. The version
chain is the single source of truth for every assertion and report:

    c1-pristine-demo       6 -> 6   0 success / 0 CAS false
    c2-keepboth-noop       6 -> 6   0 success / 0 CAS false
    c3-auto-noop           6 -> 7   1 success / 1 CAS false
    c4-cross-keepboth      7 -> 10  3 success / 0 CAS false
    c5-cross-auto         10 -> 13  3 success / 1 CAS false
    c6-base-cross-auto    13 -> 16  3 success / 1 CAS false
    c7-tombstone-auto     16 -> 19  3 success / 1 CAS false
    c8-restore            19 -> 20  1 success / 0 CAS false

Totals before restore: 13 successes, 4 CAS false. Restore: +1 success.
Final C version on the happy path: 20. B must remain byte-for-data identical.

Safety gates are reused from ``real_supabase.py``: project-ref match,
PLANFLOW_TEST_ALLOW_WRITE=1, C credentials + PLANFLOW_TEST_ALLOW_C=1,
interactive OVERWRITE, and no active timer/pomodoro. C is backed up under
``tests/e2e/.c-backups/`` before any write. There is no retry and no
service_role.

Usage (nothing runs without explicit tests):
    python tests/e2e/real_merge_fix.py --list
    python tests/e2e/real_merge_fix.py --self-check
    python tests/e2e/real_merge_fix.py --account C c1-pristine-demo c2-keepboth-noop
    python tests/e2e/real_merge_fix.py --account C c1-pristine-demo c2-keepboth-noop \
        c3-auto-noop c4-cross-keepboth c5-cross-auto c6-base-cross-auto \
        c7-tombstone-auto c8-restore
"""

import copy
import hashlib
import json
import shutil
import sys
import tempfile
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))

import real_supabase as R  # noqa: E402
from phase1_fixes import (  # noqa: E402
    free_port,
    new_page,
    start_vite,
    stop_process,
    valid_project,
    wait_app,
)

META_ID = "__planflow_meta__"
BACKUP_DIR = Path(__file__).resolve().parent / ".c-backups"
EXPECTED_C_BASE_VERSION = 6
FULL_SUITE = [
    "c1-pristine-demo",
    "c2-keepboth-noop",
    "c3-auto-noop",
    "c4-cross-keepboth",
    "c5-cross-auto",
    "c6-base-cross-auto",
    "c7-tombstone-auto",
    "c8-restore",
]
VERSION_PLAN = {
    "c1-pristine-demo": {"start": 6, "success": 0, "cas_false": 0, "end": 6},
    "c2-keepboth-noop": {"start": 6, "success": 0, "cas_false": 0, "end": 6},
    "c3-auto-noop": {"start": 6, "success": 1, "cas_false": 1, "end": 7},
    "c4-cross-keepboth": {"start": 7, "success": 3, "cas_false": 0, "end": 10},
    "c5-cross-auto": {"start": 10, "success": 3, "cas_false": 1, "end": 13},
    "c6-base-cross-auto": {"start": 13, "success": 3, "cas_false": 1, "end": 16},
    "c7-tombstone-auto": {"start": 16, "success": 3, "cas_false": 1, "end": 19},
    "c8-restore": {"start": 19, "success": 1, "cas_false": 0, "end": 20},
}
# C7 was partially executed in the real environment: its setup reached v17.
# This retry starts from that exact state and must not re-run setup.
C7_RETRY = {"name": "c7-tombstone-retry", "start": 17, "success": 2, "cas_false": 1, "end": 19}
RETRY_TESTS = {C7_RETRY["name"]}
C8_RESTORE = {"name": "c8-restore-v6", "start": 19, "success": 1, "cas_false": 0, "end": 20}
C8_BACKUP_PATH = BACKUP_DIR / "c-preflight-v6-20261206T100537Z.json"
C8_BACKUP_SHA = "8d5978feacda654ea49e0da89a241a73d39e59b65855f88ba10c023c8c355282"
C8_B_SNAPSHOT_PATH = BACKUP_DIR / "b-readonly-v82-20261206T100537Z.json"
ALL_TEST_NAMES = set(VERSION_PLAN) | RETRY_TESTS | {C8_RESTORE["name"]}
TOTAL_SUCCESS = sum(item["success"] for item in VERSION_PLAN.values())
WRITE_SUCCESS = sum(item["success"] for name, item in VERSION_PLAN.items() if name != "c8-restore")
RESTORE_SUCCESS = VERSION_PLAN["c8-restore"]["success"]
TOTAL_CAS_FALSE = sum(item["cas_false"] for item in VERSION_PLAN.values())


def parse_args(argv):
    account = None
    selected = []
    list_only = False
    self_check = False
    index = 0
    while index < len(argv):
        arg = argv[index]
        if arg in ("--account", "-a"):
            index += 1
            if index >= len(argv):
                raise RuntimeError("--account requires C")
            account = argv[index].upper()
        elif arg == "--list":
            list_only = True
        elif arg == "--self-check":
            self_check = True
        elif arg.startswith("-"):
            raise RuntimeError(f"unknown option: {arg}")
        else:
            selected.append(arg)
        index += 1

    if list_only:
        print("Phase 26 C-only real merge tests (ordered prefix only):")
        for name in FULL_SUITE:
            plan = VERSION_PLAN[name]
            print(f"  {name:22s} v{plan['start']} -> v{plan['end']} "
                  f"({plan['success']} success, {plan['cas_false']} CAS false)")
        print(f"  {C7_RETRY['name']:22s} v{C7_RETRY['start']} -> v{C7_RETRY['end']} "
              f"({C7_RETRY['success']} success, {C7_RETRY['cas_false']} CAS false) "
              "[retry; no setup]")
        print(f"  {C8_RESTORE['name']:22s} v{C8_RESTORE['start']} -> v{C8_RESTORE['end']} "
              f"({C8_RESTORE['success']} success, {C8_RESTORE['cas_false']} CAS false) "
              "[fixed v6 backup; no C1-C7]")
        print("Totals: 13 success + 4 CAS false; restore adds 1 success; final v20")
        print("C7 retry: 2 success + 1 CAS false, v17 -> v19")
        print("C8-only: 1 success + 0 CAS false, v19 -> v20")
        print("Usage: python tests/e2e/real_merge_fix.py --account C "
              "[prefix tests | c7-tombstone-retry | c8-restore-v6]")
        return None, []
    if self_check:
        return "SELF", []

    if account is None:
        raise RuntimeError("--account C is required; nothing runs by default")
    if account != "C":
        raise RuntimeError("Phase 26 is C-only; B is read-only and A/D are forbidden")
    if not selected:
        raise RuntimeError("explicit test names are required; use --list to see the ordered suite")
    invalid = [name for name in selected if name not in ALL_TEST_NAMES]
    if invalid:
        raise RuntimeError(f"unknown test names: {', '.join(invalid)}")
    if len(set(selected)) != len(selected):
        raise RuntimeError("duplicate test names are not allowed")
    if selected == [C7_RETRY["name"]] or selected == [C8_RESTORE["name"]]:
        return account, selected
    if selected != FULL_SUITE[:len(selected)]:
        raise RuntimeError(
            "tests must be an ordered prefix of: " + ", ".join(FULL_SUITE)
            + f", or exactly {C7_RETRY['name']} / {C8_RESTORE['name']}"
        )
    return account, selected


def self_check():
    start = EXPECTED_C_BASE_VERSION
    success = 0
    cas_false = 0
    for name in FULL_SUITE:
        plan = VERSION_PLAN[name]
        assert plan["start"] == start, (name, plan["start"], start)
        assert plan["end"] == plan["start"] + plan["success"], name
        start = plan["end"]
        success += plan["success"]
        cas_false += plan["cas_false"]
    assert success == TOTAL_SUCCESS == 14, success
    assert WRITE_SUCCESS == 13, WRITE_SUCCESS
    assert RESTORE_SUCCESS == 1, RESTORE_SUCCESS
    assert cas_false == TOTAL_CAS_FALSE == 4, cas_false
    assert VERSION_PLAN["c8-restore"]["end"] == 20
    assert C7_RETRY["start"] == 17, C7_RETRY
    assert C7_RETRY["end"] == C7_RETRY["start"] + C7_RETRY["success"] == 19, C7_RETRY
    assert C7_RETRY["success"] == 2 and C7_RETRY["cas_false"] == 1, C7_RETRY
    print("PASS version chain: 6->7->10->13->16->19->20")
    print(f"PASS budgets: {WRITE_SUCCESS} write success + {TOTAL_CAS_FALSE} CAS false "
          f"+ {RESTORE_SUCCESS} restore success = {TOTAL_SUCCESS} total success")
    print("PASS C7 retry budget: v17 -> v19, 2 success + 1 CAS false")
    assert C8_RESTORE["start"] == 19 and C8_RESTORE["end"] == 20, C8_RESTORE
    assert C8_RESTORE["success"] == 1 and C8_RESTORE["cas_false"] == 0, C8_RESTORE
    print("PASS C8-only budget: v19 -> v20, 1 success + 0 CAS false")


def find_meta(projects):
    for project in projects:
        if isinstance(project, dict) and project.get("id") == META_ID:
            return project
    return None


def meta_project_from(projects, clear_tombstones=True, clear_active=True):
    meta = find_meta(projects)
    if not meta:
        raise RuntimeError("C backup has no __planflow_meta__ project")
    result = copy.deepcopy(meta)
    plan_meta = result.setdefault("planflowMeta", {})
    if clear_active:
        plan_meta["activeTimer"] = None
        plan_meta["activePomodoro"] = None
    if clear_tombstones:
        plan_meta["tombstones"] = []
    return result


def project_ids(projects):
    return sorted(
        project.get("id") for project in projects
        if isinstance(project, dict) and project.get("id") and project.get("id") != META_ID
    )


def project_map(projects):
    return {
        project.get("id"): project
        for project in projects
        if isinstance(project, dict) and project.get("id")
    }


def tombstone_keys(projects):
    meta = find_meta(projects) or {}
    plan_meta = meta.get("planflowMeta") or {}
    return sorted(
        f"{item.get('kind')}:{item.get('id')}"
        for item in (plan_meta.get("tombstones") or [])
        if isinstance(item, dict) and item.get("kind") and item.get("id")
    )


def validate_c8_backup_data(data, expected_user_id=None):
    if not isinstance(data, dict) or data.get("account") != "C":
        raise RuntimeError("C8 backup account must be C")
    row = data.get("row")
    if not isinstance(row, dict):
        raise RuntimeError("C8 backup row is missing")
    if row.get("version") != 6:
        raise RuntimeError(f"C8 backup row version is {row.get('version')}, expected 6")
    if expected_user_id is not None and row.get("user_id") != expected_user_id:
        raise RuntimeError("C8 backup user_id does not match account C")
    projects = row.get("projects")
    if not isinstance(projects, list):
        raise RuntimeError("C8 backup projects is not a list")
    if project_ids(projects) != ["bc-c"]:
        raise RuntimeError(f"C8 backup project_ids={project_ids(projects)}, expected ['bc-c']")
    if find_meta(projects) is None:
        raise RuntimeError("C8 backup has no __planflow_meta__")
    if tombstone_keys(projects) != []:
        raise RuntimeError(f"C8 backup tombstones={tombstone_keys(projects)}, expected []")
    if R.has_active_pomodoro(projects) or R.has_active_timer(projects):
        raise RuntimeError("C8 backup has an active timer/pomodoro")
    return row


def load_c8_backup(expected_user_id=None, path=C8_BACKUP_PATH, expected_sha=C8_BACKUP_SHA):
    path = Path(path)
    if not path.exists():
        raise RuntimeError(f"C8 backup is missing: {path}")
    actual_sha = hashlib.sha256(path.read_bytes()).hexdigest()
    if actual_sha != expected_sha:
        raise RuntimeError(
            f"C8 backup SHA256 mismatch: expected {expected_sha}, got {actual_sha}"
        )
    data = json.loads(path.read_text(encoding="utf-8"))
    row = validate_c8_backup_data(data, expected_user_id)
    return data, actual_sha, row


def validate_c8_prestate(row):
    projects = row.get("projects")
    if not isinstance(projects, list):
        raise RuntimeError("C8 current projects is not a list")
    if row.get("version") != C8_RESTORE["start"]:
        raise RuntimeError(
            f"C8 current version is {row.get('version')}, expected {C8_RESTORE['start']}"
        )
    if project_ids(projects) != ["phase26-b"]:
        raise RuntimeError(f"C8 current project_ids={project_ids(projects)}, expected ['phase26-b']")
    if tombstone_keys(projects) != ["project:phase26-a"]:
        raise RuntimeError(
            f"C8 current tombstones={tombstone_keys(projects)}, expected ['project:phase26-a']"
        )
    if find_meta(projects) is None:
        raise RuntimeError("C8 current row has no __planflow_meta__")
    if R.has_active_pomodoro(projects) or R.has_active_timer(projects):
        raise RuntimeError("C8 current row has an active timer/pomodoro")


def validate_c8_normalize(result):
    if result.get("changed") or not result.get("equal"):
        raise RuntimeError(
            "C8 backup normalize check failed: "
            + json.dumps(result, ensure_ascii=False)
        )


def validate_c8_restored(restored, backup):
    if restored != backup:
        raise RuntimeError("C8 restored projects are not exactly equal to the v6 backup list")
    if tombstone_keys(restored) != []:
        raise RuntimeError(f"C8 restored tombstones={tombstone_keys(restored)}, expected []")
    if R.has_active_pomodoro(restored) or R.has_active_timer(restored):
        raise RuntimeError("C8 restored projects have an active timer/pomodoro")
    if find_meta(restored) is None:
        raise RuntimeError("C8 restored projects have no __planflow_meta__")


def validate_c8_events(events):
    expected = [event_expect("main", "restore-v6", 19, True, 20, ["bc-c"], [])]
    actual = [event for event in events if event.get("network") == "ok"]
    if len(actual) != 1:
        raise RuntimeError(f"C8 expected exactly 1 RPC event, got {len(actual)}")
    event = actual[0]
    for key in ("page", "request_phase", "base", "saved", "version"):
        if event.get(key) != expected[0][key]:
            raise RuntimeError(
                f"C8 event {key}={event.get(key)!r}, expected {expected[0][key]!r}"
            )
    payload = event.get("payload") or {}
    if payload.get("project_ids") != ["bc-c"]:
        raise RuntimeError(f"C8 event project_ids={payload.get('project_ids')}, expected ['bc-c']")
    if payload.get("has_meta") is not True:
        raise RuntimeError("C8 event has_meta is not true")
    if payload.get("tombstone_keys") != []:
        raise RuntimeError(f"C8 event tombstones={payload.get('tombstone_keys')}, expected []")


def event_expect(page, phase, base, saved, version, ids, tombstones=None):
    return {
        "page": page,
        "request_phase": phase,
        "base": base,
        "saved": saved,
        "version": version,
        "ids": sorted(ids),
        "tombstones": tombstones,
    }


class Suite:
    def __init__(self, browser, app_url, tmp_dir, config, uid, c_token, backup_row):
        self.browser = browser
        self.app_url = app_url
        self.tmp_dir = tmp_dir
        self.config = config
        self.uid = uid
        self.c_token = c_token
        self.backup_row = backup_row
        self.backup_projects = copy.deepcopy(backup_row["projects"])
        self.events = []
        self.meta = meta_project_from(self.backup_projects)
        self.work = next(
            project for project in self.backup_projects
            if project.get("id") != META_ID
        )
        self.c8_backup_row = None
        self.c8_restore_projects = None
        self.c8_backup_sha = None
        self.c8_b_snapshot = None

    def open(self, label):
        errors = []
        context, page = new_page(self.browser, errors, [])
        phase = {"value": label}
        R.install_rpc_recorder(page, label, phase, self.events)
        return context, page, phase, errors

    def login(self, page, email, password):
        page.goto(self.app_url, wait_until="domcontentloaded")
        wait_app(page)
        R.login(page, email, password)
        R.wait_synced(page)

    def seed_local(self, page, ack_projects, ack_version, draft_projects, draft_base_version):
        ack = {
            "schemaVersion": 1,
            "userId": self.uid,
            "version": ack_version,
            "updatedAt": self.backup_row.get("updated_at") or "2026-12-06T00:00:00.000Z",
            "projects": ack_projects,
        }
        draft = {
            "schemaVersion": 1,
            "userId": self.uid,
            "baseVersion": draft_base_version,
            "localRev": 99,
            "savedAt": "2026-12-06T00:00:00.000Z",
            "writerTabId": "phase26-main",
            "stamp": f"phase26-{time.time()}",
            "projects": draft_projects,
        }
        page.evaluate(
            "([uid, ack, draft]) => {"
            "localStorage.setItem('planflow-v2-cloud-ack:' + uid, JSON.stringify(ack));"
            "localStorage.setItem('planflow-v2-cloud-draft:' + uid, JSON.stringify(draft));"
            "}",
            [self.uid, ack, draft],
        )

    def wait_version(self, expected, timeout=25):
        deadline = time.time() + timeout
        last = None
        while time.time() < deadline:
            row = R.fetch_cloud_row(self.c_token, self.config)
            if row is None:
                raise AssertionError("C cloud row disappeared")
            last = row
            if row["version"] > expected:
                raise AssertionError(
                    f"C version overshoot: expected {expected}, got {row['version']}; "
                    f"events={json.dumps(self.events, ensure_ascii=False, default=str)}"
                )
            if row["version"] == expected:
                return row
            time.sleep(0.25)
        raise AssertionError(
            f"timeout waiting for C version {expected}; last={json.dumps(last, ensure_ascii=False, default=str)}; "
            f"events={json.dumps(self.events, ensure_ascii=False, default=str)}"
        )

    def assert_cloud(self, expected_version, ids, tombstones=None):
        row = self.wait_version(expected_version)
        actual_ids = project_ids(row["projects"])
        assert actual_ids == sorted(ids), (actual_ids, sorted(ids), self.events)
        assert find_meta(row["projects"]) is not None, "cloud meta project is missing"
        if tombstones is not None:
            actual_tombstones = tombstone_keys(row["projects"])
            assert actual_tombstones == sorted(tombstones), (actual_tombstones, self.events)
        return row

    def assert_events(self, expected, test_name):
        actual = [event for event in self.events if event.get("network") == "ok"]
        assert len(actual) == len(expected), (
            f"{test_name}: expected {len(expected)} RPC events, got {len(actual)}: "
            f"{json.dumps(actual, ensure_ascii=False, default=str)}"
        )
        remaining = list(actual)
        for item in expected:
            match = next((
                event for event in remaining
                if event.get("page") == item["page"]
                and event.get("request_phase") == item["request_phase"]
                and event.get("base") == item["base"]
                and event.get("saved") is item["saved"]
                and event.get("version") == item["version"]
            ), None)
            if match is None:
                raise AssertionError(
                    f"{test_name}: missing event {item}; actual="
                    f"{json.dumps(actual, ensure_ascii=False, default=str)}"
                )
            remaining.remove(match)
            payload = match.get("payload") or {}
            assert payload.get("project_ids") == item["ids"], (item, match)
            assert payload.get("has_meta") is True, (item, match)
            if item["tombstones"] is not None:
                assert payload.get("tombstone_keys") == sorted(item["tombstones"]), (item, match)
        assert not remaining, (test_name, remaining)

    def new_project(self, pid, title, task_title):
        return valid_project(pid, title, task_title)

    def delete_project(self, page, title):
        R.delete_project(page, title)

    def run(self):
        tests = {
            "c1-pristine-demo": test_c1,
            "c2-keepboth-noop": test_c2,
            "c3-auto-noop": test_c3,
            "c4-cross-keepboth": test_c4,
            "c5-cross-auto": test_c5,
            "c6-base-cross-auto": test_c6,
            "c7-tombstone-auto": test_c7,
            "c7-tombstone-retry": test_c7_retry,
            "c8-restore": test_c8,
            "c8-restore-v6": test_c8_restore_v6,
        }
        return tests


def test_c1(suite):
    suite.events = []
    context, page, phase, errors = suite.open("main")
    try:
        page.goto(suite.app_url, wait_until="domcontentloaded")
        wait_app(page)
        demo = page.evaluate("async () => (await import('/src/data.ts')).cloneDemo()")
        suite.seed_local(page, suite.backup_projects, 6, demo, 5)
        stored_draft = page.evaluate(
            "(uid) => JSON.parse(localStorage.getItem('planflow-v2-cloud-draft:' + uid))",
            suite.uid,
        )
        assert stored_draft["projects"] == demo, "C1 did not seed the exact demo draft"
        R.login(page, suite.config["email_c"], suite.config["password_c"])
        R.wait_synced(page)
        assert page.get_by_text("检测到同步冲突").count() == 0
        suite.assert_cloud(6, project_ids(suite.backup_projects))
        suite.assert_events([], "c1-pristine-demo")
        assert not errors, errors
        print(f"UI c1: exact cloneDemo draft seeded; conflict_count=0; "
              f"sync={page.locator('.sync-status').inner_text().strip()}")
        print("PASS c1-pristine-demo: demo draft ignored, 0 RPC, v6")
    finally:
        context.close()


def test_c2(suite):
    suite.events = []
    context, page, phase, errors = suite.open("main")
    try:
        page.goto(suite.app_url, wait_until="domcontentloaded")
        wait_app(page)
        suite.seed_local(page, suite.backup_projects, 6, [copy.deepcopy(suite.meta)], 5)
        R.login(page, suite.config["email_c"], suite.config["password_c"])
        page.wait_for_selector("text=检测到同步冲突", timeout=15000)
        conflict_text = page.locator(".modal", has_text="检测到同步冲突").first.inner_text().strip()
        assert "检测到同步冲突" in conflict_text, conflict_text
        phase["value"] = "keep-both"
        page.get_by_role("button", name="保留双方", exact=True).click()
        toasts = page.locator(".toast").all_inner_texts()
        R.wait_synced(page)
        assert page.get_by_text("检测到同步冲突").count() == 0
        suite.assert_cloud(6, project_ids(suite.backup_projects))
        suite.assert_events([], "c2-keepboth-noop")
        assert not errors, errors
        print(f"UI c2: conflict modal shown ({conflict_text.splitlines()[0]}); "
              f"clicked 保留双方; toast={toasts}; "
              f"sync={page.locator('.sync-status').inner_text().strip()}")
        print("PASS c2-keepboth-noop: merged==remote, 0 RPC, v6")
    finally:
        context.close()


def test_c3(suite):
    suite.events = []
    context_main, page_main, phase_main, errors_main = suite.open("main")
    context_remote, page_remote, phase_remote, errors_remote = suite.open("remote")
    held = []
    try:
        suite.login(page_main, suite.config["email_c"], suite.config["password_c"])
        page_main.route("**/rest/v1/rpc/save_user_projects*", lambda route: held.append(route))
        phase_main["value"] = "main-import"
        R.import_projects(page_main, [copy.deepcopy(suite.meta)], suite.tmp_dir)
        assert len(held) == 1, f"main stale save was not held: {held}"
        print("UI c3: main import queued one held save; no UI conflict before remote edit")

        suite.login(page_remote, suite.config["email_c"], suite.config["password_c"])
        phase_remote["value"] = "remote-edit"
        R.modify_project_title(page_remote, suite.work["title"], f"{suite.work['title']}-远端")
        R.wait_until(lambda: any(event.get("page") == "remote" and event.get("saved") is True
                                 for event in suite.events), 15, "remote edit", page=page_remote)
        suite.wait_version(7)
        print("UI c3: remote edit saved v7 while main pending; no conflict UI shown")

        phase_main["value"] = "auto-merge"
        held.pop(0).continue_()
        page_main.unroute("**/rest/v1/rpc/save_user_projects*")
        R.wait_synced(page_main)
        assert page_main.get_by_text("检测到同步冲突").count() == 0
        print(f"UI c3: stale response auto-merged; conflict_count=0; "
              f"sync={page_main.locator('.sync-status').inner_text().strip()}")
        suite.assert_cloud(7, [suite.work["id"]])
        suite.assert_events([
            event_expect("remote", "remote-edit", 6, True, 7, [suite.work["id"]]),
            event_expect("main", "main-import", 6, False, 7, []),
        ], "c3-auto-noop")
        assert not errors_main and not errors_remote, (errors_main, errors_remote)
        print("PASS c3-auto-noop: remote success + main CAS false, no third save, v7")
    finally:
        for route in held:
            try:
                route.abort()
            except Exception:
                pass
        context_main.close()
        context_remote.close()


def test_c4(suite):
    suite.events = []
    meta = copy.deepcopy(suite.meta)
    a = suite.new_project("phase26-a", "项目A", "任务A")
    b = suite.new_project("phase26-b", "项目B", "任务B")
    c = suite.new_project("phase26-c", "项目C", "任务C")
    d = suite.new_project("phase26-d", "项目D", "任务D")

    context_setup, page_setup, phase_setup, errors_setup = suite.open("setup")
    context_remote, page_remote, phase_remote, errors_remote = suite.open("remote")
    context_main, page_main, phase_main, errors_main = suite.open("main")
    try:
        suite.login(page_setup, suite.config["email_c"], suite.config["password_c"])
        phase_setup["value"] = "setup"
        R.import_projects(page_setup, [a, b, meta], suite.tmp_dir)
        R.wait_synced(page_setup)
        suite.wait_version(8)
        context_setup.close()

        suite.login(page_remote, suite.config["email_c"], suite.config["password_c"])
        phase_remote["value"] = "remote-import"
        R.import_projects(page_remote, [b, d, meta], suite.tmp_dir)
        R.wait_synced(page_remote)
        suite.wait_version(9)
        context_remote.close()

        page_main.goto(suite.app_url, wait_until="domcontentloaded")
        wait_app(page_main)
        suite.seed_local(page_main, [a, b, meta], 8, [a, c, meta], 7)
        R.login(page_main, suite.config["email_c"], suite.config["password_c"])
        page_main.wait_for_selector("text=检测到同步冲突", timeout=15000)
        conflict_text = page_main.locator(".modal", has_text="检测到同步冲突").first.inner_text().strip()
        phase_main["value"] = "keep-both"
        page_main.get_by_role("button", name="保留双方", exact=True).click()
        toasts = page_main.locator(".toast").all_inner_texts()
        R.wait_synced(page_main)
        assert page_main.get_by_text("检测到同步冲突").count() == 0
        print(f"UI c4: conflict modal shown ({conflict_text.splitlines()[0]}); "
              f"clicked 保留双方; toast={toasts}; "
              f"sync={page_main.locator('.sync-status').inner_text().strip()}")
        suite.assert_cloud(10, ["phase26-a", "phase26-b", "phase26-c", "phase26-d"])
        suite.assert_events([
            event_expect("setup", "setup", 7, True, 8, ["phase26-a", "phase26-b"]),
            event_expect("remote", "remote-import", 8, True, 9, ["phase26-b", "phase26-d"]),
            event_expect("main", "keep-both", 9, True, 10, ["phase26-a", "phase26-b", "phase26-c", "phase26-d"]),
        ], "c4-cross-keepboth")
        assert not errors_setup and not errors_remote and not errors_main, (
            errors_setup, errors_remote, errors_main
        )
        print("PASS c4-cross-keepboth: setup v8, remote v9, keep-both v10")
    finally:
        for context in (context_setup, context_remote, context_main):
            try:
                context.close()
            except Exception:
                pass


def _setup_two(suite, expected_version):
    context, page, phase, errors = suite.open("setup")
    meta = copy.deepcopy(suite.meta)
    a = suite.new_project("phase26-a", "项目A", "任务A")
    b = suite.new_project("phase26-b", "项目B", "任务B")
    suite.login(page, suite.config["email_c"], suite.config["password_c"])
    phase["value"] = "setup"
    R.import_projects(page, [a, b, meta], suite.tmp_dir)
    R.wait_synced(page)
    suite.wait_version(expected_version)
    context.close()
    return a, b, meta, errors


def _hold_main_import(suite):
    context, page, phase, errors = suite.open("main")
    suite.login(page, suite.config["email_c"], suite.config["password_c"])
    held = []
    page.route("**/rest/v1/rpc/save_user_projects*", lambda route: held.append(route))
    return context, page, phase, errors, held


def _release_main(suite, page, phase, held):
    assert len(held) == 1, f"expected one held main save, got {len(held)}"
    phase["value"] = "auto-merge"
    held.pop(0).continue_()
    page.unroute("**/rest/v1/rpc/save_user_projects*")
    R.wait_synced(page)


def test_c5(suite):
    suite.events = []
    a, b, meta, setup_errors = _setup_two(suite, 11)
    context_main, page_main, phase_main, errors_main, held = _hold_main_import(suite)
    context_remote, page_remote, phase_remote, errors_remote = suite.open("remote")
    try:
        c = suite.new_project("phase26-c", "项目C", "任务C")
        d = suite.new_project("phase26-d", "项目D", "任务D")

        phase_main["value"] = "main-import"
        R.import_projects(page_main, [a, c, meta], suite.tmp_dir)
        assert len(held) == 1, "main pending import was not held"
        print("UI c5: main import pending with one held save")

        suite.login(page_remote, suite.config["email_c"], suite.config["password_c"])
        phase_remote["value"] = "remote-import"
        R.import_projects(page_remote, [b, d, meta], suite.tmp_dir)
        R.wait_synced(page_remote)
        suite.wait_version(12)
        print("UI c5: remote import saved v12 while main pending; no conflict UI shown")

        _release_main(suite, page_main, phase_main, held)
        assert page_main.get_by_text("检测到同步冲突").count() == 0
        print(f"UI c5: stale response auto-merged; conflict_count=0; "
              f"sync={page_main.locator('.sync-status').inner_text().strip()}")
        suite.assert_cloud(13, ["phase26-a", "phase26-b", "phase26-c", "phase26-d"])
        suite.assert_events([
            event_expect("setup", "setup", 10, True, 11, ["phase26-a", "phase26-b"]),
            event_expect("remote", "remote-import", 11, True, 12, ["phase26-b", "phase26-d"]),
            event_expect("main", "main-import", 11, False, 12, ["phase26-a", "phase26-c"]),
            event_expect("main", "auto-merge", 12, True, 13,
                         ["phase26-a", "phase26-b", "phase26-c", "phase26-d"]),
        ], "c5-cross-auto")
        assert not setup_errors and not errors_main and not errors_remote, (
            setup_errors, errors_main, errors_remote
        )
        print("PASS c5-cross-auto: setup v11, remote v12, CAS false, merge v13")
    finally:
        for route in held:
            try:
                route.abort()
            except Exception:
                pass
        for context in (context_main, context_remote):
            try:
                context.close()
            except Exception:
                pass


def test_c6(suite):
    suite.events = []
    a, b, meta, setup_errors = _setup_two(suite, 14)
    context_main, page_main, phase_main, errors_main, held = _hold_main_import(suite)
    context_remote, page_remote, phase_remote, errors_remote = suite.open("remote")
    try:
        phase_main["value"] = "main-import"
        R.import_projects(page_main, [a], suite.tmp_dir)
        assert len(held) == 1, "main pending import was not held"
        print("UI c6: main import pending with one held save")

        suite.login(page_remote, suite.config["email_c"], suite.config["password_c"])
        phase_remote["value"] = "remote-import"
        R.import_projects(page_remote, [b], suite.tmp_dir)
        R.wait_synced(page_remote)
        suite.wait_version(15)
        print("UI c6: remote import saved v15 while main pending; no conflict UI shown")

        _release_main(suite, page_main, phase_main, held)
        assert page_main.get_by_text("检测到同步冲突").count() == 0
        print(f"UI c6: stale response auto-merged; conflict_count=0; "
              f"sync={page_main.locator('.sync-status').inner_text().strip()}")
        suite.assert_cloud(16, ["phase26-a", "phase26-b"])
        suite.assert_events([
            event_expect("setup", "setup", 13, True, 14, ["phase26-a", "phase26-b"]),
            event_expect("remote", "remote-import", 14, True, 15, ["phase26-b"]),
            event_expect("main", "main-import", 14, False, 15, ["phase26-a"]),
            event_expect("main", "auto-merge", 15, True, 16, ["phase26-a", "phase26-b"]),
        ], "c6-base-cross-auto")
        assert not setup_errors and not errors_main and not errors_remote, (
            setup_errors, errors_main, errors_remote
        )
        print("PASS c6-base-cross-auto: merged==base but remote changed, saves union v16")
    finally:
        for route in held:
            try:
                route.abort()
            except Exception:
                pass
        for context in (context_main, context_remote):
            try:
                context.close()
            except Exception:
                pass


def _held_payload(route):
    try:
        body = json.loads(route.request.post_data or "null")
    except Exception:
        body = {}
    projects = body.get("p_projects")
    if not isinstance(projects, list):
        projects = []
    meta = next((item for item in projects
                 if isinstance(item, dict) and item.get("id") == META_ID), None)
    plan_meta = (meta or {}).get("planflowMeta") or {}
    tombstones = plan_meta.get("tombstones") if isinstance(plan_meta, dict) else []
    return {
        "base": body.get("p_base_version"),
        "has_meta": meta is not None,
        "project_ids": project_ids(projects),
        "tombstone_keys": sorted(
            f"{item.get('kind')}:{item.get('id')}"
            for item in (tombstones or [])
            if isinstance(item, dict) and item.get("kind") and item.get("id")
        ),
    }


def _local_state(page, uid):
    return page.evaluate(
        """(uid) => {
          let local = null;
          let draft = null;
          try { local = JSON.parse(localStorage.getItem('planflow-v1-projects') || 'null'); } catch (e) {}
          try { draft = JSON.parse(localStorage.getItem('planflow-v2-cloud-draft:' + uid) || 'null'); } catch (e) {}
          const ids = value => Array.isArray(value)
            ? value.filter(item => item && item.id && item.id !== '__planflow_meta__').map(item => item.id).sort()
            : null;
          return {
            local_ids: ids(local),
            draft_ids: ids(draft && draft.projects),
            draft_base: draft && draft.baseVersion,
          };
        }""",
        uid,
    )


def _wait_for_held_save(suite, page, held, *, label, expected_base,
                        expected_ids, expected_tombstones, deleted_id):
    deadline = time.time() + 15
    while time.time() < deadline:
        if held:
            route = held[0]
            payload = _held_payload(route)
            if payload["base"] != expected_base:
                raise AssertionError(f"{label}: held request base={payload['base']}, expected {expected_base}")
            if payload["project_ids"] != sorted(expected_ids):
                raise AssertionError(
                    f"{label}: held request project_ids={payload['project_ids']}, "
                    f"expected {sorted(expected_ids)}"
                )
            if payload["tombstone_keys"] != sorted(expected_tombstones):
                raise AssertionError(
                    f"{label}: held request tombstones={payload['tombstone_keys']}, "
                    f"expected {sorted(expected_tombstones)}"
                )
            if not payload["has_meta"]:
                raise AssertionError(f"{label}: held request has no __planflow_meta__")
            return route
        page.wait_for_timeout(100)

    state = _local_state(page, suite.uid)
    try:
        sync = page.locator(".sync-status").inner_text().strip()
    except Exception:
        sync = "<unavailable>"
    observed = [event for event in suite.events if event.get("network") == "ok"]
    local_ids = state.get("local_ids")
    draft_ids = state.get("draft_ids")
    if observed:
        detail = "save request was observed but not intercepted (or did not stay held)"
    elif local_ids is not None and deleted_id not in local_ids:
        detail = "local state removed the project but no save request was sent within 15s"
    elif draft_ids is not None and deleted_id not in draft_ids:
        detail = "local draft removed the project but no save request was sent within 15s"
    else:
        detail = "delete UI/state did not update before timeout"
    raise AssertionError(
        f"{label}: no held save request; {detail}; sync={sync!r}; "
        f"local_ids={local_ids}; draft_ids={draft_ids}; draft_base={state.get('draft_base')}; "
        f"observed_events={json.dumps(observed, ensure_ascii=False, default=str)}"
    )


def _c7_after_setup(suite, a, b, *, with_setup_event, setup_errors):
    pre = suite.wait_version(17)
    assert project_ids(pre["projects"]) == ["phase26-a", "phase26-b"], pre
    assert tombstone_keys(pre["projects"]) == [], pre
    assert find_meta(pre["projects"]) is not None
    print("UI c7 pre-state: v17 project_ids=[phase26-a,phase26-b] tombstones=[]")

    context_main, page_main, phase_main, errors_main, held = _hold_main_import(suite)
    context_remote, page_remote, phase_remote, errors_remote = suite.open("remote")
    try:
        phase_main["value"] = "main-delete"
        try:
            suite.delete_project(page_main, a["title"])
        except Exception as error:
            raise AssertionError(f"c7: delete UI failed before any save: {error}") from error
        route = _wait_for_held_save(
            suite, page_main, held,
            label="c7-main-delete",
            expected_base=17,
            expected_ids=["phase26-b"],
            expected_tombstones=["project:phase26-a"],
            deleted_id="phase26-a",
        )
        payload = _held_payload(route)
        print("UI c7: held delete request " + json.dumps(payload, ensure_ascii=False, sort_keys=True))

        suite.login(page_remote, suite.config["email_c"], suite.config["password_c"])
        phase_remote["value"] = "remote-edit"
        R.modify_project_title(page_remote, a["title"], f"{a['title']}-远端")
        R.wait_synced(page_remote)
        suite.wait_version(18)
        print("UI c7: remote edit saved v18 while main delete is held; no conflict UI shown")

        _release_main(suite, page_main, phase_main, held)
        assert page_main.get_by_text("检测到同步冲突").count() == 0
        print(f"UI c7: stale delete auto-merged with tombstone; conflict_count=0; "
              f"sync={page_main.locator('.sync-status').inner_text().strip()}")
        suite.assert_cloud(19, ["phase26-b"], ["project:phase26-a"])
        expected = [
            event_expect("remote", "remote-edit", 17, True, 18, ["phase26-a", "phase26-b"]),
            event_expect("main", "main-delete", 17, False, 18, ["phase26-b"],
                         ["project:phase26-a"]),
            event_expect("main", "auto-merge", 18, True, 19, ["phase26-b"],
                         ["project:phase26-a"]),
        ]
        if with_setup_event:
            expected.insert(0, event_expect("setup", "setup", 16, True, 17,
                                            ["phase26-a", "phase26-b"]))
        suite.assert_events(expected, "c7-tombstone-auto" if with_setup_event else C7_RETRY["name"])
        assert not setup_errors and not errors_main and not errors_remote, (
            setup_errors, errors_main, errors_remote
        )
        print("PASS c7: tombstone wins, B retained, v19")
    finally:
        for route in held:
            try:
                route.abort()
            except Exception:
                pass
        for context in (context_main, context_remote):
            try:
                context.close()
            except Exception:
                pass


def test_c7(suite):
    suite.events = []
    a, b, meta, setup_errors = _setup_two(suite, 17)
    _c7_after_setup(suite, a, b, with_setup_event=True, setup_errors=setup_errors)


def test_c7_retry(suite):
    suite.events = []
    a = suite.new_project("phase26-a", "项目A", "任务A")
    b = suite.new_project("phase26-b", "项目B", "任务B")
    _c7_after_setup(suite, a, b, with_setup_event=False, setup_errors=[])



def test_c8(suite):
    suite.events = []
    row = R.fetch_cloud_row(suite.c_token, suite.config)
    assert row is not None and row["version"] == 19, row
    assert not R.has_active_pomodoro(row["projects"]), "active pomodoro before restore"
    assert not R.has_active_timer(row["projects"]), "active timer before restore"

    context, page, phase, errors = suite.open("main")
    try:
        suite.login(page, suite.config["email_c"], suite.config["password_c"])
        phase["value"] = "restore"
        R.import_projects(page, suite.backup_projects, suite.tmp_dir)
        R.wait_synced(page)
        restored = suite.wait_version(20)
        assert project_map(restored["projects"]) == project_map(suite.backup_projects), (
            "restored projects are not deep-equal to the C backup"
        )
        assert not R.has_active_pomodoro(restored["projects"])
        assert not R.has_active_timer(restored["projects"])
        suite.assert_events([
            event_expect("main", "restore", 19, True, 20, project_ids(suite.backup_projects)),
        ], "c8-restore")
        assert not errors, errors
        print("PASS c8-restore: full backup restored, v20")
    finally:
        context.close()


def test_c8_restore_v6(suite):
    suite.events = []
    if suite.c8_backup_row is None or suite.c8_restore_projects is None:
        raise RuntimeError("C8-only mode must set the fixed v6 backup before running")
    backup_row = suite.c8_backup_row
    restore_projects = suite.c8_restore_projects
    if backup_row.get("user_id") != suite.uid:
        raise RuntimeError("C8 backup user_id does not match the signed-in C account")
    if suite.c8_backup_sha != C8_BACKUP_SHA:
        raise RuntimeError("C8-only mode loaded an unexpected backup hash")
    if hashlib.sha256(C8_BACKUP_PATH.read_bytes()).hexdigest() != C8_BACKUP_SHA:
        raise RuntimeError("C8 fixed v6 backup changed before restore")

    current = R.fetch_cloud_row(suite.c_token, suite.config)
    if current is None:
        raise RuntimeError("C8 current row is missing")
    validate_c8_prestate(current)

    context, page, phase, errors = suite.open("main")
    try:
        suite.login(page, suite.config["email_c"], suite.config["password_c"])
        phase["value"] = "restore-v6"
        R.import_projects(page, restore_projects, suite.tmp_dir)
        R.wait_synced(page)
        restored = suite.wait_version(C8_RESTORE["end"])
        validate_c8_restored(restored["projects"], backup_row["projects"])
        if restored.get("version") != C8_RESTORE["end"]:
            raise RuntimeError(f"C8 final version is {restored.get('version')}, expected 20")
        suite.assert_events([
            event_expect("main", "restore-v6", C8_RESTORE["start"], True,
                         C8_RESTORE["end"], ["bc-c"], []),
        ], C8_RESTORE["name"])
        validate_c8_events(suite.events)
        if hashlib.sha256(C8_BACKUP_PATH.read_bytes()).hexdigest() != C8_BACKUP_SHA:
            raise RuntimeError("C8 fixed v6 backup changed during restore")
        assert not errors, errors
        print("PASS c8-restore-v6: fixed v6 backup restored, v20")
    finally:
        context.close()


def normalize_roundtrip(browser, app_url, projects):
    errors = []
    context, page = new_page(browser, errors, [])
    try:
        page.goto(app_url, wait_until="domcontentloaded")
        wait_app(page)
        result = page.evaluate(
            """async (projects) => {
              const normalize = await import('/src/normalize.ts');
              const stable = await import('/src/stableJson.ts');
              const out = normalize.normalizeProjects(projects);
              return {
                changed: out.report.changed,
                equal: stable.valuesEqual(out.projects, projects),
                repaired: out.report.repaired,
                dropped: out.report.dropped,
              };
            }""",
            projects,
        )
        assert not errors, errors
        return result
    finally:
        context.close()


def save_backup(uid, row):
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    path = BACKUP_DIR / f"c-v{row['version']}-{int(time.time())}.json"
    payload = {"user_id": uid, "row": row}
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    return path


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    try:
        account, selected = parse_args(argv)
    except RuntimeError as error:
        print(f"ERROR: {error}")
        return 2
    if account is None:
        return 0
    if account == "SELF":
        self_check()
        return 0

    try:
        config = R.require_env()
        R.configure_account("C", config)
        R.require_write_gate(config, selected, "C")
        retry_c7 = selected == [C7_RETRY["name"]]
        c8_mode = selected == [C8_RESTORE["name"]]
        expected_base = (
            C7_RETRY["start"] if retry_c7
            else C8_RESTORE["start"] if c8_mode
            else EXPECTED_C_BASE_VERSION
        )
        c_email = config["email_c"]
        c_password = config["password_c"]
        c_token = R.auth_token(c_email, c_password, config)
        c_uid = R.auth_user_id(c_token, config)
        c_row = R.fetch_cloud_row(c_token, config)
        if c_row is None:
            raise RuntimeError("C has no user_projects row; refusing to run")
        if c_row["version"] != expected_base:
            raise RuntimeError(
                f"C baseline version is {c_row['version']}, expected {expected_base}; "
                "the published version chain no longer applies, refusing to run"
            )
        if retry_c7:
            if project_ids(c_row["projects"]) != ["phase26-a", "phase26-b"]:
                raise RuntimeError(
                    "C7 retry requires C project_ids [phase26-a, phase26-b], got "
                    f"{project_ids(c_row['projects'])}"
                )
            if tombstone_keys(c_row["projects"]) != []:
                raise RuntimeError(
                    f"C7 retry requires no tombstones, got {tombstone_keys(c_row['projects'])}"
                )
        if c8_mode:
            validate_c8_prestate(c_row)
        if R.has_active_pomodoro(c_row["projects"]) or R.has_active_timer(c_row["projects"]):
            raise RuntimeError("C has an active timer/pomodoro; settle it before running")

        b_token = R.auth_token(config["email_b"], config["password_b"], config)
        b_before = R.fetch_cloud_row(b_token, config)
        if b_before is None:
            raise RuntimeError("B has no user_projects row; read-only comparison is impossible")
        b_uid = R.auth_user_id(b_token, config) if c8_mode else None

        c8_backup_row = None
        c8_backup_sha = None
        c8_b_snapshot = None
        if c8_mode:
            _, c8_backup_sha, c8_backup_row = load_c8_backup(c_uid)
            c8_b_snapshot = json.loads(C8_B_SNAPSHOT_PATH.read_text(encoding="utf-8"))["row"]
            b_before_full = {"user_id": b_uid, **b_before}
            if b_before_full != c8_b_snapshot:
                raise RuntimeError("B live row is not deep-equal to the original B snapshot")
            print(f"C8 restore source: {C8_BACKUP_PATH} sha256={c8_backup_sha}")
            print("C8 restore source project_ids: " + json.dumps(project_ids(c8_backup_row["projects"])))
        elif retry_c7:
            print("C7 retry uses existing v17 state; the C v6 backup is not overwritten")
        else:
            backup_path = save_backup(c_uid, c_row)
            print(f"C backup: {backup_path}")
        print(f"B read-only row: v{b_before['version']}; keeping full row snapshot")
    except RuntimeError as error:
        print(f"ERROR: {error}")
        return 2

    tmp_dir = Path(tempfile.mkdtemp(prefix="planflow-p26-"))
    port = free_port()
    proc = None
    try:
        proc = start_vite(port, {
            "VITE_SUPABASE_URL": config["url"],
            "VITE_SUPABASE_PUBLISHABLE_KEY": config["key"],
            "VITE_SUPABASE_ANON_KEY": config["key"],
        })
        app_url = f"http://localhost:{port}"
        with sync_playwright() as playwright:
            try:
                browser = playwright.chromium.launch(channel="chrome", headless=True)
            except Exception:
                browser = playwright.chromium.launch(headless=True)
            try:
                normalize_source = c8_backup_row["projects"] if c8_mode else c_row["projects"]
                roundtrip = normalize_roundtrip(browser, app_url, normalize_source)
                if c8_mode:
                    validate_c8_normalize(roundtrip)
                elif roundtrip["changed"] or not roundtrip["equal"]:
                    raise RuntimeError(
                        "C backup does not normalize cleanly; refusing to run: "
                        f"{json.dumps(roundtrip, ensure_ascii=False)}"
                    )
                print("PASS C backup normalize round-trip: changed=false, equal=true")

                suite = Suite(browser, app_url, tmp_dir, config, c_uid, c_token, c_row)
                if c8_mode:
                    suite.c8_backup_row = c8_backup_row
                    suite.c8_restore_projects = copy.deepcopy(c8_backup_row["projects"])
                    suite.c8_backup_sha = c8_backup_sha
                    suite.c8_b_snapshot = c8_b_snapshot
                tests = suite.run()
                for name in selected:
                    suite.events = []
                    if name == C7_RETRY["name"]:
                        plan = C7_RETRY
                    elif name == C8_RESTORE["name"]:
                        plan = C8_RESTORE
                    else:
                        plan = VERSION_PLAN[name]
                    print(f"RUN {name}: v{plan['start']} -> v{plan['end']}")
                    try:
                        tests[name](suite)
                    except Exception:
                        print("FAILED_EVENTS", json.dumps(suite.events, ensure_ascii=False, default=str))
                        raise
                    row = suite.wait_version(plan["end"])
                    assert project_ids(row["projects"]) != [], "unexpected empty C document"
                print("PASS Phase 26 C-only merge suite")

                b_after = R.fetch_cloud_row(b_token, config)
                assert b_after == b_before, "B changed during the C-only suite"
                if c8_mode:
                    b_after_full = {"user_id": b_uid, **b_after}
                    assert b_after_full == c8_b_snapshot, "B changed during C8 restore"
                    assert hashlib.sha256(C8_BACKUP_PATH.read_bytes()).hexdigest() == C8_BACKUP_SHA, (
                        "C8 fixed v6 backup changed"
                    )
                print("PASS B read-only full-row comparison: version/updated_at/projects unchanged")
                return 0
            finally:
                browser.close()
    except Exception as error:
        print(f"ERROR: {type(error).__name__}: {error}")
        return 1
    finally:
        if proc:
            stop_process(proc)
        shutil.rmtree(tmp_dir, ignore_errors=True)


if __name__ == "__main__":
    raise SystemExit(main())
