"""Real Supabase end-to-end tests for PlanFlow phase 2.

Safety gates (all required before any browser write):
  1. VITE_SUPABASE_URL's project ref must exactly match PLANFLOW_TEST_PROJECT_REF.
  2. PLANFLOW_TEST_ALLOW_WRITE must be "1"; otherwise the script refuses to run.
  3. A/B emails are authorized automatically; C/D require explicit allow flags
     and must not reuse another test account's email.
  4. An interactive confirmation prints the project ref, enabled accounts and
     selected tests, then requires typing OVERWRITE. Non-interactive runs are refused.
  5. The selected account must not have an active pomodoro; otherwise login
     could settle it automatically and produce an unexpected write.

The tests may replace the entire user_projects document for the signed-in test
accounts. There is no automatic backup, restore or cleanup. Only the accounts
required by the selected tests are touched. Account D is the only account for
destructive/first-INSERT tests. Never use service_role.

Usage (no account means nothing runs):
    python tests/e2e/real_supabase.py --account B [test ...]
    python tests/e2e/real_supabase.py --account D realtime-first-insert empty
    python tests/e2e/real_supabase.py --account A isolation
    python tests/e2e/real_supabase.py --list
"""

import json
import re
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))

from phase1_fixes import (  # noqa: E402
    ROOT,
    expand_first_stage,
    free_port,
    new_page,
    open_project,
    start_vite,
    stop_process,
    valid_project,
    wait_app,
)

ENV_PATH = ROOT / ".env"
PROJECT_REF_VAR = "PLANFLOW_TEST_PROJECT_REF"
ALLOW_WRITE_VAR = "PLANFLOW_TEST_ALLOW_WRITE"
SUPABASE_URL_RE = re.compile(r"^https://([a-z0-9]{15,30})\.supabase\.co/?$")
_write_guard_passed = False
_authorized_emails = set()
_selected_account = "A"
ACTIVE_POMODORO_META_ID = "__planflow_meta__"
ALL_TESTS = [
    "isolation", "realtime", "realtime-disconnect", "realtime-subscribe-failure",
    "realtime-first-insert", "realtime-bc-isolation", "realtime-bc-switch",
    "realtime-pending-conflict", "realtime-concurrent-conflict", "conflict",
    "offline", "reopen", "empty", "reviews", "checkin", "timer",
]
DEFAULT_TESTS = [
    "isolation", "realtime", "realtime-disconnect", "realtime-subscribe-failure",
    "conflict", "offline", "reviews", "checkin", "timer",
]
DUAL_ACCOUNT_TESTS = {"isolation"}
D_ONLY_TESTS = {"realtime-first-insert", "empty"}
PAIR_ACCOUNT_TESTS = {"realtime-bc-isolation", "realtime-bc-switch"}
PENDING_CONFLICT_TESTS = {"realtime-pending-conflict"}
CONCURRENT_CONFLICT_TESTS = {"realtime-concurrent-conflict"}
B_ONLY_TESTS = PENDING_CONFLICT_TESTS | CONCURRENT_CONFLICT_TESTS


def load_env():
    values = {}
    if ENV_PATH.exists():
        for raw in ENV_PATH.read_text(encoding="utf-8").splitlines():
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            values[key.strip()] = value.strip().strip('"').strip("'")
    return values


ENV = load_env()
URL = ENV.get("VITE_SUPABASE_URL", "")
KEY = ENV.get("VITE_SUPABASE_PUBLISHABLE_KEY") or ENV.get("VITE_SUPABASE_ANON_KEY", "")
EMAIL_A = ENV.get("PLANFLOW_TEST_EMAIL", "")
PASSWORD_A = ENV.get("PLANFLOW_TEST_PASSWORD", "")
EMAIL_B = ENV.get("PLANFLOW_TEST_EMAIL_2", "")
PASSWORD_B = ENV.get("PLANFLOW_TEST_PASSWORD_2", "")
EMAIL_C = ENV.get("PLANFLOW_TEST_EMAIL_3", "")
PASSWORD_C = ENV.get("PLANFLOW_TEST_PASSWORD_3", "")
EMAIL_D = ENV.get("PLANFLOW_TEST_EMAIL_4", "")
PASSWORD_D = ENV.get("PLANFLOW_TEST_PASSWORD_4", "")
PRIMARY_EMAIL = EMAIL_A
PRIMARY_PASSWORD = PASSWORD_A


def mask_ref(ref):
    return f"{ref[:4]}…{ref[-4:]}" if len(ref) > 8 else "****"


def validate_test_config(values=None):
    """Validate all safety gates without connecting to Supabase.

    Returns a normalized config dict. Raises RuntimeError with a message that
    never includes the URL, API key or passwords.
    """
    values = ENV if values is None else values
    missing = [name for name, value in {
        "VITE_SUPABASE_URL": values.get("VITE_SUPABASE_URL", ""),
        "VITE_SUPABASE_PUBLISHABLE_KEY": (
            values.get("VITE_SUPABASE_PUBLISHABLE_KEY", "")
            or values.get("VITE_SUPABASE_ANON_KEY", "")
        ),
        "PLANFLOW_TEST_EMAIL": values.get("PLANFLOW_TEST_EMAIL", ""),
        "PLANFLOW_TEST_PASSWORD": values.get("PLANFLOW_TEST_PASSWORD", ""),
        "PLANFLOW_TEST_EMAIL_2": values.get("PLANFLOW_TEST_EMAIL_2", ""),
        "PLANFLOW_TEST_PASSWORD_2": values.get("PLANFLOW_TEST_PASSWORD_2", ""),
        PROJECT_REF_VAR: values.get(PROJECT_REF_VAR, ""),
    }.items() if not value]
    if missing:
        raise RuntimeError(f"missing .env values: {', '.join(missing)}")

    url = values.get("VITE_SUPABASE_URL", "").strip()
    match = SUPABASE_URL_RE.match(url)
    if not match:
        raise RuntimeError("VITE_SUPABASE_URL is not a valid Supabase project URL")
    actual_ref = match.group(1).lower()
    expected_ref = values.get(PROJECT_REF_VAR, "").strip().lower()
    if actual_ref != expected_ref:
        raise RuntimeError(
            f"Supabase project ref mismatch: expected {mask_ref(expected_ref)}, "
            f"got {mask_ref(actual_ref)}; refusing to run"
        )

    allow_write = values.get(ALLOW_WRITE_VAR, "").strip()
    if allow_write != "1":
        raise RuntimeError(
            f"{ALLOW_WRITE_VAR}=1 is required; real Supabase writes are disabled by default"
        )

    email_a = values.get("PLANFLOW_TEST_EMAIL", "").strip()
    email_b = values.get("PLANFLOW_TEST_EMAIL_2", "").strip()
    email_c = values.get("PLANFLOW_TEST_EMAIL_3", "").strip()
    password_c = values.get("PLANFLOW_TEST_PASSWORD_3", "").strip()
    allow_c = values.get("PLANFLOW_TEST_ALLOW_C", "").strip() == "1"
    email_d = values.get("PLANFLOW_TEST_EMAIL_4", "").strip()
    password_d = values.get("PLANFLOW_TEST_PASSWORD_4", "").strip()
    allow_d = values.get("PLANFLOW_TEST_ALLOW_D", "").strip() == "1"
    if email_a.lower() == email_b.lower():
        raise RuntimeError("the two test account emails must be different")
    if email_c and email_c.lower() in {email_a.lower(), email_b.lower()}:
        raise RuntimeError("account C must not reuse the A/B email")
    if email_d and email_d.lower() in {email_a.lower(), email_b.lower(), email_c.lower()}:
        raise RuntimeError("account D must not reuse an A/B/C email")
    if bool(email_c) != bool(password_c):
        raise RuntimeError("account C requires both PLANFLOW_TEST_EMAIL_3 and PLANFLOW_TEST_PASSWORD_3")
    if bool(email_d) != bool(password_d):
        raise RuntimeError("account D requires both PLANFLOW_TEST_EMAIL_4 and PLANFLOW_TEST_PASSWORD_4")
    if allow_c and not (email_c and password_c):
        raise RuntimeError("PLANFLOW_TEST_ALLOW_C=1 requires account C credentials")
    if allow_d and not (email_d and password_d):
        raise RuntimeError("PLANFLOW_TEST_ALLOW_D=1 requires account D credentials")

    authorized_emails = {email_a.lower(), email_b.lower()}
    if email_c and allow_c:
        authorized_emails.add(email_c.lower())
    if email_d and allow_d:
        authorized_emails.add(email_d.lower())

    return {
        "url": url,
        "key": values.get("VITE_SUPABASE_PUBLISHABLE_KEY", "")
        or values.get("VITE_SUPABASE_ANON_KEY", ""),
        "ref": actual_ref,
        "email_a": email_a,
        "password_a": values.get("PLANFLOW_TEST_PASSWORD", ""),
        "email_b": email_b,
        "password_b": values.get("PLANFLOW_TEST_PASSWORD_2", ""),
        "email_c": email_c,
        "password_c": password_c,
        "allow_c": allow_c,
        "c_enabled": bool(email_c and password_c and allow_c),
        "email_d": email_d,
        "password_d": password_d,
        "allow_d": allow_d,
        "d_enabled": bool(email_d and password_d and allow_d),
        "authorized_emails": authorized_emails,
    }


def require_env():
    """Validate the .env gates and return the normalized config."""
    return validate_test_config(ENV)


def default_tests(account):
    if account == "BC":
        return sorted(PAIR_ACCOUNT_TESTS)
    if account in ("C", "D"):
        return []
    tests = [name for name in DEFAULT_TESTS if name not in D_ONLY_TESTS]
    if account == "B":
        tests = [name for name in tests if name not in DUAL_ACCOUNT_TESTS]
    return tests


def parse_args(argv):
    """Parse --account and test names; never runs anything by default."""
    account = None
    selected = []
    list_only = False
    index = 0
    while index < len(argv):
        arg = argv[index]
        if arg in ("--account", "-a"):
            index += 1
            if index >= len(argv):
                raise RuntimeError("--account requires A, B, C, D or BC")
            account = argv[index].upper()
        elif arg == "--list":
            list_only = True
        elif arg.startswith("-"):
            raise RuntimeError(f"unknown option: {arg}")
        else:
            selected.append(arg)
        index += 1

    if list_only:
        print("Available real Supabase tests:")
        for name in ALL_TESTS:
            notes = []
            if name in DUAL_ACCOUNT_TESTS:
                notes.append("requires A+B, select --account A")
            if name in D_ONLY_TESTS:
                notes.append("D only; destructive/first-insert")
            if name in PAIR_ACCOUNT_TESTS:
                notes.append("requires B+C, select --account BC")
            if name in PENDING_CONFLICT_TESTS:
                notes.append("B only; pending local edit + Realtime conflict")
            if name in CONCURRENT_CONFLICT_TESTS:
                notes.append("B only; two online stale-base writers")
            print(f"  {name}" + (f"  [{'; '.join(notes)}]" if notes else ""))
        print("Usage: python tests/e2e/real_supabase.py --account A|B|C|D|BC [test ...]")
        return None, []

    if account is None:
        raise RuntimeError(
            "--account A|B|C|D|BC is required; real tests are not run by default"
        )
    if account not in ("A", "B", "C", "D", "BC"):
        raise RuntimeError("--account must be A, B, C, D or BC")

    unknown = [name for name in selected if name not in ALL_TESTS]
    if unknown:
        raise RuntimeError(f"unknown test names: {', '.join(unknown)}")
    if account != "A" and any(name in DUAL_ACCOUNT_TESTS for name in selected):
        raise RuntimeError("isolation requires both accounts and --account A")
    if account != "D" and any(name in D_ONLY_TESTS for name in selected):
        raise RuntimeError(
            f"{', '.join(sorted(D_ONLY_TESTS))} require --account D"
        )
    if account == "D" and any(name in (DUAL_ACCOUNT_TESTS | PAIR_ACCOUNT_TESTS | B_ONLY_TESTS)
                              for name in selected):
        raise RuntimeError(
            "D can only run D-only or single-account tests; A/B/C pair tests are forbidden"
        )
    if account == "BC" and any(name not in PAIR_ACCOUNT_TESTS for name in selected):
        raise RuntimeError("--account BC accepts only B/C pair tests")
    if account != "BC" and any(name in PAIR_ACCOUNT_TESTS for name in selected):
        raise RuntimeError("B/C pair tests require --account BC")
    if "realtime-pending-conflict" in selected and account != "B":
        raise RuntimeError("realtime-pending-conflict requires --account B")
    if "realtime-concurrent-conflict" in selected and account != "B":
        raise RuntimeError("realtime-concurrent-conflict requires --account B")
    if not selected:
        selected = default_tests(account)
    if not selected:
        raise RuntimeError(f"--account {account} requires explicit test names")
    return account, selected


def configure_account(account, config):
    """Set the primary credentials used by single-account tests."""
    global PRIMARY_EMAIL, PRIMARY_PASSWORD, _selected_account
    _selected_account = account
    if account == "A":
        PRIMARY_EMAIL = config["email_a"]
        PRIMARY_PASSWORD = config["password_a"]
    elif account == "B":
        PRIMARY_EMAIL = config["email_b"]
        PRIMARY_PASSWORD = config["password_b"]
    elif account == "C":
        if not config.get("c_enabled"):
            raise RuntimeError(
                "account C is disabled; set PLANFLOW_TEST_EMAIL_3, "
                "PLANFLOW_TEST_PASSWORD_3 and PLANFLOW_TEST_ALLOW_C=1"
            )
        PRIMARY_EMAIL = config["email_c"]
        PRIMARY_PASSWORD = config["password_c"]
    elif account == "D":
        if not config.get("d_enabled"):
            raise RuntimeError(
                "account D is disabled; set PLANFLOW_TEST_EMAIL_4, "
                "PLANFLOW_TEST_PASSWORD_4 and PLANFLOW_TEST_ALLOW_D=1"
            )
        PRIMARY_EMAIL = config["email_d"]
        PRIMARY_PASSWORD = config["password_d"]
    else:
        if not config.get("c_enabled"):
            raise RuntimeError(
                "B/C tests require enabled account C "
                "(PLANFLOW_TEST_EMAIL_3 / PLANFLOW_TEST_PASSWORD_3 / PLANFLOW_TEST_ALLOW_C=1)"
            )
        PRIMARY_EMAIL = config["email_b"]
        PRIMARY_PASSWORD = config["password_b"]


