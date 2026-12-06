"""Phase 27A C-only real runner: reviews, checkin, timer, then restore C v20.

Sequence and budget (C must start at v32):
  reviews  1 success  32 -> 33
  checkin  5 success  33 -> 38
  timer   11 success  38 -> 49
  restore  1 success  49 -> 50
Total 18 success, 0 CAS false, 0 extra. A/B are read-only and never logged in.

C v20 is backed up before tests and restored only after all tests pass. No SQL,
no service_role, no direct database write. Not executed in the preparation round.
"""

import hashlib
import json
import sys
import tempfile
import time
import urllib.parse
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))

import a_reset_common as A_RESET  # noqa: E402
import real_supabase as R  # noqa: E402
from phase1_fixes import free_port, new_page, start_vite, stop_process, wait_app  # noqa: E402

META_ID = "__planflow_meta__"
C_START = 32
C_AFTER_TESTS = 49
C_AFTER_RESTORE = 50
B_SNAPSHOT = Path(__file__).resolve().parent / ".c-backups" / "b-readonly-v82-20261206T100537Z.json"


def parse_args(argv):
    if argv not in (["--account", "C"], ["--account", "c"]):
        raise RuntimeError("use --account C; nothing runs by default")
    return True


def ui_login(page, email, password):
    page.get_by_role("button", name="登录", exact=True).first.click()
    page.wait_for_selector("text=登录 PlanFlow", timeout=10000)
    page.locator("input[type=email]").fill(email)
    page.locator("input[type=password]").fill(password)
    page.locator(".modal").get_by_role("button", name="登录", exact=True).click()
    page.wait_for_selector("text=登录 PlanFlow", state="detached", timeout=20000)
    page.wait_for_selector(".sync-status", timeout=10000)


def read_row(token, config, uid):
    url = (config["url"].rstrip("/") + "/rest/v1/user_projects"
           "?select=user_id,projects,version,updated_at&user_id=eq." + urllib.parse.quote(uid))
    request = urllib.request.Request(url, headers={
        "apikey": config["key"], "Authorization": f"Bearer {token}",
        "Accept": "application/json",
    })
    with urllib.request.urlopen(request, timeout=25) as response:
        rows = json.loads(response.read().decode() or "null")
    if isinstance(rows, dict) and "projects" in rows:
        rows = [rows]
    if not isinstance(rows, list) or len(rows) != 1:
        raise RuntimeError(f"expected one row, got {rows!r}")
    return rows[0]


def auth_user(token, config):
    request = urllib.request.Request(
        config["url"].rstrip("/") + "/auth/v1/user",
        headers={"apikey": config["key"], "Authorization": f"Bearer {token}"},
    )
    with urllib.request.urlopen(request, timeout=25) as response:
        return json.loads(response.read().decode() or "null")


def wait_version(token, config, expected, page=None, timeout=20):
    deadline = time.time() + timeout
    last = None
    while time.time() < deadline:
        row = R.fetch_cloud_row(token, config)
        last = row["version"] if row else None
        if last is not None and last > expected:
            raise RuntimeError(
                f"C version overshoot: expected {expected}, actual {last}; "
                f"last_row={json.dumps(row, ensure_ascii=False)}"
            )
        if last == expected:
            return row
        if page:
            page.wait_for_timeout(150)
        else:
            time.sleep(0.15)
    raise RuntimeError(f"C version {last} != {expected} (timeout)")


def assert_phase_event(events, phase, base, version):
    matches = [
        event for event in events
        if event.get("network") == "ok"
        and event.get("request_phase") == phase
        and event.get("base") == base
        and event.get("saved") is True
        and event.get("version") == version
    ]
    if len(matches) != 1:
        raise RuntimeError(
            f"phase event mismatch for {phase}: expected one base={base} v={version}; "
            f"events={json.dumps(events, ensure_ascii=False, default=str)}"
        )
    return matches[0]


def meta_of(projects):
    return next((p for p in projects if isinstance(p, dict) and p.get("id") == META_ID), None)


