"""A-only account reset runner.

Two modes:
  --preflight  read-only: backup A, validate B/C, determine S/N branch, print budget.
  --run        preflight + A-only product-UI reset to one a-clean project + empty meta.

No B/C writes. No SQL/service_role. A keeps its Auth UID. The run mode requires
an interactive OVERWRITE confirmation and uses the current workspace Vite.

Usage:
    python tests/e2e/a_account_reset.py --preflight
    python tests/e2e/a_account_reset.py --run

Nothing runs by default. The script has not been executed against real Supabase
in this preparation round.
"""

import json
import sys
import tempfile
import time
import urllib.parse
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))

import a_reset_common as A  # noqa: E402
import real_supabase as R  # noqa: E402
from phase1_fixes import free_port, new_page, start_vite, stop_process, wait_app  # noqa: E402

B_SNAPSHOT = Path(__file__).resolve().parent / ".c-backups" / "b-readonly-v82-20261206T100537Z.json"
C_EXPECTED_VERSION = 20
B_EXPECTED_VERSION = 82


def parse_args(argv):
    mode = None
    account = None
    index = 0
    while index < len(argv):
        arg = argv[index]
        if arg in ("--account", "-a"):
            index += 1
            if index >= len(argv):
                raise RuntimeError("--account requires A")
            account = argv[index].upper()
        elif arg == "--preflight":
            mode = "preflight"
        elif arg == "--run":
            mode = "run"
        elif arg.startswith("-"):
            raise RuntimeError(f"unknown option: {arg}")
        else:
            raise RuntimeError(f"unknown argument: {arg}")
        index += 1
    if mode is None:
        raise RuntimeError("explicit --preflight or --run is required; nothing runs by default")
    if account != "A":
        raise RuntimeError("A reset is A-only; --account A is required")
    return mode


def read_full_row(token, config, uid):
    url = (config["url"].rstrip("/") + "/rest/v1/user_projects"
           "?select=user_id,projects,version,updated_at&user_id=eq."
           + urllib.parse.quote(uid))
    request = urllib.request.Request(
        url,
        headers={"apikey": config["key"], "Authorization": f"Bearer {token}",
                 "Accept": "application/json"},
    )
    with urllib.request.urlopen(request, timeout=25) as response:
        rows = json.loads(response.read().decode() or "null")
    if not isinstance(rows, list) or len(rows) != 1:
        raise RuntimeError(f"expected one row, got {rows!r}")
    return rows[0]


def backup_a(config):
    token = R.auth_token(config["email_a"], config["password_a"], config)
    uid = R.auth_user_id(token, config)
    row = read_full_row(token, config, uid)
    payload = A.backup_payload(uid, row)
    path = A.A_BACKUP_DIR / f"a-pre-reset-v{row['version']}-{int(time.time())}.json"
    A.write_backup(path, payload)
    return path, payload, row


def read_context(config):
    a_token = R.auth_token(config["email_a"], config["password_a"], config)
    b_token = R.auth_token(config["email_b"], config["password_b"], config)
    c_token = R.auth_token(config["email_c"], config["password_c"], config)
    b_uid = R.auth_user_id(b_token, config)
    c_uid = R.auth_user_id(c_token, config)
    b_row = read_full_row(b_token, config, b_uid)
    c_row = read_full_row(c_token, config, c_uid)
    if b_row["version"] != B_EXPECTED_VERSION:
        raise RuntimeError(f"B version {b_row['version']} != {B_EXPECTED_VERSION}")
    if c_row["version"] != C_EXPECTED_VERSION:
        raise RuntimeError(f"C version {c_row['version']} != {C_EXPECTED_VERSION}")
    b_snapshot = json.loads(B_SNAPSHOT.read_text(encoding="utf-8"))["row"]
    if b_row != b_snapshot:
        raise RuntimeError("B live row differs from original snapshot")
    return {
        "a_token": a_token, "b_token": b_token, "c_token": c_token,
        "b_uid": b_uid, "c_uid": c_uid, "b_row": b_row, "c_row": c_row,
    }


def preflight():
    config = R.require_env()
    path, payload, row = backup_a(config)
    branch = A.branch_for(row["projects"])
    budget = A.budget(row["version"], branch)
    A.validate_backup(payload, row["user_id"])
    A.validate_clean_projects(A.clean_projects())
    side = read_context(config)
    print(f"A backup: {path}")
    print(f"A user_id: {row['user_id']}; version: {row['version']}; branch: {branch}")
    print("A budget: " + json.dumps(budget, ensure_ascii=False))
    print("B/C read-only rows verified")
    return config, path, payload, row, branch, budget, side