def work_project_title(projects):
    for project in projects:
        if project.get("id") != ACTIVE_POMODORO_META_ID:
            title = project.get("title")
            if not title:
                raise AssertionError("work project has no title")
            return title
    raise AssertionError("account has no work project")


def has_active_pomodoro(projects):
    for project in projects:
        if project.get("id") == ACTIVE_POMODORO_META_ID:
            return bool((project.get("planflowMeta") or {}).get("activePomodoro"))
    return False


def active_pomodoro_mode(projects):
    for project in projects:
        if project.get("id") == ACTIVE_POMODORO_META_ID:
            active = (project.get("planflowMeta") or {}).get("activePomodoro")
            return active.get("mode") if active else None
    return None


def active_timer_of(projects):
    for project in projects:
        if project.get("id") == ACTIVE_POMODORO_META_ID:
            return (project.get("planflowMeta") or {}).get("activeTimer")
    return None


def has_active_timer(projects):
    return bool(active_timer_of(projects))


def auth_token(email, password, config):
    headers = {
        "apikey": config["key"],
        "Accept": "application/json",
        "Content-Type": "application/json",
    }
    token_request = urllib.request.Request(
        config["url"].rstrip("/") + "/auth/v1/token?grant_type=password",
        data=json.dumps({"email": email, "password": password}).encode(),
        headers=headers,
        method="POST",
    )
    try:
        with urllib.request.urlopen(token_request, timeout=25) as response:
            token_body = json.loads(response.read().decode() or "null")
    except Exception as error:
        raise RuntimeError(f"preflight Auth login failed: {type(error).__name__}") from error
    token = token_body.get("access_token") if isinstance(token_body, dict) else None
    if not token:
        raise RuntimeError("preflight Auth login failed: no access token")
    return token


def auth_user_id(token, config):
    request = urllib.request.Request(
        config["url"].rstrip("/") + "/auth/v1/user",
        headers={"apikey": config["key"], "Authorization": f"Bearer {token}"},
    )
    try:
        with urllib.request.urlopen(request, timeout=25) as response:
            body = json.loads(response.read().decode() or "null")
    except Exception as error:
        raise RuntimeError(f"preflight user lookup failed: {type(error).__name__}") from error
    user_id = body.get("id") if isinstance(body, dict) else None
    if not user_id:
        raise RuntimeError("preflight user lookup failed: no user id")
    return user_id


def fetch_cloud_row(token, config):
    headers = {
        "apikey": config["key"],
        "Accept": "application/json",
        "Authorization": f"Bearer {token}",
    }
    row_request = urllib.request.Request(
        config["url"].rstrip("/") + "/rest/v1/user_projects?select=projects,version,updated_at",
        headers=headers,
    )
    try:
        with urllib.request.urlopen(row_request, timeout=25) as response:
            rows = json.loads(response.read().decode() or "null")
    except Exception as error:
        raise RuntimeError(f"preflight cloud read failed: {type(error).__name__}") from error
    if isinstance(rows, dict) and "projects" in rows:
        rows = [rows]
    if not isinstance(rows, list):
        raise RuntimeError("preflight cloud read failed: invalid response")
    if len(rows) == 0:
        return None
    if len(rows) != 1:
        raise RuntimeError("preflight cloud read failed: expected at most one row")
    row = rows[0]
    if not isinstance(row.get("projects"), list):
        raise RuntimeError("preflight cloud read failed: projects is not an array")
    return row


def fetch_cloud_projects(email, password, config):
    """Read-only preflight: Auth login + SELECT the selected account's row."""
    row = fetch_cloud_row(auth_token(email, password, config), config)
    return [] if row is None else row["projects"]


def check_no_active_work_state(email, password, config, label):
    """Refuse to run when login could settle/run an existing timer unknowingly."""
    projects = fetch_cloud_projects(email, password, config)
    if has_active_pomodoro(projects) or has_active_timer(projects):
        raise RuntimeError(
            f"{label} has an active work timer "
            f"(pomodoro={has_active_pomodoro(projects)}, timer={has_active_timer(projects)}); "
            "refusing to run to avoid an unexpected write. Select the other account or settle it first."
        )


def ensure_write_guard(email=None):
    """Every write-capable helper must call this before touching the browser."""
    if not _write_guard_passed:
        raise RuntimeError("refusing real Supabase write: interactive write guard has not been passed")
    if email is not None and email.lower() not in _authorized_emails:
        raise RuntimeError(
            "login refused: email is not authorized for this test run"
        )


def require_write_gate(config, selected, account):
    """Print the destructive-test warning and require an explicit confirmation."""
    global _write_guard_passed, _authorized_emails
    if _write_guard_passed:
        return
    print("=" * 72)
    print("REAL SUPABASE WRITE TESTS")
    print(f"Project ref (validated): {mask_ref(config['ref'])}")
    print(f"Primary test account: {account}")
    print(f"Account A: {config['email_a']}")
    print(f"Account B: {config['email_b']}")
    if config.get("c_enabled"):
        print(f"Account C: {config['email_c']}")
    if config.get("d_enabled"):
        print(f"Account D: {config['email_d']}")
    print("Selected tests: " + ", ".join(selected))
    print("WARNING: these tests import data and OVERWRITE the entire user_projects")
    print("document for the signed-in accounts. They may leave the accounts empty or")
    print("modified. No automatic backup, restore or cleanup is performed.")
    print("Only the accounts required by the selected tests will be used.")
    print("=" * 72)
    if not sys.stdin.isatty():
        raise RuntimeError(
            "write confirmation requires an interactive terminal; refusing to run"
        )
    answer = input("Type OVERWRITE to continue: ").strip()
    if answer != "OVERWRITE":
        raise RuntimeError("write tests cancelled by user")
    if account == "B":
        allowed = {config["email_b"].lower()}
    elif account == "C":
        allowed = {config["email_c"].lower()}
    elif account == "D":
        allowed = {config["email_d"].lower()}
    elif account == "BC":
        allowed = {config["email_b"].lower(), config["email_c"].lower()}
    else:
        allowed = {config["email_a"].lower()}
    if account == "A" and "isolation" in selected:
        allowed.add(config["email_b"].lower())
    _authorized_emails = allowed
    _write_guard_passed = True


def login(page, email, password):
    ensure_write_guard(email)
    page.get_by_role("button", name="登录", exact=True).first.click()
    page.wait_for_selector("text=登录 PlanFlow", timeout=10000)
    page.locator("input[type=email]").fill(email)
    page.locator("input[type=password]").fill(password)
    page.locator(".modal").get_by_role("button", name="登录", exact=True).click()
    page.wait_for_selector("text=登录 PlanFlow", state="detached", timeout=20000)
    page.wait_for_selector(".sync-status", timeout=10000)


def wait_ready(page, timeout=20000):
    page.wait_for_function(
        """() => {
          const text = document.querySelector('.sync-status')?.textContent || '';
          return text.includes('已同步') || text.includes('已连接') || text.includes('待同步');
        }""",
        timeout=timeout,
    )


def wait_synced(page, timeout=20000):
    try:
        page.wait_for_selector(".sync-status:has-text('已同步')", timeout=timeout)
    except Exception:
        print("DEBUG status:", page.locator(".sync-status").inner_text().encode("unicode_escape").decode("ascii"))
        raise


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


def realtime_type(message):
    try:
        data = json.loads(str(message))
    except Exception:
        return None
    if not (isinstance(data, list) and len(data) >= 5):
        return None
    if data[3] == "phx_join":
        return "JOIN"
    if data[3] == "postgres_changes":
        payload = data[4] or {}
        change = payload.get("data") or {}
        return change.get("type")
    return None


def watch_realtime(page, label="page", phase=None):
    watch = {"join": 0, "types": [], "events": [], "topics": set(), "leaves": set(), "topic_events": []}

    def current_phase():
        return phase.get("value") if isinstance(phase, dict) else None

    def on_websocket(websocket):
        if "/realtime/v1/websocket" not in websocket.url:
            return
        def on_frame(message):
            event_type = realtime_type(message)
            try:
                data = json.loads(str(message))
                topic = data[2] if isinstance(data, list) and len(data) >= 5 else None
                frame_event = data[3] if isinstance(data, list) and len(data) >= 5 else None
            except Exception:
                topic = None
                frame_event = None
            if frame_event == "phx_join" and topic:
                watch["topics"].add(topic)
                watch["topic_events"].append(("join", topic))
            if frame_event == "phx_leave" and topic:
                watch["leaves"].add(topic)
                watch["topic_events"].append(("leave", topic))
            if event_type == "JOIN":
                watch["join"] += 1
            elif event_type:
                watch["types"].append(event_type)
                watch["events"].append({
                    "page": label,
                    "phase": current_phase(),
                    "type": event_type,
                    "topic": topic,
                    "at": time.monotonic(),
                })
        websocket.on("framesent", on_frame)
        websocket.on("framereceived", on_frame)

    page.on("websocket", on_websocket)
    return watch


def active_topics(watch):
    """Replay ordered join/leave frames to get the currently active topics."""
    active = set()
    for action, topic in watch["topic_events"]:
        if action == "join":
            active.add(topic)
        else:
            active.discard(topic)
    return active


def topic_for_user(watch, user_id):
    return next((topic for topic in active_topics(watch) if user_id in topic), None)


def event_belongs_to_user(event, user_id):
    return bool(user_id) and user_id in (event.get("topic") or "")


def cross_account_events(watch, user_id):
    return [event for event in watch["events"] if not event_belongs_to_user(event, user_id)]


def realtime_snapshot(watch):
    snapshot = dict(watch)
    snapshot["topics"] = sorted(watch["topics"])
    snapshot["leaves"] = sorted(watch["leaves"])
    return snapshot


def dump_bc_debug(label, rpc_events, watches):
    """Print complete RPC/Realtime records when a B/C test fails."""
    print(f"{label}_RPC_EVENTS", json.dumps(rpc_events, ensure_ascii=False, default=str))
    for name, watch in watches.items():
        print(f"{label}_REALTIME_{name}", json.dumps(realtime_snapshot(watch), ensure_ascii=False, default=str))


def count_gets(page):
    counter = [0]

    def on_request(request):
        if request.method == "GET" and "/rest/v1/user_projects" in request.url:
            counter[0] += 1

    page.on("request", on_request)
    return counter


def wait_get_stable(page, counter, timeout=8):
    deadline = time.time() + timeout
    last = None
    stable = 0
    while time.time() < deadline:
        page.wait_for_timeout(200)
        if counter[0] == last:
            stable += 1
            if stable >= 2:
                return
        else:
            last = counter[0]
            stable = 0
    raise AssertionError("cloud GET count did not stabilize")


def unique_title(prefix):
    return f"{prefix}-{int(time.time() * 1000)}"


def import_projects(page, projects, tmp_dir):
    ensure_write_guard()
    page.get_by_role("button", name="设置与数据").first.click()
    page.wait_for_selector(".settings-panel", timeout=10000)
    source = Path(tmp_dir) / f"planflow-real-{int(time.time() * 1000)}.json"
    source.write_text(json.dumps(projects, ensure_ascii=False), encoding="utf-8")
    page.locator('input[type="file"]').set_input_files(str(source))
    page.wait_for_selector("text=确认导入数据", timeout=10000)
    page.get_by_role("button", name="确认导入").click()
    page.wait_for_selector("text=确认导入数据", state="detached", timeout=10000)
    page.wait_for_selector(".toast:has-text('正在同步云端')", timeout=5000)


def project_titles(page):
    page.locator('.sidebar .nav-item[data-nav="项目"]').first.click()
    page.wait_for_selector(".project-list-toolbar", timeout=10000)
    return page.locator(".project-list-grid .project-card-title").all_inner_texts()


def ui_logout(page):
    page.locator(".nav-item", has_text="退出登录").first.click()
    page.wait_for_selector('.nav-item:has-text("登录")', timeout=15000)


def edit_title(page, title):
    ensure_write_guard()
    open_project(page)
    page.get_by_role("button", name="编辑项目").click()
    page.wait_for_selector("text=编辑项目", timeout=5000)
    page.locator("input[name=title]").fill(title)
    page.get_by_role("button", name="保存修改").click()


def open_project_list(page):
    page.locator('.sidebar .nav-item[data-nav="项目"]').first.click()
    page.wait_for_selector(".project-list-toolbar", timeout=10000)


def project_card(page, title):
    return page.locator(".project-list-grid .project-card", has_text=title).first


def create_project(page, title):
    ensure_write_guard()
    page.locator(".topbar-create").click()
    page.wait_for_selector("text=创建新项目", timeout=5000)
    page.locator('input[name="title"]').fill(title)
    page.get_by_role("button", name="创建项目", exact=True).click()
    wait_until(lambda: page.locator(".project-title-row h1", has_text=title).count() > 0,
               5000, f"created project {title}")


def modify_project_title(page, current_title, next_title):
    ensure_write_guard()
    open_project_list(page)
    card = project_card(page, current_title)
    card.locator(".project-card-actions .menu-wrap > button").click()
    page.locator(".project-menu").get_by_role("button", name="编辑项目", exact=True).click()
    page.wait_for_selector("text=编辑项目", timeout=5000)
    page.locator('input[name="title"]').fill(next_title)
    page.get_by_role("button", name="保存修改", exact=True).click()
    wait_until(lambda: page.locator(".project-card-title", has_text=next_title).count() > 0,
               5000, f"modified project {next_title}")


def delete_project(page, title):
    ensure_write_guard()
    open_project_list(page)
    card = project_card(page, title)
    card.locator(".project-card-actions .menu-wrap > button").click()
    page.locator(".project-menu").get_by_role("button", name="删除项目", exact=True).click()
    page.locator(".modal").get_by_role("button", name="删除项目", exact=True).click()
    wait_until(lambda: page.locator(".project-card-title", has_text=title).count() == 0,
               5000, f"deleted project {title}")