def project_ids(projects):
    return sorted(p.get("id") for p in projects
                  if isinstance(p, dict) and p.get("id") and p.get("id") != META_ID)


def import_ui(page, projects, tmp_dir, name):
    page.get_by_role("button", name="设置与数据").first.click()
    page.wait_for_selector(".settings-panel", timeout=10000)
    source = Path(tmp_dir) / f"{name}.json"
    source.write_text(json.dumps(projects, ensure_ascii=False), encoding="utf-8")
    page.locator('input[type="file"]').set_input_files(str(source))
    page.wait_for_selector("text=确认导入数据", timeout=10000)
    page.get_by_role("button", name="确认导入").click()
    page.wait_for_selector("text=确认导入数据", state="detached", timeout=10000)
    page.wait_for_selector(".sync-status:has-text('已同步')", timeout=20000)


def reviews_flow(browser, url, uid, email, password, token, config, events, phase):
    marker = "云端复盘-" + str(int(time.time()))
    phase["value"] = "reviews-save"
    ca, pa = new_page(browser, [], [])
    cb, pb = new_page(browser, [], [])
    R.install_rpc_recorder(pa, "page1", phase, events)
    R.install_rpc_recorder(pb, "page2", phase, events)
    try:
        pa.goto(url, wait_until="domcontentloaded")
        wait_app(pa)
        ui_login(pa, email, password)
        R.wait_synced(pa)
        pb.goto(url, wait_until="domcontentloaded")
        wait_app(pb)
        ui_login(pb, email, password)
        R.wait_synced(pb)
        pa.get_by_role("button", name="复盘统计").first.click()
        pa.wait_for_selector(".review-form", timeout=10000)
        pa.locator(".review-form textarea").first.fill(marker)
        pa.get_by_role("button", name="保存本周复盘").click()
        R.wait_synced(pa)
        wait_version(token, config, 33, pa)
        assert_phase_event(events, "reviews-save", 32, 33)
        pb.reload(wait_until="domcontentloaded")
        wait_app(pb)
        R.wait_synced(pb)
        pb.get_by_role("button", name="复盘历史").first.click()
        pb.wait_for_selector(f".review-history-list:has-text('{marker}')", timeout=15000)
    finally:
        ca.close()
        cb.close()