def normalize_check(browser, app_url, projects):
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
              };
            }""",
            projects,
        )
        assert not errors, errors
        return result
    finally:
        context.close()


def run_reset():
    config = R.require_env()
    R.configure_account("A", config)
    R.require_write_gate(config, ["a-reset"], "A")
    config, backup_path, backup_payload, row, branch, budget, side = preflight()
    clean = A.clean_projects()
    start_version = row["version"]
    tmp_dir = Path(tempfile.mkdtemp(prefix="planflow-p27-a-run-"))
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
                normalized = normalize_check(browser, app_url, clean)
                if normalized.get("changed") or not normalized.get("equal"):
                    raise RuntimeError("A clean target does not normalize cleanly")
                errors = []
                context, page = new_page(browser, errors, [])
                events = []
                phase = {"value": "login-settle" if branch == "S" else "reset-import"}
                R.install_rpc_recorder(page, "main", phase, events)
                try:
                    page.goto(app_url, wait_until="domcontentloaded")
                    wait_app(page)
                    R.login(page, config["email_a"], config["password_a"])
                    R.wait_synced(page)
                    if branch == "S":
                        expected_settle = start_version + 1
                        deadline = time.time() + 20
                        while time.time() < deadline and R.fetch_cloud_row(side["a_token"], config)["version"] != expected_settle:
                            page.wait_for_timeout(150)
                        R.wait_synced(page)
                    phase["value"] = "reset-import"
                    R.import_projects(page, clean, tmp_dir)
                    R.wait_synced(page)
                    deadline = time.time() + 20
                    final_row = None
                    while time.time() < deadline:
                        final_row = R.fetch_cloud_row(side["a_token"], config)
                        if final_row and final_row["version"] == budget["end"]:
                            break
                        page.wait_for_timeout(150)
                    if not final_row or final_row["version"] != budget["end"]:
                        raise RuntimeError(f"A final version is not {budget['end']}")
                    if final_row["projects"] != clean:
                        raise RuntimeError("A clean target is not exactly applied")
                    A.validate_clean_projects(final_row["projects"])
                    expected = [
                        {"page": "main", "request_phase": phase_name, "base": base,
                         "saved": True, "version": version}
                        for phase_name, base, version in (
                            [("login-settle", start_version, start_version + 1)] if branch == "S" else []
                        ) + [("reset-import", budget["end"] - 1, budget["end"])]
                    ]
                    actual = [
                        {key: event.get(key) for key in
                         ("page", "request_phase", "base", "saved", "version")}
                        for event in events if event.get("network") == "ok"
                    ]
                    if actual != expected:
                        raise RuntimeError(f"unexpected RPC events: {actual!r}")
                    last_payload = [event for event in events if event.get("network") == "ok"][-1].get("payload") or {}
                    if last_payload.get("project_ids") != [A.A_CLEAN_ID]:
                        raise RuntimeError(f"unexpected reset payload: {last_payload!r}")
                    if last_payload.get("has_meta") is not True:
                        raise RuntimeError("reset payload has no meta")
                    if last_payload.get("tombstone_keys") != []:
                        raise RuntimeError(f"reset payload has tombstones: {last_payload!r}")
                    if json.loads(backup_path.read_text(encoding="utf-8")) != backup_payload:
                        raise RuntimeError("A backup changed during reset")
                    after = read_context(config)
                    if after["b_row"] != side["b_row"] or after["c_row"] != side["c_row"]:
                        raise RuntimeError("B or C changed during A reset")
                    if not errors:
                        print("PASS A reset: clean target applied with expected RPC/version")
                        print("A_EVENTS", json.dumps(events, ensure_ascii=False, default=str))
                        return 0
                    raise RuntimeError(f"page errors: {errors}")
                finally:
                    context.close()
            finally:
                browser.close()
    finally:
        if proc:
            stop_process(proc)
        import shutil
        shutil.rmtree(tmp_dir, ignore_errors=True)


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    try:
        mode = parse_args(argv)
    except RuntimeError as error:
        print(f"ERROR: {error}")
        return 2
    try:
        if mode == "preflight":
            preflight()
            return 0
        return run_reset()
    except Exception as error:
        print(f"STOP: {type(error).__name__}: {error}")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