def install_rpc_recorder(page, label, phase, events):
    request_phases = []

    def request_body(request):
        try:
            payload = json.loads(request.post_data or "null")
            return payload if isinstance(payload, dict) else {}
        except Exception:
            return {}

    def base_version(request):
        return request_body(request).get("p_base_version")

    def payload_summary(request):
        """Compact request evidence for phase 26 merge assertions."""
        payload = request_body(request)
        projects = payload.get("p_projects")
        if not isinstance(projects, list):
            return {"project_ids": [], "has_meta": False, "tombstone_keys": []}
        meta = next((item for item in projects
                     if isinstance(item, dict) and item.get("id") == ACTIVE_POMODORO_META_ID), None)
        meta_data = (meta or {}).get("planflowMeta") or {}
        tombstones = meta_data.get("tombstones") if isinstance(meta_data, dict) else []
        tombstone_keys = sorted(
            f"{item.get('kind')}:{item.get('id')}"
            for item in (tombstones or [])
            if isinstance(item, dict) and item.get("kind") and item.get("id")
        )
        return {
            "project_ids": sorted(
                item.get("id") for item in projects
                if isinstance(item, dict) and item.get("id") and item.get("id") != ACTIVE_POMODORO_META_ID
            ),
            "has_meta": meta is not None,
            "tombstone_keys": tombstone_keys,
        }

    def on_request(request):
        if "/rest/v1/rpc/save_user_projects" in request.url:
            request_phases.append({"phase": phase["value"], "at": time.monotonic()})

    def on_response(response):
        if "/rest/v1/rpc/save_user_projects" not in response.url:
            return
        try:
            body = response.json()
        except Exception:
            body = None
        request_info = request_phases.pop(0) if request_phases else {}
        events.append({
            "phase": phase["value"],
            "request_phase": request_info.get("phase"),
            "request_at": request_info.get("at"),
            "response_at": time.monotonic(),
            "page": label,
            "network": "ok",
            "base": base_version(response.request),
            "saved": body.get("saved") if isinstance(body, dict) else None,
            "version": body.get("version") if isinstance(body, dict) else None,
            "payload": payload_summary(response.request),
        })

    def on_failed(request):
        if "/rest/v1/rpc/save_user_projects" in request.url:
            request_info = request_phases.pop(0) if request_phases else {}
            events.append({
                "phase": phase["value"],
                "request_phase": request_info.get("phase"),
                "request_at": request_info.get("at"),
                "response_at": time.monotonic(),
                "page": label,
                "network": request.failure or "failed",
                "base": base_version(request),
                "payload": payload_summary(request),
            })

    page.on("request", on_request)
    page.on("response", on_response)
    page.on("requestfailed", on_failed)


def test_two_accounts_are_isolated(browser, app_url, tmp_dir):
    marker_a = unique_title("账号A数据")
    marker_b = unique_title("账号B数据")
    errors_a, errors_b = [], []
    ctx_a, page_a = new_page(browser, errors_a, [])
    ctx_b, page_b = new_page(browser, errors_b, [])
    try:
        page_a.goto(app_url, wait_until="domcontentloaded")
        wait_app(page_a)
        login(page_a, PRIMARY_EMAIL, PRIMARY_PASSWORD)
        wait_ready(page_a)
        import_projects(page_a, [valid_project("real-a", marker_a, "账号A任务")], tmp_dir)
        wait_synced(page_a)

        page_b.goto(app_url, wait_until="domcontentloaded")
        wait_app(page_b)
        login(page_b, EMAIL_B, PASSWORD_B)
        wait_ready(page_b)
        titles_b = project_titles(page_b)
        assert marker_a not in titles_b, "RLS leak: account B saw account A data"
        import_projects(page_b, [valid_project("real-b", marker_b, "账号B任务")], tmp_dir)
        wait_synced(page_b)

        page_a.reload(wait_until="domcontentloaded")
        wait_app(page_a)
        wait_synced(page_a)
        titles_a = project_titles(page_a)
        assert marker_a in titles_a, titles_a
        assert marker_b not in titles_a, f"RLS leak: account A saw account B data: {titles_a}"
        assert not errors_a and not errors_b, (errors_a, errors_b)
        print("PASS real RLS isolation between the two test accounts")
    finally:
        ctx_a.close()
        ctx_b.close()


def test_realtime_cross_context_update(browser, app_url, tmp_dir):
    config = {"url": URL, "key": KEY}
    token = auth_token(PRIMARY_EMAIL, PRIMARY_PASSWORD, config)
    baseline_row = fetch_cloud_row(token, config)
    version_0 = baseline_row["version"]
    marker = unique_title("实时同步项目")
    errors_1, errors_2 = [], []
    ctx_1, page_1 = new_page(browser, errors_1, [])
    ctx_2, page_2 = new_page(browser, errors_2, [])
    phase = {"value": "realtime"}
    rpc_events = []
    get_count = None

    install_rpc_recorder(page_1, "page1", phase, rpc_events)
    install_rpc_recorder(page_2, "page2", phase, rpc_events)
    realtime = watch_realtime(page_2)
    get_count = count_gets(page_2)
    try:
        page_1.goto(app_url, wait_until="domcontentloaded")
        wait_app(page_1)
        login(page_1, PRIMARY_EMAIL, PRIMARY_PASSWORD)
        wait_ready(page_1)
        phase["value"] = "import"
        import_projects(page_1, [valid_project("realtime-1", marker, "实时任务")], tmp_dir)
        wait_synced(page_1)
        wait_until(lambda: len([e for e in rpc_events if e.get("phase") == "import" and e.get("saved") is True]) == 1,
                   15, "realtime import RPC", page_1)
        version_1 = fetch_cloud_row(token, config)["version"]
        assert version_1 == version_0 + 1, (version_0, version_1)

        page_2.goto(app_url, wait_until="domcontentloaded")
        wait_app(page_2)
        login(page_2, PRIMARY_EMAIL, PRIMARY_PASSWORD)
        wait_synced(page_2, timeout=25000)
        wait_until(lambda: realtime["join"] >= 1, 20, "realtime subscription join", page_2)
        open_project(page_2)
        wait_get_stable(page_2, get_count)
        baseline_gets = get_count[0]
        baseline_events = len(realtime["types"])

        phase["value"] = "update"
        updated = unique_title("实时更新后")
        edit_title(page_1, updated)
        wait_synced(page_1)
        wait_until(lambda: len([e for e in rpc_events if e.get("phase") == "update" and e.get("saved") is True]) == 1,
                   15, "realtime edit RPC", page_1)
        wait_until(lambda: len(realtime["types"]) > baseline_events, 20, "realtime UPDATE event", page_2)
        page_2.wait_for_selector(f".project-title-row h1:has-text('{updated}')", timeout=25000)
        version_2 = fetch_cloud_row(token, config)["version"]
        assert version_2 == version_1 + 1, (version_1, version_2)
        assert "UPDATE" in realtime["types"][baseline_events:], realtime["types"]
        assert get_count[0] == baseline_gets, "UPDATE handler must not trigger an extra GET"
        page2_saved = [event for event in rpc_events
                       if event.get("page") == "page2" and event.get("network") == "ok"
                       and event.get("saved") is not None]
        assert page2_saved == [], f"receiver must not write: {page2_saved}"
        assert not errors_1 and not errors_2, (errors_1, errors_2)
        print("PASS realtime UPDATE: WS event, version +1, receiver 0 GET/RPC")
    finally:
        ctx_1.close()
        ctx_2.close()


def test_realtime_disconnect_recovery(browser, app_url, tmp_dir):
    config = {"url": URL, "key": KEY}
    token = auth_token(PRIMARY_EMAIL, PRIMARY_PASSWORD, config)
    version_0 = fetch_cloud_row(token, config)["version"]
    marker = unique_title("断线重连项目")
    errors_1, errors_2 = [], []
    ctx_1, page_1 = new_page(browser, errors_1, [])
    ctx_2, page_2 = new_page(browser, errors_2, [])
    phase = {"value": "setup"}
    rpc_events = []
    install_rpc_recorder(page_1, "page1", phase, rpc_events)
    install_rpc_recorder(page_2, "page2", phase, rpc_events)
    realtime = watch_realtime(page_2)
    get_count = count_gets(page_2)
    try:
        page_1.goto(app_url, wait_until="domcontentloaded")
        wait_app(page_1)
        login(page_1, PRIMARY_EMAIL, PRIMARY_PASSWORD)
        wait_synced(page_1)
        phase["value"] = "import"
        import_projects(page_1, [valid_project("reconnect-1", marker, "重连任务")], tmp_dir)
        wait_synced(page_1)
        version_1 = fetch_cloud_row(token, config)["version"]
        assert version_1 == version_0 + 1, (version_0, version_1)

        page_2.goto(app_url, wait_until="domcontentloaded")
        wait_app(page_2)
        login(page_2, PRIMARY_EMAIL, PRIMARY_PASSWORD)
        wait_synced(page_2, timeout=25000)
        wait_until(lambda: realtime["join"] >= 1, 20, "receiver subscription", page_2)
        open_project(page_2)
        wait_get_stable(page_2, get_count)
        baseline_gets = get_count[0]
        baseline_events = len(realtime["types"])

        ctx_2.set_offline(True)
        page_2.evaluate("window.dispatchEvent(new Event('offline'))")
        page_2.wait_for_selector(".sync-status:has-text('离线')", timeout=10000)
        phase["value"] = "disconnect-edit"
        updated = unique_title("断线后更新")
        edit_title(page_1, updated)
        wait_synced(page_1)
        version_2 = fetch_cloud_row(token, config)["version"]
        assert version_2 == version_1 + 1, (version_1, version_2)
        assert len(realtime["types"]) == baseline_events, "offline receiver must not receive UPDATE"
        page2_saved = [e for e in rpc_events
                       if e.get("page") == "page2" and e.get("saved") is not None]
        assert page2_saved == [], page2_saved

        phase["value"] = "reconnect"
        ctx_2.set_offline(False)
        page_2.evaluate("window.dispatchEvent(new Event('online'))")
        page_2.wait_for_selector(f".project-title-row h1:has-text('{updated}')", timeout=30000)
        via_ws = len(realtime["types"]) > baseline_events
        via_get = get_count[0] > baseline_gets
        assert via_ws or via_get, "reconnect must update via Realtime or GET"
        assert get_count[0] >= baseline_gets
        assert fetch_cloud_row(token, config)["version"] == version_2
        assert [e for e in rpc_events if e.get("page") == "page2" and e.get("saved") is True] == []
        assert not errors_1 and not errors_2, (errors_1, errors_2)
        print("PASS realtime disconnect recovery path",
              "ws" if via_ws else "get", "version", version_2)
    finally:
        ctx_1.close()
        ctx_2.close()


def test_realtime_subscribe_failure_recovery(browser, app_url, tmp_dir):
    config = {"url": URL, "key": KEY}
    token = auth_token(PRIMARY_EMAIL, PRIMARY_PASSWORD, config)
    version_0 = fetch_cloud_row(token, config)["version"]
    marker = unique_title("订阅失败项目")
    errors_1, errors_2 = [], []
    ctx_1, page_1 = new_page(browser, errors_1, [])
    ctx_2, page_2 = new_page(browser, errors_2, [])
    phase = {"value": "setup"}
    rpc_events = []
    install_rpc_recorder(page_1, "page1", phase, rpc_events)
    install_rpc_recorder(page_2, "page2", phase, rpc_events)
    realtime = watch_realtime(page_2)
    get_count = count_gets(page_2)

    def hold_socket(websocket):
        pass

    ctx_2.route_web_socket("**/realtime/v1/websocket*", hold_socket)
    try:
        page_1.goto(app_url, wait_until="domcontentloaded")
        wait_app(page_1)
        login(page_1, PRIMARY_EMAIL, PRIMARY_PASSWORD)
        wait_synced(page_1)
        phase["value"] = "import"
        import_projects(page_1, [valid_project("subscribe-fail-1", marker, "订阅失败任务")], tmp_dir)
        wait_synced(page_1)
        version_1 = fetch_cloud_row(token, config)["version"]
        assert version_1 == version_0 + 1, (version_0, version_1)

        page_2.goto(app_url, wait_until="domcontentloaded")
        wait_app(page_2)
        login(page_2, PRIMARY_EMAIL, PRIMARY_PASSWORD)
        wait_synced(page_2, timeout=25000)
        open_project(page_2)
        wait_get_stable(page_2, get_count)
        baseline_gets = get_count[0]
        old_title = page_2.locator(".project-title-row h1").inner_text()

        phase["value"] = "subscribe-failure-edit"
        updated = unique_title("订阅失败后更新")
        edit_title(page_1, updated)
        wait_synced(page_1)
        version_2 = fetch_cloud_row(token, config)["version"]
        assert version_2 == version_1 + 1, (version_1, version_2)
        assert page_2.locator(".project-title-row h1").inner_text() == old_title
        assert realtime["types"] == []
        assert [e for e in rpc_events if e.get("page") == "page2" and e.get("saved") is True] == []

        phase["value"] = "subscribe-failure-fallback"
        page_2.evaluate("window.dispatchEvent(new Event('online'))")
        page_2.wait_for_selector(f".project-title-row h1:has-text('{updated}')", timeout=30000)
        assert get_count[0] > baseline_gets, "fallback GET must run after subscription failure"
        assert realtime["types"] == [], "rejected subscription must not receive events"
        assert fetch_cloud_row(token, config)["version"] == version_2
        assert [e for e in rpc_events if e.get("page") == "page2" and e.get("saved") is True] == []
        assert not errors_1 and not errors_2, (errors_1, errors_2)
        print("PASS realtime subscription failure falls back to GET without receiver writes")
    finally:
        ctx_1.close()
        ctx_2.close()


def test_realtime_first_insert(browser, app_url, tmp_dir):
    """D must have no row before this test; first INSERT must reach subscriber."""
    config = {"url": URL, "key": KEY}
    token = auth_token(PRIMARY_EMAIL, PRIMARY_PASSWORD, config)
    assert fetch_cloud_row(token, config) is None, "account D must have no user_projects row"
    marker = unique_title("首次插入项目")
    errors_1, errors_2 = [], []
    ctx_1, page_1 = new_page(browser, errors_1, [])
    ctx_2, page_2 = new_page(browser, errors_2, [])
    phase = {"value": "setup"}
    rpc_events = []
    install_rpc_recorder(page_1, "page1", phase, rpc_events)
    install_rpc_recorder(page_2, "page2", phase, rpc_events)
    realtime = watch_realtime(page_2)
    get_count = count_gets(page_2)
    try:
        page_1.goto(app_url, wait_until="domcontentloaded")
        wait_app(page_1)
        login(page_1, PRIMARY_EMAIL, PRIMARY_PASSWORD)
        wait_ready(page_1)

        page_2.goto(app_url, wait_until="domcontentloaded")
        wait_app(page_2)
        login(page_2, PRIMARY_EMAIL, PRIMARY_PASSWORD)
        wait_ready(page_2)
        wait_until(lambda: realtime["join"] >= 1, 20, "C subscriber join", page_2)
        wait_get_stable(page_2, get_count)
        baseline_gets = get_count[0]
        baseline_events = len(realtime["types"])

        phase["value"] = "first-insert"
        import_projects(page_1, [valid_project("first-insert-1", marker, "首次任务")], tmp_dir)
        wait_synced(page_1)
        wait_until(lambda: len([e for e in rpc_events
                               if e.get("phase") == "first-insert" and e.get("saved") is True]) == 1,
                   15, "first insert RPC", page_1)
        wait_until(lambda: "INSERT" in realtime["types"][baseline_events:],
                   20, "INSERT WebSocket event", page_2)
        wait_until(lambda: marker in project_titles(page_2), 20, "subscriber sees first insert", page_2)
        assert get_count[0] > baseline_gets, "INSERT handler must trigger a GET"
        row = fetch_cloud_row(token, config)
        assert row is not None and row["version"] == 1
        assert [e for e in rpc_events
                if e.get("page") == "page2" and e.get("saved") is not None] == []
        assert not errors_1 and not errors_2, (errors_1, errors_2)
        print("PASS realtime first INSERT reaches account C subscriber via GET")
    finally:
        ctx_1.close()
        ctx_2.close()