def timer_flow(browser, url, uid, email, password, token, config, events, phase, tmp_dir):
    marker = "云端计时-" + str(int(time.time()))
    project = R.real_two_task_project("real-timer", marker)
    c1, p1 = new_page(browser, [], [])
    c2, p2 = new_page(browser, [], [])
    R.install_rpc_recorder(p1, "page1", phase, events)
    R.install_rpc_recorder(p2, "page2", phase, events)
    try:
        p1.goto(url, wait_until="domcontentloaded")
        wait_app(p1)
        ui_login(p1, email, password)
        R.wait_synced(p1)
        phase["value"] = "timer-import"
        R.import_projects(p1, [project], tmp_dir)
        R.wait_synced(p1)
        wait_version(token, config, 39, p1)
        assert_phase_event(events, "timer-import", 38, 39)
        p2.goto(url, wait_until="domcontentloaded")
        wait_app(p2)
        ui_login(p2, email, password)
        R.wait_synced(p2)
        R.open_task_by_index(p1, 0)
        phase["value"] = "timer-start"
        p1.get_by_role("button", name="开始计时").click()
        p1.wait_for_selector(".focus-center", timeout=10000)
        p1.locator(".modal [data-modal-close]").click()
        R.wait_synced(p1)
        wait_version(token, config, 40, p1)
        assert_phase_event(events, "timer-start", 39, 40)
        p2.reload(wait_until="domcontentloaded")
        wait_app(p2)
        R.wait_synced(p2)
        p2.wait_for_selector(".focus-btn.active", timeout=15000)
        R.open_project(p2)
        if p2.locator(".stage-task .task-status-icon").count() == 0:
            p2.locator(".stage-toggle").first.click()
        p2.locator(".stage-task-main").nth(1).click()
        p2.wait_for_selector(".task-drawer", timeout=10000)
        p2.get_by_role("button", name="开始计时").click()
        p2.wait_for_selector(".toast:has-text('已有计时器')", timeout=5000)
        p2.locator('.task-drawer button[aria-label="关闭任务详情"]').click()
        p2.locator(".focus-btn").click()
        p2.wait_for_selector(".focus-center", timeout=10000)
        p2.wait_for_timeout(2100)
        phase["value"] = "timer-end"
        p2.get_by_role("button", name="结束并保存").click()
        R.wait_synced(p2)
        wait_version(token, config, 41, p2)
        assert_phase_event(events, "timer-end", 40, 41)
        p1.reload(wait_until="domcontentloaded")
        wait_app(p1)
        R.wait_synced(p1)
        R.open_task_by_index(p1, 0)
        actual = p1.locator(".task-drawer .tag-muted", has_text="实际").inner_text()
        if "实际 0h" in actual or "实际 0.000h" in actual:
            raise RuntimeError(f"timer actual hours not recorded: {actual}")
        for index, (title, parent, base, version) in enumerate((
            ("云端一级", None, 41, 42),
            ("云端二级", "云端一级", 42, 43),
            ("云端三级", "云端二级", 43, 44),
        ), start=1):
            phase["value"] = f"timer-subtask-{index}"
            R.add_subtask_real(p1, title, parent)
            R.wait_synced(p1)
            wait_version(token, config, version, p1)
            assert_phase_event(events, f"timer-subtask-{index}", base, version)
        phase["value"] = "timer-note-add"
        p1.locator("#note-input").fill("云端执行记录")
        p1.get_by_role("button", name="添加记录").click()
        R.wait_synced(p1)
        wait_version(token, config, 45, p1)
        assert_phase_event(events, "timer-note-add", 44, 45)
        phase["value"] = "timer-note-edit"
        p1.get_by_role("button", name="编辑执行记录").click()
        p1.locator('textarea[aria-label="执行记录内容"]').fill("云端执行记录-改")
        p1.get_by_role("button", name="保存修改").click()
        R.wait_synced(p1)
        wait_version(token, config, 46, p1)
        assert_phase_event(events, "timer-note-edit", 45, 46)
        p1.locator('.task-drawer button[aria-label="关闭任务详情"]').click()
        phase["value"] = "timer-reorder"
        source = p1.locator(".stage-task").nth(1)
        target = p1.locator(".stage-task").first
        source.locator(".task-drag").drag_to(target, target_position={"x": 120, "y": 5})
        R.wait_synced(p1)
        wait_version(token, config, 47, p1)
        assert_phase_event(events, "timer-reorder", 46, 47)
        R.open_project_list(p1)
        phase["value"] = "timer-archive"
        card = p1.locator(".project-list-grid .project-card", has_text=marker).first
        card.locator(".project-card-actions .menu-wrap > button").click()
        p1.locator(".project-menu").get_by_role("button", name="归档项目", exact=True).click()
        p1.locator(".modal").get_by_role("button", name="归档项目", exact=True).click()
        R.wait_synced(p1)
        wait_version(token, config, 48, p1)
        assert_phase_event(events, "timer-archive", 47, 48)
        p1.locator('select[aria-label="归档筛选"]').select_option("archived")
        phase["value"] = "timer-restore"
        card = p1.locator(".project-list-grid .project-card", has_text=marker).first
        card.locator(".project-card-actions .menu-wrap > button").click()
        p1.locator(".project-menu").get_by_role("button", name="恢复归档", exact=True).click()
        p1.locator(".modal").get_by_role("button", name="恢复归档", exact=True).click()
        R.wait_synced(p1)
        wait_version(token, config, 49, p1)
        assert_phase_event(events, "timer-restore", 48, 49)
    finally:
        c1.close()
        c2.close()