def test_realtime_bc_isolation(browser, app_url, tmp_dir):
    """Minimal bidirectional edit on existing B/C rows; no imports or setup writes."""
    config = {"url": URL, "key": KEY}
    token_b = auth_token(EMAIL_B, PASSWORD_B, config)
    token_c = auth_token(EMAIL_C, PASSWORD_C, config)
    uid_b = auth_user_id(token_b, config)
    uid_c = auth_user_id(token_c, config)
    row_b = fetch_cloud_row(token_b, config)
    row_c = fetch_cloud_row(token_c, config)
    assert row_b is not None and row_c is not None, "B/C must already have a cloud row"
    version_b0 = row_b["version"]
    version_c0 = row_c["version"]
    b_current = work_project_title(row_b["projects"])
    c_current = work_project_title(row_c["projects"])
    b_updated = unique_title("B隔离最小更新")
    c_updated = unique_title("C隔离最小更新")
    errors_b, errors_c = [], []
    ctx_b, page_b = new_page(browser, errors_b, [])
    ctx_c, page_c = new_page(browser, errors_c, [])
    phase = {"value": "setup"}
    rpc_events = []
    install_rpc_recorder(page_b, "B", phase, rpc_events)
    install_rpc_recorder(page_c, "C", phase, rpc_events)
    realtime_b = watch_realtime(page_b, "B", phase)
    realtime_c = watch_realtime(page_c, "C", phase)
    watches = {"B": realtime_b, "C": realtime_c}
    try:
        page_b.goto(app_url, wait_until="domcontentloaded")
        wait_app(page_b)
        login(page_b, EMAIL_B, PASSWORD_B)
        wait_synced(page_b)
        page_c.goto(app_url, wait_until="domcontentloaded")
        wait_app(page_c)
        login(page_c, EMAIL_C, PASSWORD_C)
        wait_synced(page_c)

        wait_until(lambda: realtime_b["join"] >= 1 and realtime_c["join"] >= 1,
                   20, "B/C subscriptions", page_b)
        wait_until(lambda: topic_for_user(realtime_b, uid_b) is not None
                   and topic_for_user(realtime_c, uid_c) is not None,
                   20, "B/C account topics", page_b)
        b_topic = topic_for_user(realtime_b, uid_b)
        c_topic = topic_for_user(realtime_c, uid_c)
        assert b_topic != c_topic
        assert active_topics(realtime_b) == {b_topic}, active_topics(realtime_b)
        assert active_topics(realtime_c) == {c_topic}, active_topics(realtime_c)
        assert b_current in project_titles(page_b)
        assert c_current in project_titles(page_c)
        assert fetch_cloud_row(token_b, config)["version"] == version_b0
        assert fetch_cloud_row(token_c, config)["version"] == version_c0
        b_window = len(realtime_b["events"])
        c_window = len(realtime_c["events"])

        phase["value"] = "B-edit"
        edit_title(page_b, b_updated)
        wait_synced(page_b)
        version_b1 = fetch_cloud_row(token_b, config)["version"]
        assert version_b1 == version_b0 + 1
        wait_until(lambda: any(event.get("phase") == "B-edit" and event.get("topic") == b_topic
                               for event in realtime_b["events"][b_window:]),
                   20, "B self UPDATE echo", page_b)
        b_window_events = realtime_b["events"][b_window:]
        assert all(event.get("page") == "B" and event.get("phase") == "B-edit"
                   and event.get("topic") == b_topic for event in b_window_events), b_window_events
        assert cross_account_events(realtime_b, uid_b) == [], realtime_b["events"]
        assert realtime_c["events"][c_window:] == [], "C received a B event"
        assert cross_account_events(realtime_c, uid_c) == [], realtime_c["events"]
        assert active_topics(realtime_c) == {c_topic}
        assert fetch_cloud_row(token_c, config)["version"] == version_c0
        titles_c = project_titles(page_c)
        assert c_current in titles_c and b_updated not in titles_c
        assert [event for event in rpc_events
                if event.get("page") == "C" and event.get("phase") == "B-edit"] == []

        phase["value"] = "C-edit"
        edit_title(page_c, c_updated)
        wait_synced(page_c)
        version_c1 = fetch_cloud_row(token_c, config)["version"]
        assert version_c1 == version_c0 + 1
        wait_until(lambda: any(event.get("phase") == "C-edit" and event.get("topic") == c_topic
                               for event in realtime_c["events"][c_window:]),
                   20, "C self UPDATE echo", page_c)
        c_window_events = realtime_c["events"][c_window:]
        assert all(event.get("page") == "C" and event.get("phase") == "C-edit"
                   and event.get("topic") == c_topic for event in c_window_events), c_window_events
        assert cross_account_events(realtime_c, uid_c) == [], realtime_c["events"]
        assert fetch_cloud_row(token_b, config)["version"] == version_b1
        assert not any(event.get("topic") == c_topic for event in realtime_b["events"]), \
            "B received a C event"
        assert all(event.get("page") == "B" and event.get("topic") == b_topic
                   for event in realtime_b["events"]), realtime_b["events"]
        assert all(event.get("page") == "C" and event.get("topic") == c_topic
                   for event in realtime_c["events"]), realtime_c["events"]
        assert active_topics(realtime_b) == {b_topic}
        assert active_topics(realtime_c) == {c_topic}
        titles_b = project_titles(page_b)
        assert b_updated in titles_b and c_updated not in titles_b
        assert [event for event in rpc_events
                if event.get("page") == "B" and event.get("phase") == "C-edit"] == []

        b_rpc = [event for event in rpc_events if event.get("page") == "B"]
        c_rpc = [event for event in rpc_events if event.get("page") == "C"]
        assert len(b_rpc) == 1 and b_rpc[0].get("phase") == "B-edit" and b_rpc[0].get("saved") is True, b_rpc
        assert len(c_rpc) == 1 and c_rpc[0].get("phase") == "C-edit" and c_rpc[0].get("saved") is True, c_rpc
        assert fetch_cloud_row(token_b, config)["version"] == version_b0 + 1
        assert fetch_cloud_row(token_c, config)["version"] == version_c0 + 1
        assert not has_active_pomodoro(fetch_cloud_row(token_b, config)["projects"])
        assert not has_active_timer(fetch_cloud_row(token_b, config)["projects"])
        assert not has_active_pomodoro(fetch_cloud_row(token_c, config)["projects"])
        assert not has_active_timer(fetch_cloud_row(token_c, config)["projects"])
        assert not errors_b and not errors_c, (errors_b, errors_c)
        print("BC_ISOLATION_RPC", json.dumps(rpc_events, ensure_ascii=False))
        print("BC_ISOLATION_EVENTS", json.dumps(
            {name: realtime_snapshot(watch)["events"] for name, watch in watches.items()},
            ensure_ascii=False))
        print("PASS realtime B/C minimal isolation: 2 successful RPCs, no cross event, versions independent")
    except Exception:
        dump_bc_debug("BC_ISOLATION", rpc_events, watches)
        raise
    finally:
        ctx_b.close()
        ctx_c.close()



def test_realtime_bc_switch(browser, app_url, tmp_dir):
    """B->C->B on existing rows; only two peer edits, no imports or main writes."""
    config = {"url": URL, "key": KEY}
    token_b = auth_token(EMAIL_B, PASSWORD_B, config)
    token_c = auth_token(EMAIL_C, PASSWORD_C, config)
    uid_b = auth_user_id(token_b, config)
    uid_c = auth_user_id(token_c, config)
    row_b = fetch_cloud_row(token_b, config)
    row_c = fetch_cloud_row(token_c, config)
    assert row_b is not None and row_c is not None, "B/C must already have a cloud row"
    version_b0 = row_b["version"]
    version_c0 = row_c["version"]
    b_current = work_project_title(row_b["projects"])
    c_current = work_project_title(row_c["projects"])
    b_updated = unique_title("B切换最小更新")
    c_updated = unique_title("C切换最小更新")
    errors_main, errors_b, errors_c = [], [], []
    ctx_main, page_main = new_page(browser, errors_main, [])
    ctx_b, page_b = new_page(browser, errors_b, [])
    ctx_c, page_c = new_page(browser, errors_c, [])
    phase = {"value": "setup"}
    rpc_events = []
    realtime = watch_realtime(page_main, "main", phase)
    watches = {"main": realtime}
    install_rpc_recorder(page_main, "main", phase, rpc_events)
    install_rpc_recorder(page_b, "B-peer", phase, rpc_events)
    install_rpc_recorder(page_c, "C-peer", phase, rpc_events)
    try:
        page_b.goto(app_url, wait_until="domcontentloaded")
        wait_app(page_b)
        login(page_b, EMAIL_B, PASSWORD_B)
        wait_synced(page_b)
        assert b_current in project_titles(page_b)
        page_c.goto(app_url, wait_until="domcontentloaded")
        wait_app(page_c)
        login(page_c, EMAIL_C, PASSWORD_C)
        wait_synced(page_c)
        assert c_current in project_titles(page_c)

        page_main.goto(app_url, wait_until="domcontentloaded")
        wait_app(page_main)
        login(page_main, EMAIL_B, PASSWORD_B)
        wait_synced(page_main)
        wait_until(lambda: topic_for_user(realtime, uid_b) is not None,
                   20, "B subscription", page_main)
        b_topic = topic_for_user(realtime, uid_b)
        assert active_topics(realtime) == {b_topic}, active_topics(realtime)
        assert b_current in project_titles(page_main)
        leave_marker_c = len(realtime["topic_events"])

        ui_logout(page_main)
        login(page_main, EMAIL_C, PASSWORD_C)
        wait_synced(page_main)
        wait_until(lambda: topic_for_user(realtime, uid_c) is not None,
                   20, "C subscription", page_main)
        c_topic = topic_for_user(realtime, uid_c)
        assert c_topic != b_topic
        wait_until(lambda: active_topics(realtime) == {c_topic},
                   10, "old B topic left", page_main)
        assert topic_for_user(realtime, uid_b) is None, "old B topic still active after switching to C"
        assert ("leave", b_topic) in realtime["topic_events"][leave_marker_c:], \
            (b_topic, realtime["topic_events"][leave_marker_c:])
        assert c_current in project_titles(page_main)
        assert b_current not in project_titles(page_main)
        c_event_window = len(realtime["events"])

        phase["value"] = "B-peer-edit"
        edit_title(page_b, b_updated)
        wait_synced(page_b)
        assert fetch_cloud_row(token_b, config)["version"] == version_b0 + 1
        assert fetch_cloud_row(token_c, config)["version"] == version_c0
        c_window_events = realtime["events"][c_event_window:]
        assert all(event_belongs_to_user(event, uid_c) for event in c_window_events), c_window_events
        assert not any(event_belongs_to_user(event, uid_b) for event in c_window_events), \
            "C context received B event"
        assert active_topics(realtime) == {c_topic}
        assert b_updated not in project_titles(page_main)
        assert c_current in project_titles(page_main)

        leave_marker_b = len(realtime["topic_events"])
        ui_logout(page_main)
        login(page_main, EMAIL_B, PASSWORD_B)
        wait_synced(page_main)
        wait_until(lambda: topic_for_user(realtime, uid_b) is not None,
                   20, "B re-subscription", page_main)
        assert topic_for_user(realtime, uid_b) == b_topic
        wait_until(lambda: active_topics(realtime) == {b_topic},
                   10, "old C topic left", page_main)
        assert topic_for_user(realtime, uid_c) is None, "old C topic still active after switching to B"
        assert ("leave", c_topic) in realtime["topic_events"][leave_marker_b:], \
            (c_topic, realtime["topic_events"][leave_marker_b:])
        assert b_updated in project_titles(page_main)
        assert c_current not in project_titles(page_main)
        b_event_window = len(realtime["events"])

        phase["value"] = "C-peer-edit"
        edit_title(page_c, c_updated)
        wait_synced(page_c)
        assert fetch_cloud_row(token_c, config)["version"] == version_c0 + 1
        assert fetch_cloud_row(token_b, config)["version"] == version_b0 + 1
        b_window_events = realtime["events"][b_event_window:]
        assert all(event_belongs_to_user(event, uid_b) for event in b_window_events), b_window_events
        assert not any(event_belongs_to_user(event, uid_c) for event in b_window_events), \
            "B context received C event"
        assert active_topics(realtime) == {b_topic}
        assert c_updated not in project_titles(page_main)
        assert b_updated in project_titles(page_main)
        assert cross_account_events(realtime, uid_b) == [], realtime["events"]

        keys = page_main.evaluate("Object.keys(localStorage)")
        assert f"planflow-v2-cloud-ack:{uid_b}" in keys
        assert f"planflow-v2-cloud-ack:{uid_c}" in keys
        assert not [k for k in keys if k.startswith("planflow-v2-cloud-draft:")]
        assert not [k for k in keys if k.startswith("planflow-v2-cloud-draft-emergency:")]
        assert page_main.locator(".sync-status").inner_text().startswith("已同步")
        main_saved = [e for e in rpc_events if e.get("page") == "main"]
        assert main_saved == []
        b_peer_saved = [e for e in rpc_events if e.get("page") == "B-peer"]
        c_peer_saved = [e for e in rpc_events if e.get("page") == "C-peer"]
        assert len(b_peer_saved) == 1 and b_peer_saved[0].get("phase") == "B-peer-edit" \
            and b_peer_saved[0].get("saved") is True, b_peer_saved
        assert len(c_peer_saved) == 1 and c_peer_saved[0].get("phase") == "C-peer-edit" \
            and c_peer_saved[0].get("saved") is True, c_peer_saved
        assert fetch_cloud_row(token_b, config)["version"] == version_b0 + 1
        assert fetch_cloud_row(token_c, config)["version"] == version_c0 + 1
        assert not has_active_pomodoro(fetch_cloud_row(token_b, config)["projects"])
        assert not has_active_timer(fetch_cloud_row(token_b, config)["projects"])
        assert not has_active_pomodoro(fetch_cloud_row(token_c, config)["projects"])
        assert not has_active_timer(fetch_cloud_row(token_c, config)["projects"])
        assert not errors_main and not errors_b and not errors_c, (errors_main, errors_b, errors_c)
        print("BC_SWITCH_RPC", json.dumps(rpc_events, ensure_ascii=False))
        print("BC_SWITCH_REALTIME", json.dumps(realtime_snapshot(realtime), ensure_ascii=False))
        print("PASS realtime B/C switch: active topic matches login, 2 peer RPCs, main 0 RPC/events")
    except Exception:
        dump_bc_debug("BC_SWITCH", rpc_events, watches)
        raise
    finally:
        ctx_main.close()
        ctx_b.close()
        ctx_c.close()



def test_same_project_conflict_keep_both_real(browser, app_url, tmp_dir):
    config = {"url": URL, "key": KEY}
    token = auth_token(PRIMARY_EMAIL, PRIMARY_PASSWORD, config)
    marker = unique_title("真实冲突项目")
    errors_1, errors_2 = [], []
    rpc_events = []
    ctx_1, page_1 = new_page(browser, errors_1, [])
    ctx_2, page_2 = new_page(browser, errors_2, [])
    stage = "baseline"

    def record_rpc(page, label):
        def base_version(request):
            try:
                payload = json.loads(request.post_data or "null")
                return payload.get("p_base_version") if isinstance(payload, dict) else None
            except Exception:
                return None

        def on_response(response):
            if "/rest/v1/rpc/save_user_projects" not in response.url:
                return
            try:
                body = response.json()
            except Exception:
                body = None
            rpc_events.append({
                "context": label,
                "network": "ok",
                "base": base_version(response.request),
                "saved": body.get("saved") if isinstance(body, dict) else None,
                "version": body.get("version") if isinstance(body, dict) else None,
            })

        def on_request_failed(request):
            if "/rest/v1/rpc/save_user_projects" in request.url:
                rpc_events.append({
                    "context": label,
                    "network": request.failure or "failed",
                    "base": base_version(request),
                })

        page.on("response", on_response)
        page.on("requestfailed", on_request_failed)

    def server_events():
        return [event for event in rpc_events if event.get("network") == "ok" and event.get("saved") is not None]

    def work_projects(projects):
        return [project for project in projects if project.get("id") != ACTIVE_POMODORO_META_ID]

    def cloud_titles(projects):
        return {project["title"] for project in projects
                if project.get("id") != ACTIVE_POMODORO_META_ID}

    def project_counts(projects):
        work = work_projects(projects)
        return (
            len(work),
            sum(len(project.get("stages", [])) for project in work),
            sum(len(stage_item.get("tasks", [])) for project in work for stage_item in project.get("stages", [])),
        )

    def meta_of(projects):
        return next((project.get("planflowMeta") or {} for project in projects
                     if project.get("id") == ACTIVE_POMODORO_META_ID), {})

    try:
        record_rpc(page_1, "page1")
        record_rpc(page_2, "page2")

        stage = "baseline"
        row = fetch_cloud_row(token, config)
        version_0 = row["version"]
        baseline_meta = meta_of(row["projects"])
        print("CAS_BASELINE_VERSION", version_0, "COUNTS", project_counts(row["projects"]))
        print("CAS_BASELINE_ACTIVE", {
            "pomodoro": bool(baseline_meta.get("activePomodoro")),
            "timer": bool(baseline_meta.get("activeTimer")),
        })
        assert not has_active_pomodoro(row["projects"]), "active pomodoro before conflict test"
        assert not has_active_timer(row["projects"]), "active timer before conflict test"

        page_1.goto(app_url, wait_until="domcontentloaded")
        wait_app(page_1)
        login(page_1, PRIMARY_EMAIL, PRIMARY_PASSWORD)
        wait_ready(page_1)
        stage = "import"
        import_projects(page_1, [valid_project("real-conflict", marker, "冲突任务")], tmp_dir)
        wait_synced(page_1)
        wait_until(lambda: len(server_events()) >= 1, 10, "import RPC")
        import_event = server_events()[0]
        assert import_event["saved"] is True
        row = fetch_cloud_row(token, config)
        version_1 = row["version"]
        assert version_1 == version_0 + 1, (version_0, version_1)
        assert project_counts(row["projects"]) == (1, 1, 1)

        page_2.goto(app_url, wait_until="domcontentloaded")
        wait_app(page_2)
        login(page_2, PRIMARY_EMAIL, PRIMARY_PASSWORD)
        wait_synced(page_2, timeout=25000)

        stage = "offline edit"
        ctx_2.set_offline(True)
        page_2.evaluate("window.dispatchEvent(new Event('offline'))")
        second_title = unique_title("离线冲突修改")
        edit_title(page_2, second_title)
        page_2.wait_for_selector(".sync-status:has-text('离线')", timeout=10000)

        stage = "online edit"
        first_title = unique_title("在线冲突修改")
        edit_title(page_1, first_title)
        wait_synced(page_1)
        wait_until(lambda: len(server_events()) >= 2, 10, "online edit RPC")
        edit_event = server_events()[1]
        assert edit_event["saved"] is True
        row = fetch_cloud_row(token, config)
        version_2 = row["version"]
        assert version_2 == version_1 + 1, (version_1, version_2)

        # Restore the network but suppress page2's GET refresh so the pending
        # save submits its old base version and receives the real CAS conflict.
        # Without this, resumeSync would GET first and conflict without an RPC.
        stage = "stale CAS submit"
        page_2.route("**/rest/v1/user_projects*", lambda route: route.abort())
        ctx_2.set_offline(False)
        try:
            page_2.wait_for_selector("text=检测到同步冲突", timeout=20000)
        except Exception as error:
            raise AssertionError(
                "expected CAS conflict from stale submit; "
                f"rpc_events={rpc_events}"
            ) from error
        page_2.unroute("**/rest/v1/user_projects*")
        wait_until(lambda: len(server_events()) >= 3, 10, "stale CAS response")
        stale_event = server_events()[2]
        assert stale_event["saved"] is False, stale_event
        assert stale_event["version"] == version_2, stale_event
        assert stale_event["base"] == version_2 - 1, stale_event
        row = fetch_cloud_row(token, config)
        assert row["version"] == version_2, "stale CAS must not change version"

        stage = "keep both"
        page_2.get_by_role("button", name="保留双方", exact=True).click()
        page_2.evaluate("window.dispatchEvent(new Event('online'))")
        wait_synced(page_2, timeout=30000)
        wait_until(lambda: len(server_events()) >= 4, 10, "merge RPC")
        merge_event = server_events()[3]
        assert merge_event["saved"] is True
        row = fetch_cloud_row(token, config)
        version_3 = row["version"]
        assert version_3 == version_2 + 1, (version_2, version_3)

        stage = "final verification"
        final_events = server_events()
        assert len(final_events) == 4, final_events
        assert sum(1 for event in final_events if event["saved"] is True) == 3
        assert sum(1 for event in final_events if event["saved"] is False) == 1
        assert [event["version"] for event in final_events] == [
            version_0 + 1, version_1 + 1, version_2, version_3
        ], final_events
        assert project_counts(row["projects"]) == (2, 2, 2)
        titles = cloud_titles(row["projects"])
        assert second_title in titles
        copy_titles = [title for title in titles if title.startswith(first_title + "（副本 ")]
        assert len(copy_titles) == 1, titles
        assert len(titles) == 2, titles
        final_meta = meta_of(row["projects"])
        assert not (final_meta.get("activePomodoro")), "unexpected activePomodoro after conflict test"
        assert not (final_meta.get("activeTimer")), "unexpected activeTimer after conflict test"
        assert len(final_meta.get("focusSessions") or []) == len(baseline_meta.get("focusSessions") or [])

        page_1.reload(wait_until="domcontentloaded")
        wait_app(page_1)
        wait_synced(page_1)
        titles_1 = set(project_titles(page_1))
        assert titles_1 == titles
        assert page_1.get_by_text("检测到同步冲突").count() == 0

        page_2.reload(wait_until="domcontentloaded")
        wait_app(page_2)
        wait_synced(page_2)
        titles_2 = set(project_titles(page_2))
        assert titles_2 == titles
        assert page_2.get_by_text("检测到同步冲突").count() == 0

        assert not errors_1 and not errors_2, (errors_1, errors_2)
        print("PASS real CAS conflict: 4 RPC, 3 saved, 1 stale CAS, final version +3")
    except Exception:
        print("CAS_FAILURE_STAGE", stage)
        print("CAS_RPC_EVENTS", rpc_events)
        try:
            row = fetch_cloud_row(token, config)
            print("CAS_FAILURE_VERSION", row["version"])
            print("CAS_FAILURE_COUNTS", project_counts(row["projects"]))
            failure_meta = meta_of(row["projects"])
            print("CAS_FAILURE_ACTIVE", {
                "pomodoro": bool(failure_meta.get("activePomodoro")),
                "timer": bool(failure_meta.get("activeTimer")),
                "focusSessions": len(failure_meta.get("focusSessions") or []),
                "checkinTasks": len(failure_meta.get("checkinTasks") or []),
                "checkinRecords": len(failure_meta.get("checkinRecords") or []),
                "reviews": len(failure_meta.get("reviews") or []),
            })
        except Exception as error:
            print("CAS_FAILURE_READ_ERROR", type(error).__name__)
        raise
    finally:
        ctx_1.close()
        ctx_2.close()