def checkin_flow(browser, url, uid, email, password, token, config, events, phase):
    marker = "云端打卡-" + str(int(time.time()))
    c1, p1 = new_page(browser, [], [])
    c2, p2 = new_page(browser, [], [])
    R.install_rpc_recorder(p1, "page1", phase, events)
    R.install_rpc_recorder(p2, "page2", phase, events)
    try:
        p1.goto(url, wait_until="domcontentloaded")
        wait_app(p1)
        ui_login(p1, email, password)
        R.wait_synced(p1)
        p2.goto(url, wait_until="domcontentloaded")
        wait_app(p2)
        ui_login(p2, email, password)
        R.wait_synced(p2)

        phase["value"] = "checkin-create"
        R.open_checkin(p1)
        p1.locator(".page-actions").get_by_role("button", name="新建常驻任务").click()
        p1.wait_for_selector(".checkin-form", timeout=10000)
        p1.locator(".checkin-form input").first.fill(marker)
        p1.get_by_role("button", name="创建任务").click()
        R.wait_synced(p1)
        wait_version(token, config, 34, p1)
        assert_phase_event(events, "checkin-create", 33, 34)

        p2.reload(wait_until="domcontentloaded")
        wait_app(p2)
        R.wait_synced(p2)
        R.open_checkin(p2)
        p2.wait_for_selector(f".checkin-card:has-text('{marker}')", timeout=25000)
        phase["value"] = "checkin-record-1"
        p2.locator(".checkin-card", has_text=marker).locator(".primary-btn").click()
        R.wait_synced(p2)
        wait_version(token, config, 35, p2)
        assert_phase_event(events, "checkin-record-1", 34, 35)

        p1.reload(wait_until="domcontentloaded")
        wait_app(p1)
        R.wait_synced(p1)
        R.open_checkin(p1)
        p1.wait_for_selector(f".checkin-card:has-text('{marker}')", timeout=25000)
        phase["value"] = "checkin-record-2"
        p1.locator(".checkin-card", has_text=marker).locator(".primary-btn").click()
        R.wait_synced(p1)
        wait_version(token, config, 36, p1)
        assert_phase_event(events, "checkin-record-2", 35, 36)

        p2.reload(wait_until="domcontentloaded")
        wait_app(p2)
        R.wait_synced(p2)
        R.open_checkin(p2)
        p2.wait_for_selector(f".checkin-card:has-text('{marker}')", timeout=25000)
        phase["value"] = "checkin-edit"
        p2.locator(".checkin-card", has_text=marker).locator(".checkin-menu-btn").click()
        p2.locator(".checkin-menu").get_by_role("button", name="记录详情", exact=True).click()
        p2.wait_for_selector(".checkin-detail", timeout=10000)
        p2.locator(".checkin-detail").get_by_role("button", name="编辑任务").click()
        p2.wait_for_selector(".checkin-form", timeout=10000)
        p2.locator(".checkin-form input").first.fill(marker + "-改")
        p2.get_by_role("button", name="保存修改").click()
        R.wait_synced(p2)
        wait_version(token, config, 37, p2)
        assert_phase_event(events, "checkin-edit", 36, 37)

        p1.reload(wait_until="domcontentloaded")
        wait_app(p1)
        R.wait_synced(p1)
        R.open_checkin(p1)
        p1.wait_for_selector(f".checkin-card:has-text('{marker}-改')", timeout=25000)
        phase["value"] = "checkin-delete"
        p1.locator(".checkin-card", has_text=marker + "-改").locator(".checkin-menu-btn").click()
        p1.locator(".checkin-menu").get_by_role("button", name="记录详情", exact=True).click()
        p1.wait_for_selector(".checkin-detail", timeout=10000)
        p1.locator(".checkin-detail").get_by_role("button", name="删除任务").click()
        p1.locator(".modal").get_by_role("button", name="删除常驻任务").click()
        R.wait_synced(p1)
        wait_version(token, config, 38, p1)
        assert_phase_event(events, "checkin-delete", 37, 38)
    finally:
        c1.close()
        c2.close()