def test_realtime_pending_conflict_real(browser, app_url, tmp_dir):
    """A holds a local pending save while B writes; Realtime must not overwrite A."""
    config = {"url": URL, "key": KEY}
    token = auth_token(PRIMARY_EMAIL, PRIMARY_PASSWORD, config)
    uid = auth_user_id(token, config)
    row = fetch_cloud_row(token, config)
    assert row is not None, "account B must already have a cloud row"
    version_0 = row["version"]
    work_before = [p for p in row["projects"] if p.get("id") != ACTIVE_POMODORO_META_ID]
    assert work_before, "account B must already have a work project"
    edited = work_before[0]
    copy_counts = (
        1,
        len(edited.get("stages") or []),
        sum(len(stage_item.get("tasks") or []) for stage_item in (edited.get("stages") or [])),
    )
    a_title = unique_title("A pending 修改")
    b_title = unique_title("B 在线修改")
    errors_a, errors_b = [], []
    ctx_a, page_a = new_page(browser, errors_a, [])
    ctx_b, page_b = new_page(browser, errors_b, [])
    phase = {"value": "setup"}
    rpc_events = []
    install_rpc_recorder(page_a, "A", phase, rpc_events)
    install_rpc_recorder(page_b, "B", phase, rpc_events)
    realtime_a = watch_realtime(page_a, "A", phase)
    realtime_b = watch_realtime(page_b, "B", phase)
    watches = {"A": realtime_a, "B": realtime_b}
    held_routes = []
    stage = "baseline"

    def hold_save(route):
        held_routes.append(route)

    def counts(projects):
        work = [p for p in projects if p.get("id") != ACTIVE_POMODORO_META_ID]
        return (
            len(work),
            sum(len(p.get("stages") or []) for p in work),
            sum(len(stage_item.get("tasks") or [])
                for p in work for stage_item in (p.get("stages") or [])),
        )

    def titles(page):
        return set(project_titles(page))

    def server_events():
        return [event for event in rpc_events
                if event.get("network") == "ok" and event.get("saved") is not None]

    def phase_events(watch, page_label, phase_name):
        return [event for event in watch["events"]
                if event.get("page") == page_label and event.get("phase") == phase_name]

    try:
        page_a.goto(app_url, wait_until="domcontentloaded")
        wait_app(page_a)
        login(page_a, PRIMARY_EMAIL, PRIMARY_PASSWORD)
        wait_synced(page_a)
        page_b.goto(app_url, wait_until="domcontentloaded")
        wait_app(page_b)
        login(page_b, PRIMARY_EMAIL, PRIMARY_PASSWORD)
        wait_synced(page_b)

        wait_until(lambda: realtime_a["join"] >= 1 and realtime_b["join"] >= 1,
                   20, "A/B subscriptions", page_a)
        wait_until(lambda: topic_for_user(realtime_a, uid) is not None
                   and topic_for_user(realtime_b, uid) is not None,
                   20, "A/B account topics", page_a)
        topic_a = topic_for_user(realtime_a, uid)
        topic_b = topic_for_user(realtime_b, uid)
        assert topic_a == topic_b
        assert server_events() == []
        assert fetch_cloud_row(token, config)["version"] == version_0
        baseline_counts = counts(row["projects"])
        print("PENDING_CONFLICT_BASELINE",
              {"version": version_0, "counts": baseline_counts,
               "title": edited.get("title"), "topic": topic_a})

        page_a.route("**/rest/v1/rpc/save_user_projects*", hold_save)
        stage = "A local pending"
        phase["value"] = "A-pending"
        edit_title(page_a, a_title)
        wait_until(lambda: held_routes, 10, "A pending save request held", page_a)
        assert server_events() == [], "held request must not reach the server"
        assert fetch_cloud_row(token, config)["version"] == version_0
        assert a_title in titles(page_a)
        assert b_title not in titles(page_a)

        stage = "B online edit"
        phase["value"] = "B-edit"
        edit_title(page_b, b_title)
        wait_synced(page_b)
        version_1 = fetch_cloud_row(token, config)["version"]
        assert version_1 == version_0 + 1
        wait_until(lambda: [event for event in rpc_events if event.get("page") == "B"
                            and event.get("phase") == "B-edit" and event.get("saved") is True],
                   15, "B edit RPC", page_b)
        b_edit_event = [event for event in rpc_events if event.get("page") == "B"
                        and event.get("phase") == "B-edit" and event.get("saved") is True][0]
        assert b_edit_event["base"] == version_0
        assert b_edit_event["version"] == version_1

        wait_until(lambda: phase_events(realtime_a, "A", "B-edit"), 20,
                   "A receives B Realtime UPDATE", page_a)
        wait_until(lambda: phase_events(realtime_b, "B", "B-edit"), 20,
                   "B receives own UPDATE echo", page_b)
        a_remote_events = phase_events(realtime_a, "A", "B-edit")
        assert len(held_routes) == 1, "A's save must still be held when the remote UPDATE arrives"
        assert all(event.get("type") == "UPDATE" and event.get("topic") == topic_a
                   for event in a_remote_events), a_remote_events
        wait_until(lambda: "云端有更新" in page_a.locator(".sync-status").inner_text(),
                   10, "A marks remote update available", page_a)
        assert a_title in titles(page_a), "Realtime must not overwrite local pending title"
        assert b_title not in titles(page_a)
        assert page_a.get_by_text("检测到同步冲突").count() == 0
        assert fetch_cloud_row(token, config)["version"] == version_1

        stage = "A stale CAS submit"
        phase["value"] = "A-stale-submit"
        assert len(held_routes) == 1
        held_routes.pop(0).continue_()
        page_a.unroute("**/rest/v1/rpc/save_user_projects*")
        wait_until(lambda: [event for event in rpc_events if event.get("page") == "A"
                            and event.get("phase") == "A-stale-submit"],
                   15, "A stale CAS response", page_a)
        stale_event = [event for event in rpc_events if event.get("page") == "A"
                       and event.get("phase") == "A-stale-submit"][0]
        assert stale_event["saved"] is False, stale_event
        assert stale_event["base"] == version_0, stale_event
        assert stale_event["version"] == version_1, stale_event
        assert stale_event.get("request_phase") == "A-pending", stale_event
        page_a.wait_for_selector("text=检测到同步冲突", timeout=20000)
        assert phase_events(realtime_a, "A", "A-pending") == []
        assert phase_events(realtime_b, "B", "A-pending") == []
        assert phase_events(realtime_a, "A", "A-stale-submit") == []
        assert phase_events(realtime_b, "B", "A-stale-submit") == []
        assert fetch_cloud_row(token, config)["version"] == version_1

        stage = "keep both"
        phase["value"] = "A-merge"
        page_a.get_by_role("button", name="保留双方", exact=True).click()
        wait_synced(page_a, timeout=30000)
        wait_until(lambda: [event for event in rpc_events if event.get("page") == "A"
                            and event.get("phase") == "A-merge" and event.get("saved") is True],
                   15, "A merge RPC", page_a)
        merge_event = [event for event in rpc_events if event.get("page") == "A"
                       and event.get("phase") == "A-merge" and event.get("saved") is True][0]
        assert merge_event["base"] == version_1, merge_event
        assert merge_event["version"] == version_1 + 1, merge_event
        row = fetch_cloud_row(token, config)
        assert row["version"] == version_1 + 1
        expected_counts = (
            baseline_counts[0] + copy_counts[0],
            baseline_counts[1] + copy_counts[1],
            baseline_counts[2] + copy_counts[2],
        )
        assert counts(row["projects"]) == expected_counts
        final_titles = {project["title"] for project in row["projects"]
                        if project.get("id") != ACTIVE_POMODORO_META_ID}
        assert len(final_titles) == baseline_counts[0] + 1, final_titles
        assert a_title in final_titles
        assert any(title.startswith(b_title + "（副本 ") for title in final_titles), final_titles

        stage = "B sees merged cloud"
        wait_until(lambda: len(titles(page_b)) == expected_counts[0],
                   20, "B applies merged cloud data", page_b)
        wait_until(lambda: phase_events(realtime_b, "B", "A-merge"), 20,
                   "B receives A merge UPDATE", page_b)
        wait_until(lambda: phase_events(realtime_a, "A", "A-merge"), 20,
                   "A receives own merge UPDATE echo", page_a)
        for label, watch in watches.items():
            for event in watch["events"]:
                assert event.get("topic") == topic_a, (label, event)
        assert all(event.get("type") == "UPDATE" for watch in watches.values()
                   for event in watch["events"])

        stage = "refresh"
        for page in (page_a, page_b):
            page.reload(wait_until="domcontentloaded")
            wait_app(page)
            wait_synced(page)
        titles_a = titles(page_a)
        titles_b = titles(page_b)
        assert titles_a == final_titles and titles_b == final_titles
        assert page_a.get_by_text("检测到同步冲突").count() == 0
        assert page_b.get_by_text("检测到同步冲突").count() == 0
        assert fetch_cloud_row(token, config)["version"] == version_1 + 1

        final_events = server_events()
        assert len(final_events) == 3, final_events
        assert [event["saved"] for event in final_events] == [True, False, True], final_events
        assert [event["base"] for event in final_events] == [version_0, version_0, version_1], final_events
        assert [event["version"] for event in final_events] == [version_1, version_1, version_1 + 1], final_events
        assert final_events[0]["request_phase"] == "B-edit"
        assert final_events[1]["request_phase"] == "A-pending"
        assert final_events[2]["request_phase"] == "A-merge"
        assert not errors_a and not errors_b, (errors_a, errors_b)
        print("PENDING_CONFLICT_RPC", json.dumps(final_events, ensure_ascii=False))
        print("PENDING_CONFLICT_REALTIME", json.dumps(
            {label: realtime_snapshot(watch)["events"] for label, watch in watches.items()},
            ensure_ascii=False))
        print("PASS realtime pending conflict: local pending protected, keep-both, final version +2")
    except Exception:
        print("PENDING_CONFLICT_STAGE", stage)
        print("PENDING_CONFLICT_HELD", len(held_routes))
        for label, page in (("A", page_a), ("B", page_b)):
            try:
                print(f"PENDING_CONFLICT_{label}_SYNC", page.locator(".sync-status").inner_text())
            except Exception:
                pass
            try:
                print(f"PENDING_CONFLICT_{label}_TITLES", sorted(titles(page)))
            except Exception:
                pass
        dump_bc_debug("PENDING_CONFLICT", rpc_events, watches)
        raise
    finally:
        for route in held_routes:
            try:
                route.abort()
            except Exception:
                pass
        ctx_a.close()
        ctx_b.close()


def test_realtime_concurrent_conflict_real(browser, app_url, tmp_dir):
    """Two online contexts submit stale-base edits to different projects concurrently."""
    config = {"url": URL, "key": KEY}
    token = auth_token(PRIMARY_EMAIL, PRIMARY_PASSWORD, config)
    uid = auth_user_id(token, config)
    row = fetch_cloud_row(token, config)
    assert row is not None, "account B must already have a cloud row"
    version_0 = row["version"]
    work_before = [p for p in row["projects"] if p.get("id") != ACTIVE_POMODORO_META_ID]
    assert len(work_before) >= 2, "this test needs B to have at least two work projects"
    p1, p2 = work_before[0], work_before[1]
    p1_title, p2_title = p1["title"], p2["title"]
    a_title = unique_title("A 并发修改")
    b_title = unique_title("B 并发修改")
    errors_a, errors_b = [], []
    ctx_a, page_a = new_page(browser, errors_a, [])
    ctx_b, page_b = new_page(browser, errors_b, [])
    phase = {"value": "setup"}
    rpc_events = []
    install_rpc_recorder(page_a, "A", phase, rpc_events)
    install_rpc_recorder(page_b, "B", phase, rpc_events)
    realtime_a = watch_realtime(page_a, "A", phase)
    realtime_b = watch_realtime(page_b, "B", phase)
    watches = {"A": realtime_a, "B": realtime_b}
    held_routes = []
    held_once = {"A": False, "B": False}
    stage = "baseline"

    def hold_a(route):
        if held_once["A"]:
            route.continue_()
            return
        held_once["A"] = True
        held_routes.append(("A", route))

    def hold_b(route):
        if held_once["B"]:
            route.continue_()
            return
        held_once["B"] = True
        held_routes.append(("B", route))

    def counts(projects):
        work = [p for p in projects if p.get("id") != ACTIVE_POMODORO_META_ID]
        return (
            len(work),
            sum(len(p.get("stages") or []) for p in work),
            sum(len(stage_item.get("tasks") or [])
                for p in work for stage_item in (p.get("stages") or [])),
        )

    def titles(page):
        return set(project_titles(page))

    def server_events():
        return [event for event in rpc_events
                if event.get("network") == "ok" and event.get("saved") is not None]

    def held_base(route):
        try:
            payload = json.loads(route.request.post_data or "null")
            return payload.get("p_base_version") if isinstance(payload, dict) else None
        except Exception:
            return None

    try:
        page_a.goto(app_url, wait_until="domcontentloaded")
        wait_app(page_a)
        login(page_a, PRIMARY_EMAIL, PRIMARY_PASSWORD)
        wait_synced(page_a)
        page_b.goto(app_url, wait_until="domcontentloaded")
        wait_app(page_b)
        login(page_b, PRIMARY_EMAIL, PRIMARY_PASSWORD)
        wait_synced(page_b)

        wait_until(lambda: realtime_a["join"] >= 1 and realtime_b["join"] >= 1,
                   20, "A/B subscriptions", page_a)
        wait_until(lambda: topic_for_user(realtime_a, uid) is not None
                   and topic_for_user(realtime_b, uid) is not None,
                   20, "A/B account topics", page_a)
        topic_a = topic_for_user(realtime_a, uid)
        topic_b = topic_for_user(realtime_b, uid)
        assert topic_a == topic_b
        assert server_events() == []
        assert fetch_cloud_row(token, config)["version"] == version_0
        baseline_counts = counts(row["projects"])
        print("CONCURRENT_CONFLICT_BASELINE",
              {"version": version_0, "counts": baseline_counts,
               "titles": [p1_title.encode("unicode_escape").decode("ascii"),
                          p2_title.encode("unicode_escape").decode("ascii")]})

        page_a.route("**/rest/v1/rpc/save_user_projects*", hold_a)
        phase["value"] = "A-edit"
        modify_project_title(page_a, p1_title, a_title)
        wait_until(lambda: [label for label, _ in held_routes if label == "A"],
                   10, "A save request held", page_a)

        page_b.route("**/rest/v1/rpc/save_user_projects*", hold_b)
        phase["value"] = "B-edit"
        modify_project_title(page_b, p2_title, b_title)
        wait_until(lambda: [label for label, _ in held_routes if label == "B"],
                   10, "B save request held", page_b)

        stage = "both requests in flight"
        assert [label for label, _ in held_routes] == ["A", "B"], held_routes
        assert [held_base(route) for _, route in held_routes] == [version_0, version_0]
        assert server_events() == [], "both requests must still be in flight"
        assert fetch_cloud_row(token, config)["version"] == version_0
        print("CONCURRENT_CONFLICT_HELD",
              {"bases": [held_base(route) for _, route in held_routes],
               "server_version": version_0})

        stage = "release both stale-base writes"
        phase["value"] = "concurrent-release"
        for _, route in held_routes:
            route.continue_()
        held_routes.clear()
        page_a.unroute("**/rest/v1/rpc/save_user_projects*")
        page_b.unroute("**/rest/v1/rpc/save_user_projects*")

        wait_until(lambda: len([event for event in rpc_events
                                if event.get("network") == "ok" and event.get("saved") is not None
                                and event.get("base") == version_0]) == 2,
                   20, "two stale-base responses", page_a)
        initial_events = [event for event in rpc_events
                          if event.get("network") == "ok" and event.get("saved") is not None
                          and event.get("base") == version_0]
        assert sorted(event["saved"] for event in initial_events) == [False, True], initial_events
        assert all(event["version"] == version_0 + 1 for event in initial_events), initial_events
        assert max(event["request_at"] for event in initial_events) < \
            min(event["response_at"] for event in initial_events), initial_events
        assert sorted(event["request_phase"] for event in initial_events) == ["A-edit", "B-edit"]
        winner = next(event for event in initial_events if event["saved"] is True)
        loser = next(event for event in initial_events if event["saved"] is False)
        loser_page = page_a if loser["page"] == "A" else page_b
        print("CONCURRENT_CONFLICT_INITIAL", json.dumps(initial_events, ensure_ascii=False))

        wait_until(lambda: [event for event in rpc_events
                            if event.get("network") == "ok" and event.get("saved") is True
                            and event.get("base") == version_0 + 1],
                   20, "auto-merge RPC", loser_page)
        merge_event = [event for event in rpc_events
                       if event.get("network") == "ok" and event.get("saved") is True
                       and event.get("base") == version_0 + 1][0]
        assert merge_event["page"] == loser["page"], (winner, loser, merge_event)
        assert merge_event["version"] == version_0 + 2, merge_event
        row = fetch_cloud_row(token, config)
        assert row["version"] == version_0 + 2
        assert counts(row["projects"]) == baseline_counts
        final_titles = {project["title"] for project in row["projects"]
                        if project.get("id") != ACTIVE_POMODORO_META_ID}
        assert len(final_titles) == baseline_counts[0], final_titles
        assert a_title in final_titles and b_title in final_titles, final_titles

        stage = "both contexts converge"
        wait_until(lambda: {a_title, b_title} <= titles(page_a),
                   20, "A sees both concurrent edits", page_a)
        wait_until(lambda: {a_title, b_title} <= titles(page_b),
                   20, "B sees both concurrent edits", page_b)
        for label, watch in watches.items():
            assert watch["events"], f"{label} received no Realtime event"
            assert all(event.get("type") == "UPDATE" for event in watch["events"])
            assert all(event.get("topic") == topic_a for event in watch["events"])
        assert page_a.get_by_text("检测到同步冲突").count() == 0
        assert page_b.get_by_text("检测到同步冲突").count() == 0

        stage = "refresh"
        for page in (page_a, page_b):
            page.reload(wait_until="domcontentloaded")
            wait_app(page)
            wait_synced(page)
        assert titles(page_a) == final_titles
        assert titles(page_b) == final_titles
        assert fetch_cloud_row(token, config)["version"] == version_0 + 2

        final_events = server_events()
        assert len(final_events) == 3, final_events
        assert sorted((event["base"], event["version"], event["saved"])
                      for event in final_events) == sorted([
            (version_0, version_0 + 1, True),
            (version_0, version_0 + 1, False),
            (version_0 + 1, version_0 + 2, True),
        ]), final_events
        auto_events = [event for event in final_events if event["base"] == version_0 + 1]
        assert len(auto_events) == 1, final_events
        assert auto_events[0]["saved"] is True
        assert auto_events[0]["version"] == version_0 + 2
        assert auto_events[0]["page"] == loser["page"]
        assert not errors_a and not errors_b, (errors_a, errors_b)
        print("CONCURRENT_CONFLICT_RPC", json.dumps(final_events, ensure_ascii=False))
        print("CONCURRENT_CONFLICT_REALTIME", json.dumps(
            {label: realtime_snapshot(watch)["events"] for label, watch in watches.items()},
            ensure_ascii=False))
        print("PASS realtime concurrent conflict: same-base writes, one CAS loss, auto-merge, version +2")
    except Exception:
        print("CONCURRENT_CONFLICT_STAGE", stage)
        print("CONCURRENT_CONFLICT_HELD", [(label, held_base(route))
                                           for label, route in held_routes])
        for label, page in (("A", page_a), ("B", page_b)):
            try:
                print(f"CONCURRENT_CONFLICT_{label}_SYNC", page.locator(".sync-status").inner_text())
            except Exception:
                pass
            try:
                print(f"CONCURRENT_CONFLICT_{label}_TITLES", sorted(titles(page)))
            except Exception:
                pass
        dump_bc_debug("CONCURRENT_CONFLICT", rpc_events, watches)
        raise
    finally:
        for _, route in held_routes:
            try:
                route.abort()
            except Exception:
                pass
        ctx_a.close()
        ctx_b.close()


def test_offline_draft_recovers_after_reload_real(browser, app_url, tmp_dir):
    config = {"url": URL, "key": KEY}
    token = auth_token(PRIMARY_EMAIL, PRIMARY_PASSWORD, config)
    marker = unique_title("离线草稿项目")
    p1_title = unique_title("离线修改项目")
    p2_title = unique_title("离线删除项目")
    p3_title = unique_title("离线保留项目")
    p1_mod1 = unique_title("离线修改一")
    p4_title = unique_title("离线新建一")
    p1_mod2 = unique_title("离线修改二")
    p5_title = unique_title("离线新建二")
    p1_mod3 = unique_title("离线修改三")
    phase = {"value": "setup"}
    rpc_events = []
    failed_uploads = {"count": 0, "event": []}
    stage = "baseline"
    contexts = []
    errors = []

    def saved_events(name):
        return [event for event in rpc_events
                if event.get("phase") == name and event.get("saved") is True]

    def conflict_events(name=None):
        return [event for event in rpc_events
                if event.get("saved") is False and (name is None or event.get("phase") == name)]

    def meta_of(projects):
        return next((project.get("planflowMeta") or {} for project in projects
                     if project.get("id") == ACTIVE_POMODORO_META_ID), {})

    def cloud_counts(projects):
        work = [project for project in projects if project.get("id") != ACTIVE_POMODORO_META_ID]
        return (
            len(work),
            sum(len(project.get("stages", [])) for project in work),
            sum(len(stage_item.get("tasks", [])) for project in work
                for stage_item in project.get("stages", [])),
        )

    def cloud_titles(projects):
        return {project["title"] for project in projects
                if project.get("id") != ACTIVE_POMODORO_META_ID}

    def meta_counts(meta):
        return {
            "focusSessions": len(meta.get("focusSessions") or []),
            "checkinTasks": len(meta.get("checkinTasks") or []),
            "checkinRecords": len(meta.get("checkinRecords") or []),
            "reviews": len(meta.get("reviews") or []),
        }

    try:
        stage = "baseline"
        row = fetch_cloud_row(token, config)
        version_0 = row["version"]
        baseline_meta = meta_of(row["projects"])
        baseline_meta_counts = meta_counts(baseline_meta)
        assert not has_active_pomodoro(row["projects"]), "active pomodoro before offline test"
        assert not has_active_timer(row["projects"]), "active timer before offline test"
        print("OFFLINE_BASELINE_VERSION", version_0,
              "COUNTS", cloud_counts(row["projects"]),
              "META", baseline_meta_counts)

        context, page = new_page(browser, errors, [])
        contexts.append(context)
        install_rpc_recorder(page, "page1", phase, rpc_events)
        page.goto(app_url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, PRIMARY_EMAIL, PRIMARY_PASSWORD)
        wait_synced(page)
        assert len(saved_events("setup")) == 0

        stage = "import"
        phase["value"] = "import"
        import_projects(page, [
            valid_project("offline-p1", p1_title, "离线任务"),
            valid_project("offline-p2", p2_title, "删除任务"),
            valid_project("offline-p3", p3_title, "保留任务"),
        ], tmp_dir)
        wait_synced(page)
        wait_until(lambda: len(saved_events("import")) == 1, 15, "import RPC")
        row = fetch_cloud_row(token, config)
        version_1 = row["version"]
        assert version_1 == version_0 + 1, (version_0, version_1)
        assert cloud_counts(row["projects"]) == (3, 3, 3)

        # Phase 1: same-page offline operations and same-page online recovery.
        stage = "phase1 offline"
        phase["value"] = "phase1-offline"
        context.set_offline(True)
        page.evaluate("window.dispatchEvent(new Event('offline'))")
        modify_project_title(page, p1_title, p1_mod1)
        delete_project(page, p2_title)
        create_project(page, p4_title)
        open_project_list(page)
        local_titles = set(project_titles(page))
        assert local_titles == {p1_mod1, p3_title, p4_title}, local_titles
        row = fetch_cloud_row(token, config)
        assert row["version"] == version_1, "offline edits must not change cloud version"
        assert len(saved_events("phase1-offline")) == 0, rpc_events
        assert len(conflict_events("phase1-offline")) == 0, rpc_events

        stage = "phase1 recover"
        phase["value"] = "phase1-recover"
        context.set_offline(False)
        page.evaluate("window.dispatchEvent(new Event('online'))")
        wait_synced(page, timeout=30000)
        wait_until(lambda: len(saved_events("phase1-recover")) == 1, 15, "phase1 recovery RPC")
        row = fetch_cloud_row(token, config)
        version_2 = row["version"]
        assert version_2 == version_1 + 1, (version_1, version_2)
        assert cloud_counts(row["projects"]) == (3, 3, 2)
        assert cloud_titles(row["projects"]) == {p1_mod1, p3_title, p4_title}
        assert len(conflict_events("phase1-recover")) == 0

        # Phase 2: offline operations, close the page, reopen and recover draft.
        stage = "phase2 offline"
        phase["value"] = "phase2-offline"
        context.set_offline(True)
        page.evaluate("window.dispatchEvent(new Event('offline'))")
        modify_project_title(page, p1_mod1, p1_mod2)
        delete_project(page, p3_title)
        create_project(page, p5_title)
        open_project_list(page)
        local_titles = set(project_titles(page))
        assert local_titles == {p1_mod2, p4_title, p5_title}, local_titles
        row = fetch_cloud_row(token, config)
        assert row["version"] == version_2
        assert len(saved_events("phase2-offline")) == 0, rpc_events
        assert len(conflict_events("phase2-offline")) == 0, rpc_events

        page.close()
        context.set_offline(False)
        phase["value"] = "phase2-recover"
        page = context.new_page()
        install_rpc_recorder(page, "page2", phase, rpc_events)
        page.goto(app_url, wait_until="domcontentloaded")
        wait_app(page)
        wait_synced(page, timeout=30000)
        wait_until(lambda: len(saved_events("phase2-recover")) == 1, 15, "phase2 recovery RPC")
        row = fetch_cloud_row(token, config)
        version_3 = row["version"]
        assert version_3 == version_2 + 1, (version_2, version_3)
        assert cloud_counts(row["projects"]) == (3, 3, 1)
        assert cloud_titles(row["projects"]) == {p1_mod2, p4_title, p5_title}
        assert len(conflict_events("phase2-recover")) == 0

        # Phase 3: recovery upload fails once, then the app retries successfully.
        stage = "phase3 offline"
        phase["value"] = "phase3-offline"
        context.set_offline(True)
        page.evaluate("window.dispatchEvent(new Event('offline'))")
        modify_project_title(page, p1_mod2, p1_mod3)
        row = fetch_cloud_row(token, config)
        assert row["version"] == version_3
        assert len(saved_events("phase3-offline")) == 0, rpc_events

        def fail_first_upload(route, request):
            if failed_uploads["count"] == 0:
                failed_uploads["count"] += 1
                try:
                    payload = json.loads(request.post_data or "null")
                    base = payload.get("p_base_version") if isinstance(payload, dict) else None
                except Exception:
                    base = None
                failed_uploads["event"].append({
                    "phase": phase["value"],
                    "page": "phase3",
                    "network": "http-503",
                    "base": base,
                })
                route.fulfill(
                    status=503,
                    content_type="application/json",
                    body=json.dumps({"message": "test upload failure"}),
                )
            else:
                route.continue_()

        page.route("**/rest/v1/rpc/save_user_projects", fail_first_upload)
        phase["value"] = "phase3-recover"
        context.set_offline(False)
        page.evaluate("window.dispatchEvent(new Event('online'))")
        wait_synced(page, timeout=40000)
        wait_until(lambda: len(saved_events("phase3-recover")) == 1, 20, "phase3 retry RPC")
        page.unroute("**/rest/v1/rpc/save_user_projects", fail_first_upload)
        assert failed_uploads["count"] == 1, failed_uploads
        row = fetch_cloud_row(token, config)
        version_4 = row["version"]
        assert version_4 == version_3 + 1, (version_3, version_4)
        assert cloud_counts(row["projects"]) == (3, 3, 1)
        assert cloud_titles(row["projects"]) == {p1_mod3, p4_title, p5_title}
        assert len(conflict_events()) == 0

        # Exact content and meta checks.
        stage = "final verification"
        work = [project for project in row["projects"] if project.get("id") != ACTIVE_POMODORO_META_ID]
        by_title = {project["title"]: project for project in work}
        assert set(by_title) == {p1_mod3, p4_title, p5_title}
        assert len(by_title[p1_mod3]["stages"]) == 1
        assert len(by_title[p1_mod3]["stages"][0]["tasks"]) == 1
        assert by_title[p1_mod3]["stages"][0]["tasks"][0]["title"] == "离线任务"
        assert len(by_title[p4_title]["stages"]) == 1
        assert by_title[p4_title]["stages"][0]["tasks"] == []
        assert len(by_title[p5_title]["stages"]) == 1
        assert by_title[p5_title]["stages"][0]["tasks"] == []
        final_meta = meta_of(row["projects"])
        assert not final_meta.get("activePomodoro")
        assert not final_meta.get("activeTimer")
        assert meta_counts(final_meta) == baseline_meta_counts, (baseline_meta_counts, meta_counts(final_meta))
        assert len(saved_events("import")) == 1
        assert len(saved_events("phase1-recover")) == 1
        assert len(saved_events("phase2-recover")) == 1
        assert len(saved_events("phase3-recover")) == 1
        assert len(saved_events("final-refresh")) == 0
        assert len(saved_events("final-login")) == 0
        assert sum(len(saved_events(name)) for name in ("setup", "import", "phase1-offline",
               "phase1-recover", "phase2-offline", "phase2-recover", "phase3-offline",
               "phase3-recover", "final-refresh", "final-login")) == 4
        assert failed_uploads["count"] == 1

        phase["value"] = "final-refresh"
        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        wait_synced(page)
        assert set(project_titles(page)) == {p1_mod3, p4_title, p5_title}
        assert page.get_by_text("检测到同步冲突").count() == 0

        # A fresh context must not generate another business write.
        context2, page2 = new_page(browser, errors, [])
        contexts.append(context2)
        phase["value"] = "final-login"
        install_rpc_recorder(page2, "final", phase, rpc_events)
        page2.goto(app_url, wait_until="domcontentloaded")
        wait_app(page2)
        login(page2, PRIMARY_EMAIL, PRIMARY_PASSWORD)
        wait_synced(page2)
        wait_until(lambda: len(saved_events("final-login")) == 0, 5, "final login no write")
        row = fetch_cloud_row(token, config)
        assert row["version"] == version_4
        assert set(project_titles(page2)) == {p1_mod3, p4_title, p5_title}
        page2.reload(wait_until="domcontentloaded")
        wait_app(page2)
        wait_synced(page2)
        assert set(project_titles(page2)) == {p1_mod3, p4_title, p5_title}
        assert page2.get_by_text("检测到同步冲突").count() == 0
        assert not errors, errors
        print("PASS real offline create/modify/delete survives recovery with exact RPC/version checks")
    except Exception:
        print("OFFLINE_FAILURE_STAGE", stage)
        print("OFFLINE_RPC_EVENTS", rpc_events)
        print("OFFLINE_FAILED_UPLOADS", failed_uploads["event"])
        try:
            row = fetch_cloud_row(token, config)
            print("OFFLINE_FAILURE_VERSION", row["version"])
            print("OFFLINE_FAILURE_COUNTS", cloud_counts(row["projects"]))
            failure_meta = meta_of(row["projects"])
            print("OFFLINE_FAILURE_ACTIVE", {
                "pomodoro": bool(failure_meta.get("activePomodoro")),
                "timer": bool(failure_meta.get("activeTimer")),
            })
            print("OFFLINE_FAILURE_META", meta_counts(failure_meta))
        except Exception as error:
            print("OFFLINE_FAILURE_READ_ERROR", type(error).__name__)
        raise
    finally:
        for context in contexts:
            try:
                context.close()
            except Exception:
                pass



def test_reopen_session_only(browser, app_url, tmp_dir):
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    try:
        page.goto(app_url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, PRIMARY_EMAIL, PRIMARY_PASSWORD)
        wait_ready(page)
        page.close()
        page = context.new_page()
        page.goto(app_url, wait_until="domcontentloaded")
        wait_app(page)
        wait_ready(page)
    finally:
        context.close()



def test_empty_cloud_array_real(browser, app_url, tmp_dir):
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    try:
        page.goto(app_url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, PRIMARY_EMAIL, PRIMARY_PASSWORD)
        wait_ready(page)
        import_projects(page, [], tmp_dir)
        wait_synced(page)
        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        wait_synced(page)
        page.locator('.sidebar .nav-item[data-nav="项目"]').first.click()
        page.wait_for_selector(".project-list-toolbar", timeout=10000)
        assert page.locator(".project-list-grid .project-card").count() == 0, "empty cloud array must stay empty"
        assert page.get_by_text("没有匹配的项目").count() >= 1
        assert not errors, errors
        print("PASS real empty cloud array is honored")
    finally:
        context.close()



def stored_plan_meta(page):
    data = page.evaluate("JSON.parse(localStorage.getItem('planflow-v1-projects') || '[]')")
    for project in data:
        if project.get("id") == "__planflow_meta__":
            return project.get("planflowMeta") or {}
    return {}


def open_checkin(page):
    page.get_by_role("button", name="常驻打卡").first.click()
    page.wait_for_selector("text=DAILY CHECK-IN", timeout=10000)