def dump_failure(events, token, config, uid):
    print("FAILED_EVENTS", json.dumps(events, ensure_ascii=False, default=str))
    try:
        print("FAILED_C", json.dumps(read_row(token, config, uid),
                                    ensure_ascii=False, default=str))
    except Exception as state_error:
        print("FAILED_C_UNAVAILABLE", f"{type(state_error).__name__}: {state_error}")


def main(argv=None):
    try:
        parse_args(sys.argv[1:] if argv is None else argv)
    except RuntimeError as error:
        print(f"ERROR: {error}")
        return 2
    config = R.require_env()
    R.configure_account("C", config)
    R.require_write_gate(config, ["phase27a"], "C")
    c_email, c_password = config["email_c"], config["password_c"]
    c_token = R.auth_token(c_email, c_password, config)
    c_uid = R.auth_user_id(c_token, config)
    b_token = R.auth_token(config["email_b"], config["password_b"], config)
    a_token = R.auth_token(config["email_a"], config["password_a"], config)
    b_uid = R.auth_user_id(b_token, config)
    a_uid = R.auth_user_id(a_token, config)
    c_row = read_row(c_token, config, c_uid)
    b_before = read_row(b_token, config, b_uid)
    a_before = read_row(a_token, config, a_uid)
    if c_row["version"] != C_START:
        raise RuntimeError(f"C version {c_row['version']} != {C_START}")
    if b_before["version"] != 82 or b_before != json.loads(B_SNAPSHOT.read_text(encoding="utf-8"))["row"]:
        raise RuntimeError("B is not at the expected v82 snapshot")
    if a_before["version"] != 655:
        raise RuntimeError(f"A version {a_before['version']} != 655")
    A_RESET.validate_clean_projects(a_before["projects"])
    if R.has_active_pomodoro(c_row["projects"]) or R.has_active_timer(c_row["projects"]):
        raise RuntimeError("C has active timer/pomodoro")

    backup_path = Path(__file__).resolve().parent / ".c-backups" / "c-pre-27a-v20-1796572168.json"
    expected_backup_sha = "cc9284c634c720a59ed45043c47df70dcc229285ed142f0ec42441c506da6750"
    if hashlib.sha256(backup_path.read_bytes()).hexdigest() != expected_backup_sha:
        raise RuntimeError("C v20 backup SHA256 mismatch")
    backup = json.loads(backup_path.read_text(encoding="utf-8"))
    if backup.get("account") != "C" or backup.get("row", {}).get("version") != 20:
        raise RuntimeError("C v20 backup structure mismatch")
    if backup["row"].get("user_id") != c_uid:
        raise RuntimeError("C v20 backup UID mismatch")
    if c_row["projects"] != backup["row"]["projects"]:
        raise RuntimeError("C current business data differs from C v20 backup")
    print("C_V20_BACKUP", backup_path, expected_backup_sha)

    tmp_dir = Path(tempfile.mkdtemp(prefix="planflow-p27a-real-"))
    port = free_port()
    proc = None
    try:
        proc = start_vite(port, {
            "VITE_SUPABASE_URL": config["url"],
            "VITE_SUPABASE_PUBLISHABLE_KEY": config["key"],
            "VITE_SUPABASE_ANON_KEY": config["key"],
        })
        url = f"http://localhost:{port}"
        with sync_playwright() as playwright:
            try:
                browser = playwright.chromium.launch(channel="chrome", headless=True)
            except Exception:
                browser = playwright.chromium.launch(headless=True)
            try:
                events = []
                phase = {"value": "init"}
                try:
                    reviews_flow(browser, url, c_uid, c_email, c_password, c_token, config, events, phase)
                    checkin_flow(browser, url, c_uid, c_email, c_password, c_token, config, events, phase)
                    timer_flow(browser, url, c_uid, c_email, c_password, c_token, config, events, phase, tmp_dir)
                except Exception:
                    dump_failure(events, c_token, config, c_uid)
                    raise
                actual = [event for event in events if event.get("network") == "ok"]
                expected = [
                    ("reviews-save", 32, 33),
                    ("checkin-create", 33, 34),
                    ("checkin-record-1", 34, 35),
                    ("checkin-record-2", 35, 36),
                    ("checkin-edit", 36, 37),
                    ("checkin-delete", 37, 38),
                    ("timer-import", 38, 39),
                    ("timer-start", 39, 40),
                    ("timer-end", 40, 41),
                    ("timer-subtask-1", 41, 42),
                    ("timer-subtask-2", 42, 43),
                    ("timer-subtask-3", 43, 44),
                    ("timer-note-add", 44, 45),
                    ("timer-note-edit", 45, 46),
                    ("timer-reorder", 46, 47),
                    ("timer-archive", 47, 48),
                    ("timer-restore", 48, 49),
                ]
                if len(actual) != len(expected):
                    raise RuntimeError(f"unexpected event count: {len(actual)}")
                for event, (phase_name, base, version) in zip(actual, expected):
                    if (event.get("request_phase"), event.get("base"), event.get("saved"),
                            event.get("version")) != (phase_name, base, True, version):
                        raise RuntimeError(f"unexpected event: {event!r}")
                    if not (event.get("payload") or {}).get("has_meta"):
                        raise RuntimeError(f"missing meta payload: {event!r}")
                if STATE_VERSION(c_token, config) != C_AFTER_TESTS:
                    raise RuntimeError(f"C did not reach v{C_AFTER_TESTS} before restore")
                before_restore = read_row(c_token, config, c_uid)
                meta = meta_of(before_restore["projects"])["planflowMeta"]
                if project_ids(before_restore["projects"]) != ["real-timer"]:
                    raise RuntimeError("unexpected C project after timer")
                if len(meta["reviews"]) != 1 or len(meta["timeEntries"]) != 1:
                    raise RuntimeError("unexpected C meta after timer")
                if meta["checkinTasks"] or meta["checkinRecords"]:
                    raise RuntimeError("checkin meta not clean after timer")
                if meta["activeTimer"] is not None or meta["activePomodoro"] is not None:
                    raise RuntimeError("C has active timer/pomodoro after timer")

                restore_events = []
                restore_phase = {"value": "restore-v20"}
                restore_ctx, restore_page = new_page(browser, [], [])
                try:
                    R.install_rpc_recorder(restore_page, "restore", restore_phase, restore_events)
                    restore_page.goto(url, wait_until="domcontentloaded")
                    wait_app(restore_page)
                    ui_login(restore_page, c_email, c_password)
                    R.wait_synced(restore_page)
                    import_ui(restore_page, backup["row"]["projects"], tmp_dir, "c-v20-restore")
                    wait_version(c_token, config, C_AFTER_RESTORE, restore_page)
                    assert_phase_event(restore_events, "restore-v20", 49, 50)
                finally:
                    restore_ctx.close()
                print("C_EVENTS", json.dumps(events + restore_events, ensure_ascii=False, default=str))
                final = read_row(c_token, config, c_uid)
                if final["user_id"] != c_uid:
                    raise RuntimeError("C user_id changed during restore")
                if final["projects"] != backup["row"]["projects"]:
                    raise RuntimeError("C v20 restore is not exact")
                b_after = read_row(b_token, config, b_uid)
                a_after = read_row(a_token, config, a_uid)
                if b_after != b_before or a_after != a_before:
                    raise RuntimeError("A or B changed")
                print("C_RESTORED", json.dumps({
                    "version": final["version"], "project_ids": project_ids(final["projects"]),
                    "a_version": a_after["version"], "b_version": b_after["version"],
                }, ensure_ascii=False))
                print("PASS Phase 27A C-only reviews/checkin/timer + v20 restore")
                return 0
            finally:
                browser.close()
    finally:
        if proc:
            stop_process(proc)


def STATE_VERSION(token, config):
    return R.fetch_cloud_row(token, config)["version"]


if __name__ == "__main__":
    raise SystemExit(main())