def test_review_meta_sync_real(browser, app_url, tmp_dir):
    marker = unique_title("云端复盘")
    errors_1, errors_2 = [], []
    ctx_1, page_1 = new_page(browser, errors_1, [])
    ctx_2, page_2 = new_page(browser, errors_2, [])
    try:
        page_1.goto(app_url, wait_until="domcontentloaded")
        wait_app(page_1)
        login(page_1, PRIMARY_EMAIL, PRIMARY_PASSWORD)
        wait_synced(page_1)
        page_2.goto(app_url, wait_until="domcontentloaded")
        wait_app(page_2)
        login(page_2, PRIMARY_EMAIL, PRIMARY_PASSWORD)
        wait_synced(page_2)
        page_1.get_by_role("button", name="复盘统计").first.click()
        page_2.get_by_role("button", name="复盘统计").first.click()
        page_1.wait_for_selector(".review-form", timeout=10000)
        page_2.wait_for_selector(".review-form", timeout=10000)

        page_1.locator(".review-form textarea").first.fill(marker)
        page_1.get_by_role("button", name="保存本周复盘").click()
        wait_synced(page_1, timeout=25000)
        page_2.get_by_role("button", name="复盘历史").first.click()
        page_2.wait_for_selector(f".review-history-list:has-text('{marker}')", timeout=25000)
        page_2.reload(wait_until="domcontentloaded")
        wait_app(page_2)
        wait_synced(page_2)
        page_2.get_by_role("button", name="复盘历史").first.click()
        page_2.wait_for_selector(f".review-history-list:has-text('{marker}')", timeout=15000)
        assert not errors_1 and not errors_2, (errors_1, errors_2)
        print("PASS real review history syncs through the reserved meta record and Realtime")
    finally:
        ctx_1.close()
        ctx_2.close()



def test_checkin_meta_sync_real(browser, app_url, tmp_dir):
    marker = unique_title("云端打卡")
    errors_1, errors_2 = [], []
    ctx_1, page_1 = new_page(browser, errors_1, [])
    ctx_2, page_2 = new_page(browser, errors_2, [])
    try:
        page_1.goto(app_url, wait_until="domcontentloaded")
        wait_app(page_1)
        login(page_1, PRIMARY_EMAIL, PRIMARY_PASSWORD)
        wait_synced(page_1)
        page_2.goto(app_url, wait_until="domcontentloaded")
        wait_app(page_2)
        login(page_2, PRIMARY_EMAIL, PRIMARY_PASSWORD)
        wait_synced(page_2)
        open_checkin(page_1)
        page_1.locator(".page-actions").get_by_role("button", name="新建常驻任务").click()
        page_1.wait_for_selector(".checkin-form", timeout=10000)
        page_1.locator(".checkin-form input").first.fill(marker)
        page_1.get_by_role("button", name="创建任务").click()
        wait_synced(page_1, timeout=25000)

        page_2.reload(wait_until="domcontentloaded")
        wait_app(page_2)
        wait_synced(page_2)
        open_checkin(page_2)
        page_2.wait_for_selector(f".checkin-card:has-text('{marker}')", timeout=25000)
        card_2 = page_2.locator(".checkin-card", has_text=marker)
        card_2.locator(".primary-btn").click()
        wait_synced(page_2, timeout=25000)
        page_1.reload(wait_until="domcontentloaded")
        wait_app(page_1)
        wait_synced(page_1)
        open_checkin(page_1)
        page_1.locator(".checkin-card", has_text=marker).locator(".primary-btn").click()
        wait_synced(page_1, timeout=25000)

        page_2.reload(wait_until="domcontentloaded")
        wait_app(page_2)
        wait_synced(page_2)
        open_checkin(page_2)
        page_2.wait_for_selector(f".checkin-card:has-text('{marker}')", timeout=25000)
        assert page_2.locator(".checkin-card", has_text=marker).locator(".checkin-count-number").inner_text() == "2"

        open_checkin(page_2)
        page_2.locator(".checkin-card", has_text=marker).locator(".checkin-menu-btn").click()
        page_2.locator(".checkin-menu").get_by_role("button", name="记录详情", exact=True).click()
        page_2.wait_for_selector(".checkin-detail", timeout=10000)
        page_2.locator(".checkin-detail").get_by_role("button", name="编辑任务").click()
        page_2.wait_for_selector(".checkin-form", timeout=10000)
        page_2.locator(".checkin-form input").first.fill(marker + "-改")
        page_2.get_by_role("button", name="保存修改").click()
        wait_synced(page_2, timeout=25000)
        page_1.reload(wait_until="domcontentloaded")
        wait_app(page_1)
        wait_synced(page_1)
        open_checkin(page_1)
        page_1.wait_for_selector(f".checkin-card:has-text('{marker}-改')", timeout=25000)

        page_1.locator(".checkin-card", has_text=marker + "-改").locator(".checkin-menu-btn").click()
        page_1.locator(".checkin-menu").get_by_role("button", name="记录详情", exact=True).click()
        page_1.wait_for_selector(".checkin-detail", timeout=10000)
        page_1.locator(".checkin-detail").get_by_role("button", name="删除任务").click()
        page_1.locator(".modal").get_by_role("button", name="删除常驻任务").click()
        wait_synced(page_1, timeout=25000)
        page_2.reload(wait_until="domcontentloaded")
        wait_app(page_2)
        wait_synced(page_2)
        open_checkin(page_2)
        page_2.wait_for_timeout(600)
        assert page_2.locator(f".checkin-card:has-text('{marker}-改')").count() == 0
        assert not errors_1 and not errors_2, (errors_1, errors_2)
        print("PASS real check-in tasks and multiple records sync, edit and delete through meta")
    finally:
        ctx_1.close()
        ctx_2.close()


def real_two_task_project(pid, title):
    project = valid_project(pid, title, "云端任务一")
    second = json.loads(json.dumps(project["stages"][0]["tasks"][0]))
    second["id"] = pid + "-t2"
    second["title"] = "云端任务二"
    project["stages"][0]["tasks"].append(second)
    return project


def open_task_by_index(page, index):
    open_project(page)
    if page.locator(".stage-task .task-status-icon").count() == 0:
        page.locator(".stage-toggle").first.click()
    page.wait_for_selector(".stage-task .task-status-icon", timeout=10000)
    page.locator(".stage-task-main").nth(index).click()
    page.wait_for_selector(".task-drawer", timeout=10000)


def add_subtask_real(page, title, parent=None):
    if parent:
        page.get_by_role("button", name=f"为 {parent} 添加子项").click()
        form = page.locator(".nested-child", has=page.locator(f'input[aria-label="为 {parent} 添加子项标题"]'))
        form.locator("input").fill(title)
        form.get_by_role("button", name="添加").click()
    else:
        form = page.locator(".add-subtask-form").first
        form.locator("input[name=subtask]").fill(title)
        form.get_by_role("button", name="添加").click()
    page.wait_for_timeout(200)


def test_timer_nested_note_cloud_real(browser, app_url, tmp_dir):
    marker = unique_title("云端计时清单")
    project = real_two_task_project("real-timer", marker)
    errors_1, errors_2 = [], []
    ctx_1, page_1 = new_page(browser, errors_1, [])
    ctx_2, page_2 = new_page(browser, errors_2, [])
    try:
        page_1.goto(app_url, wait_until="domcontentloaded")
        wait_app(page_1)
        login(page_1, PRIMARY_EMAIL, PRIMARY_PASSWORD)
        wait_synced(page_1)
        import_projects(page_1, [project], tmp_dir)
        wait_synced(page_1)

        page_2.goto(app_url, wait_until="domcontentloaded")
        wait_app(page_2)
        login(page_2, PRIMARY_EMAIL, PRIMARY_PASSWORD)
        wait_synced(page_2)

        open_task_by_index(page_1, 0)
        page_1.get_by_role("button", name="开始计时").click()
        page_1.wait_for_selector(".focus-center", timeout=10000)
        page_1.locator(".modal [data-modal-close]").click()
        wait_synced(page_1, timeout=25000)

        page_2.reload(wait_until="domcontentloaded")
        wait_app(page_2)
        wait_synced(page_2)
        page_2.wait_for_selector(".focus-btn.active", timeout=20000)
        open_project(page_2)
        if page_2.locator(".stage-task .task-status-icon").count() == 0:
            page_2.locator(".stage-toggle").first.click()
        page_2.locator(".stage-task-main").nth(1).click()
        page_2.wait_for_selector(".task-drawer", timeout=10000)
        page_2.get_by_role("button", name="开始计时").click()
        page_2.wait_for_selector(".toast:has-text('已有计时器')", timeout=5000)
        page_2.locator('.task-drawer button[aria-label="关闭任务详情"]').click()
        page_2.locator(".focus-btn").click()
        page_2.wait_for_selector(".focus-center", timeout=10000)
        page_2.wait_for_timeout(2100)
        page_2.get_by_role("button", name="结束并保存").click()
        wait_synced(page_2, timeout=25000)

        page_1.reload(wait_until="domcontentloaded")
        wait_app(page_1)
        wait_synced(page_1)
        open_task_by_index(page_1, 0)
        actual_tag = page_1.locator(".task-drawer .tag-muted", has_text="实际").inner_text()
        assert "实际 0h" not in actual_tag and "实际 0.000h" not in actual_tag, actual_tag

        add_subtask_real(page_1, "云端一级")
        add_subtask_real(page_1, "云端二级", "云端一级")
        add_subtask_real(page_1, "云端三级", "云端二级")
        page_1.locator("#note-input").fill("云端执行记录")
        page_1.get_by_role("button", name="添加记录").click()
        page_1.get_by_role("button", name="编辑执行记录").click()
        page_1.locator('textarea[aria-label="执行记录内容"]').fill("云端执行记录-改")
        page_1.get_by_role("button", name="保存修改").click()
        wait_synced(page_1, timeout=25000)

        page_2.reload(wait_until="domcontentloaded")
        wait_app(page_2)
        wait_synced(page_2)
        open_task_by_index(page_2, 0)
        page_2.wait_for_selector(".subtask-row:has-text('云端三级')", timeout=15000)
        assert "云端执行记录-改" in page_2.locator(".note-item").first.inner_text()

        page_1.locator('.task-drawer button[aria-label="关闭任务详情"]').click()
        source = page_1.locator(".stage-task").nth(1)
        target = page_1.locator(".stage-task").first
        source.locator(".task-drag").drag_to(target, target_position={"x": 120, "y": 5})
        wait_synced(page_1, timeout=25000)

        page_2.reload(wait_until="domcontentloaded")
        wait_app(page_2)
        wait_synced(page_2)
        open_project(page_2)
        if page_2.locator(".stage-task .task-status-icon").count() == 0:
            page_2.locator(".stage-toggle").first.click()
        first_title = page_2.locator(".stage-task-main b").first.inner_text()
        assert first_title == "云端任务二", first_title

        page_1.locator(".project-more-btn").click()
        page_1.locator(".project-menu").get_by_role("button", name="归档项目", exact=True).click()
        page_1.locator(".modal").get_by_role("button", name="归档项目", exact=True).click()
        wait_synced(page_1, timeout=25000)
        page_2.reload(wait_until="domcontentloaded")
        wait_app(page_2)
        wait_synced(page_2)
        assert marker not in project_titles(page_2)
        page_2.locator('select[aria-label="归档筛选"]').select_option("archived")
        assert marker in page_2.locator(".project-list-grid").inner_text()

        page_1.get_by_role("button", name="恢复归档", exact=True).click()
        page_1.locator(".modal").get_by_role("button", name="恢复归档", exact=True).click()
        wait_synced(page_1, timeout=25000)
        page_2.reload(wait_until="domcontentloaded")
        wait_app(page_2)
        wait_synced(page_2)
        assert marker in project_titles(page_2)
        assert not errors_1 and not errors_2, (errors_1, errors_2)
        print("PASS real multi-tab timer consistency plus nested checklist/note sync")
    finally:
        ctx_1.close()
        ctx_2.close()


def main():
    try:
        account, selected = parse_args(sys.argv[1:])
    except RuntimeError as error:
        print(f"ERROR: {error}")
        return 2
    if account is None:
        return 0

    tests = {
        "isolation": test_two_accounts_are_isolated,
        "realtime": test_realtime_cross_context_update,
        "realtime-disconnect": test_realtime_disconnect_recovery,
        "realtime-subscribe-failure": test_realtime_subscribe_failure_recovery,
        "realtime-first-insert": test_realtime_first_insert,
        "realtime-bc-isolation": test_realtime_bc_isolation,
        "realtime-bc-switch": test_realtime_bc_switch,
        "realtime-pending-conflict": test_realtime_pending_conflict_real,
        "realtime-concurrent-conflict": test_realtime_concurrent_conflict_real,
        "conflict": test_same_project_conflict_keep_both_real,
        "offline": test_offline_draft_recovers_after_reload_real,
        "reopen": test_reopen_session_only,
        "empty": test_empty_cloud_array_real,
        "reviews": test_review_meta_sync_real,
        "checkin": test_checkin_meta_sync_real,
        "timer": test_timer_nested_note_cloud_real,
    }
    try:
        config = require_env()
        configure_account(account, config)
        require_write_gate(config, selected, account)
        preflight_accounts = []
        used_accounts = set()
        if account == "BC":
            used_accounts.update({"B", "C"})
        else:
            for name in selected:
                if name == "isolation":
                    used_accounts.update({"A", "B"})
                else:
                    used_accounts.add(account)
        account_values = {
            "A": (config["email_a"], config["password_a"]),
            "B": (config["email_b"], config["password_b"]),
            "C": (config.get("email_c", ""), config.get("password_c", "")),
            "D": (config.get("email_d", ""), config.get("password_d", "")),
        }
        for label in ("A", "B", "C", "D"):
            if label in used_accounts:
                email, password = account_values[label]
                preflight_accounts.append((f"Account {label}", email, password))
        for label, email, password in preflight_accounts:
            check_no_active_work_state(email, password, config, label)
    except RuntimeError as error:
        print(f"ERROR: {error}")
        return 2

    tmp_dir = Path(tempfile.mkdtemp(prefix="planflow-real-"))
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
                for name in selected:
                    tests[name](browser, app_url, tmp_dir)
            finally:
                browser.close()
        print("ALL REAL SUPABASE E2E TESTS PASSED")
        return 0
    finally:
        if proc:
            stop_process(proc)
        import shutil
        shutil.rmtree(tmp_dir, ignore_errors=True)


if __name__ == "__main__":
    raise SystemExit(main())
