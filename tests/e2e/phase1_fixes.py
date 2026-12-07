"""Phase 1 regression tests for PlanFlow (B1-B5).

Requires Python Playwright and a Chrome installation:
    pip install playwright
    python -m playwright install chromium   # or use an installed Chrome

Run from the repository root:
    python tests/e2e/phase1_fixes.py
"""

import json
import os
import shutil
import socket
import subprocess
import tempfile
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]


# ---------------------------------------------------------------------------
# Mock Supabase server
# ---------------------------------------------------------------------------

def valid_project(pid: str, title: str, task_title: str = "示例任务") -> dict:
    return {
        "id": pid,
        "title": title,
        "description": "测试数据",
        "category": "测试",
        "color": "#6d75df",
        "priority": "medium",
        "status": "active",
        "startDate": "2026-12-01",
        "endDate": "2026-12-31",
        "stages": [{
            "id": pid + "-s1",
            "title": "阶段一",
            "description": "",
            "startDate": "2026-12-01",
            "endDate": "2026-12-31",
            "tasks": [{
                "id": pid + "-t1",
                "title": task_title,
                "description": "",
                "status": "todo",
                "priority": "medium",
                "startDate": "2026-12-01",
                "dueDate": "2026-12-31",
                "estimatedHours": 1,
                "completionCriteria": "",
                "steps": [],
                "cautions": [],
                "subtasks": [],
                "notes": [],
                "resources": [],
            }],
        }],
    }


def repaired_project(pid: str, title: str) -> dict:
    project = valid_project(pid, title)
    project["priority"] = "urgent"  # normalize() must repair this to medium
    return project


def sync_task(tid: str, title: str, subtasks: list | None = None) -> dict:
    return {
        "id": tid,
        "title": title,
        "description": "",
        "status": "todo",
        "priority": "medium",
        "startDate": "2026-12-01",
        "dueDate": "2026-12-31",
        "estimatedHours": 1,
        "completionCriteria": "",
        "steps": [],
        "cautions": [],
        "subtasks": subtasks or [],
        "notes": [],
        "resources": [],
    }


def sync_fixture() -> list:
    """Two projects / three stages / five tasks with subtasks, for data-loss checks."""
    base = valid_project("sync-base", "同步基线项目")
    base["stages"][0]["tasks"] = [
        sync_task("sync-base-t1", "第一任务"),
        sync_task("sync-base-t2", "第二任务"),
    ]
    base["stages"].append({
        "id": "sync-base-s2",
        "title": "阶段二",
        "description": "",
        "startDate": "2026-12-01",
        "endDate": "2026-12-31",
        "tasks": [
            sync_task("sync-base-t3", "第三任务", [
                {"id": "sync-base-sub1", "title": "子任务一", "done": False},
                {"id": "sync-base-sub2", "title": "子任务二", "done": False},
            ]),
            sync_task("sync-base-t4", "第四任务"),
        ],
    })
    extra = valid_project("sync-extra", "同步附属项目")
    extra["stages"][0]["tasks"] = [sync_task("sync-extra-t1", "附属任务")]
    return [base, extra]


def count_projects(projects: list) -> tuple:
    return (
        len(projects),
        sum(len(project.get("stages", [])) for project in projects),
        sum(len(stage.get("tasks", [])) for project in projects for stage in project.get("stages", [])),
    )


STATE = {
    "get_delay": 0.0,
    "post_delay": 0.0,
    "post_commit_delay": 0.0,
    "post_fail": 0,
    "posts": [],
    "successful": 0,
    "data": {},
    "versions": {},
    "missing_rows": set(),
}


def reset_state() -> None:
    STATE["get_delay"] = 0.0
    STATE["post_delay"] = 0.0
    STATE["post_commit_delay"] = 0.0
    STATE["post_fail"] = 0
    STATE["posts"] = []
    STATE["successful"] = 0
    STATE["versions"] = {}
    STATE["missing_rows"] = set()


def row_version(uid: str) -> int:
    return STATE["versions"].get(uid, 0)


def updated_at() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def user_obj(uid: str) -> dict:
    return {
        "id": uid,
        "aud": "authenticated",
        "role": "authenticated",
        "email": f"{uid}@test.com",
        "email_confirmed_at": "2026-12-01T00:00:00Z",
        "phone": "",
        "confirmed_at": "2026-12-01T00:00:00Z",
        "last_sign_in_at": "2026-12-01T00:00:00Z",
        "app_metadata": {"provider": "email", "providers": ["email"]},
        "user_metadata": {},
        "identities": [],
        "created_at": "2026-12-01T00:00:00Z",
        "updated_at": "2026-12-01T00:00:00Z",
    }


class QuietServer(ThreadingHTTPServer):
    daemon_threads = True

    def handle_error(self, request, client_address):
        pass


class MockHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *args):
        pass

    def _headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET,POST,PATCH,DELETE,OPTIONS,HEAD")
        self.send_header(
            "Access-Control-Allow-Headers",
            "authorization,apikey,content-type,accept,accept-profile,content-profile,prefer,x-client-info,x-supabase-api-version,range",
        )
        self.send_header("Access-Control-Expose-Headers", "content-range,content-profile")
        self.send_header("Access-Control-Max-Age", "86400")

    def _send(self, code, payload=None):
        body = b"" if payload is None else json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self._headers()
        if body:
            self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if body:
            self.wfile.write(body)

    def _uid(self):
        auth = self.headers.get("Authorization", "")
        token = auth.split()[-1] if auth else ""
        if token.startswith("token-"):
            uid = token[len("token-"):]
            if uid:
                return uid
        return next(iter(STATE["data"]), "u1")

    def _send_null(self):
        body = b"null"
        self.send_response(200)
        self._headers()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self._send(204)

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == "/auth/v1/user":
            self._send(200, user_obj(self._uid()))
            return
        if path.startswith("/rest/v1/user_projects"):
            time.sleep(STATE["get_delay"])
            uid = self._uid()
            if uid in STATE["missing_rows"]:
                self._send_null()
                return
            self._send(200, {
                "projects": STATE["data"].get(uid, []),
                "version": row_version(uid),
                "updated_at": updated_at(),
            })
            return
        if path.startswith("/realtime/"):
            self._send(404, {"message": "no realtime in mock"})
            return
        self._send(200, {})

    def do_POST(self):
        path = urlsplit(self.path).path
        length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(length) if length else b""
        try:
            body = json.loads(raw.decode("utf-8")) if raw else {}
        except Exception:
            body = {}
        if path.startswith("/auth/v1/token"):
            email = str(body.get("email", ""))
            uid = email.split("@", 1)[0] or "u1"
            self._send(200, {
                "access_token": f"token-{uid}",
                "token_type": "bearer",
                "expires_in": 3600,
                "expires_at": int(time.time()) + 3600,
                "refresh_token": "refresh",
                "user": user_obj(uid),
            })
            return
        if path.startswith("/auth/v1/logout"):
            self._send(204)
            return
        if path.startswith("/auth/v1/signup"):
            # Product has no public signup; accounts are pre-created by an admin.
            self._send(403, {"message": "public signup is disabled"})
            return
        if path.startswith("/rest/v1/rpc/save_user_projects"):
            uid = self._uid()
            projects = body.get("p_projects")
            base = body.get("p_base_version")
            STATE["posts"].append({"uid": uid, "projects": projects, "base": base})
            if STATE["post_fail"] > 0:
                STATE["post_fail"] -= 1
                self._send(500, {"message": "mock upsert failure", "code": "mock500"})
                return
            time.sleep(STATE["post_delay"])
            current = row_version(uid)
            if not isinstance(projects, list):
                self._send(400, {"message": "projects must be a JSON array", "code": "22023"})
                return
            if base != current:
                self._send(200, {
                    "saved": False,
                    "projects": STATE["data"].get(uid, []),
                    "version": current,
                    "updated_at": updated_at(),
                })
                return
            STATE["data"][uid] = projects
            STATE["versions"][uid] = current + 1
            STATE["successful"] += 1
            # Test-only: simulate a committed write whose response is lost or
            # delayed past the client's write timeout.
            time.sleep(STATE["post_commit_delay"])
            self._send(200, {
                "saved": True,
                "projects": projects,
                "version": current + 1,
                "updated_at": updated_at(),
            })
            return
        if path.startswith("/rest/v1/user_projects"):
            uid = self._uid()
            STATE["posts"].append({"uid": uid, "projects": body.get("projects")})
            if STATE["post_fail"] > 0:
                STATE["post_fail"] -= 1
                self._send(500, {"message": "mock upsert failure", "code": "mock500"})
                return
            time.sleep(STATE["post_delay"])
            if isinstance(body.get("projects"), list):
                STATE["data"][uid] = body["projects"]
            STATE["successful"] += 1
            self._send(201, {})
            return
        self._send(200, {})


# ---------------------------------------------------------------------------
# Development server helpers
# ---------------------------------------------------------------------------

def free_port() -> int:
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    sock.close()
    return port


def wait_url(url: str, timeout: float = 30.0) -> None:
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=1) as response:
                if response.status < 500:
                    return
        except Exception:
            time.sleep(0.2)
    raise RuntimeError(f"server did not start: {url}")


def start_vite(port: int, env_extra: dict | None = None) -> subprocess.Popen:
    node = shutil.which("node") or "node"
    vite = ROOT / "node_modules" / "vite" / "bin" / "vite.js"
    env = os.environ.copy()
    env["VITE_SUPABASE_URL"] = ""
    env["VITE_SUPABASE_ANON_KEY"] = ""
    env["VITE_SUPABASE_PUBLISHABLE_KEY"] = ""
    if env_extra:
        env.update(env_extra)
    proc = subprocess.Popen(
        [node, str(vite), "--port", str(port), "--strictPort"],
        cwd=str(ROOT),
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.STDOUT,
    )
    wait_url(f"http://localhost:{port}")
    return proc


def stop_process(proc: subprocess.Popen) -> None:
    if proc.poll() is not None:
        return
    if os.name == "nt":
        subprocess.run(["taskkill", "/F", "/T", "/PID", str(proc.pid)],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    else:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()


# ---------------------------------------------------------------------------
# Playwright helpers
# ---------------------------------------------------------------------------

def new_page(browser, errors, console_errors):
    context = browser.new_context(viewport={"width": 1440, "height": 900}, accept_downloads=True)
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("console", lambda message: console_errors.append(message.text) if message.type == "error" else None)
    return context, page


def wait_app(page):
    page.wait_for_selector(".app-shell", timeout=15000)


def login(page, email: str):
    page.get_by_role("button", name="登录", exact=True).first.click()
    page.wait_for_selector("text=登录 PlanFlow", timeout=8000)
    page.locator("input[type=email]").fill(email)
    page.locator("input[type=password]").fill("password1")
    page.locator(".modal").get_by_role("button", name="登录", exact=True).click()
    page.wait_for_selector("text=登录 PlanFlow", state="detached", timeout=10000)


def open_project(page):
    page.locator('.sidebar .nav-item[data-nav="项目"]').first.click()
    page.wait_for_selector(".project-list-grid .project-card", timeout=8000)
    page.locator(".project-list-grid .project-card").first.click()
    page.wait_for_selector(".stage-toggle", timeout=8000)


def expand_first_stage(page):
    if page.locator(".stage-task .task-status-icon").count() == 0:
        page.locator(".stage-toggle").first.click()
        page.wait_for_selector(".stage-task .task-status-icon", timeout=5000)


def change_first_task(page):
    open_project(page)
    expand_first_stage(page)
    page.locator(".stage-task .task-status-icon").first.click()


def import_file(path: Path):
    data = [{
        "id": "import-1",
        "title": "导入测试项目",
        "description": "导入",
        "category": "测试",
        "color": "#6d75df",
        "priority": "medium",
        "status": "active",
        "startDate": "2026-12-01",
        "endDate": "2026-12-31",
        "stages": [{
            "id": "import-s1",
            "title": "导入阶段",
            "description": "",
            "startDate": "2026-12-01",
            "endDate": "2026-12-31",
            "tasks": [],
        }],
    }]
    path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")


def seed_local_projects(page, url: str, projects: list) -> None:
    page.goto(url, wait_until="domcontentloaded")
    wait_app(page)
    page.evaluate(
        "(data) => localStorage.setItem('planflow-v1-projects', JSON.stringify(data))",
        projects,
    )
    page.reload(wait_until="domcontentloaded")
    wait_app(page)


def conflict_backup_values(page) -> list:
    return page.evaluate(
        "Object.entries(localStorage)"
        ".filter(([key]) => key.startsWith('planflow-v1-backup-conflict-'))"
        ".map(([, value]) => value)"
    )


# ---------------------------------------------------------------------------
# Tests
# ---------------------------------------------------------------------------

def test_b1_repaired_cloud_not_marked_synced(browser, cloud_url):
    reset_state()
    STATE["data"]["urep"] = [repaired_project("rep-1", "B1 修复项目")]
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    try:
        page.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, "urep@test.com")
        page.wait_for_selector(".sync-status:has-text('待同步')", timeout=10000)
        assert STATE["posts"] == [], "repaired cloud data must not be auto-uploaded or marked synced"
        page.locator(".sync-status").click()
        page.wait_for_selector(".sync-status:has-text('已同步')", timeout=10000)
        assert len(STATE["posts"]) == 1
        assert STATE["posts"][0]["projects"][0]["priority"] == "medium"
        assert not errors, errors
        print("PASS B1 repaired cloud data shows 待同步, uploads only on demand")
    finally:
        context.close()


def test_b2_backup_failure_blocks_overwrite(browser, cloud_url):
    reset_state()
    STATE["data"]["ubad"] = "not-an-array"
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    page.add_init_script("""
      window.__failBackup = true;
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key, value) {
        if (window.__failBackup && String(key).startsWith('planflow-v1-backup')) {
          throw new Error('mock backup failure');
        }
        return original.call(this, key, value);
      };
    """)
    try:
        page.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, "ubad@test.com")
        page.wait_for_selector(".sync-status:has-text('加载失败')", timeout=10000)
        change_first_task(page)
        page.wait_for_timeout(1000)
        assert STATE["posts"] == [], "cloud writes must be blocked while backup fails"
        page.evaluate("window.__failBackup = false")
        page.locator(".sync-status").click()
        page.wait_for_selector(".sync-status:has-text('已同步')", timeout=10000)
        assert len(STATE["posts"]) >= 1, "after backup succeeds, pending local edits should sync"
        assert not errors, errors
        print("PASS B2 backup failure blocks overwrite and recovers after backup")
    finally:
        context.close()


def test_b3_noop_save_does_not_stick(browser, cloud_url):
    reset_state()
    STATE["data"]["ub3"] = [valid_project("b3", "B3 项目")]
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    try:
        page.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, "ub3@test.com")
        page.wait_for_selector(".sync-status:has-text('已同步')", timeout=10000)
        open_project(page)
        expand_first_stage(page)
        STATE["post_delay"] = 4.0
        STATE["posts"].clear()
        STATE["successful"] = 0
        page.locator(".stage-task .task-status-icon").first.click()
        page.wait_for_timeout(800)
        page.get_by_role("button", name="编辑项目").click()
        page.wait_for_selector("text=编辑项目", timeout=5000)
        page.get_by_role("button", name="保存修改").click()
        page.wait_for_timeout(6500)
        label = page.locator(".sync-status").inner_text()
        assert "已同步" in label, f"no-op save left sync status as {label!r}"
        assert STATE["successful"] == 1, f"expected one successful save, got {STATE['successful']}"
        assert not errors, errors
        print("PASS B3 no-op save does not leave status stuck at 同步中")
    finally:
        STATE["post_delay"] = 0.0
        context.close()


def test_b4_signout_with_unsynced_changes(browser, cloud_url):
    reset_state()
    STATE["data"]["ub4"] = [valid_project("b4", "B4 项目")]
    errors, console_errors = [], []

    # Dismissing the warning must keep the session.
    context, page = new_page(browser, errors, console_errors)
    try:
        page.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, "ub4@test.com")
        page.wait_for_selector(".sync-status:has-text('已同步')", timeout=10000)
        open_project(page)
        expand_first_stage(page)
        STATE["post_delay"] = 5.0
        page.locator(".stage-task .task-status-icon").first.click()
        page.wait_for_timeout(150)
        page.get_by_role("button", name="退出登录").first.click()
        page.wait_for_selector(".modal:has-text('未同步到云端')", timeout=5000)
        page.get_by_role("button", name="取消", exact=True).click()
        page.wait_for_timeout(300)
        assert page.get_by_role("button", name="退出登录").count() == 1, "dismiss must keep session"
        assert not errors, errors
    finally:
        context.close()

    # Accepting must export a backup before signing out.
    reset_state()
    STATE["data"]["ub4"] = [valid_project("b4", "B4 项目")]
    context, page = new_page(browser, errors, console_errors)
    try:
        page.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, "ub4@test.com")
        page.wait_for_selector(".sync-status:has-text('已同步')", timeout=10000)
        open_project(page)
        expand_first_stage(page)
        STATE["post_delay"] = 5.0
        page.locator(".stage-task .task-status-icon").first.click()
        page.wait_for_timeout(150)
        page.get_by_role("button", name="退出登录").first.click()
        page.wait_for_selector(".modal:has-text('未同步到云端')", timeout=5000)
        with page.expect_download(timeout=10000) as download_info:
            page.get_by_role("button", name="导出并退出").click()
        download = download_info.value
        assert download.suggested_filename.startswith("planflow-before-signout-")
        page.wait_for_selector('.nav-item:has-text("登录")', timeout=10000)
        assert not errors, errors
        print("PASS B4 sign-out warns, keeps session on cancel, exports before exit")
    finally:
        STATE["post_delay"] = 0.0
        context.close()


def test_b5_local_import_save_failure_does_not_apply(browser, local_url, tmp_dir):
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    page.add_init_script("""
      window.__failMainSave = false;
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key, value) {
        if (window.__failMainSave && key === 'planflow-v1-projects') {
          throw new Error('mock main save failure');
        }
        return original.call(this, key, value);
      };
    """)
    try:
        page.goto(local_url, wait_until="domcontentloaded")
        wait_app(page)
        page.evaluate("window.__failMainSave = true")
        page.get_by_role("button", name="设置与数据").first.click()
        page.wait_for_selector(".settings-panel", timeout=5000)
        source = tmp_dir / "import.json"
        import_file(source)
        page.locator('input[type="file"]').set_input_files(str(source))
        page.wait_for_selector("text=确认导入数据", timeout=5000)
        with page.expect_download(timeout=10000):
            page.get_by_role("button", name="确认导入").click()
        page.wait_for_selector("text=导入失败", timeout=5000)
        stored = page.evaluate("localStorage.getItem('planflow-v1-projects')")
        assert "导入测试项目" not in (stored or "")
        assert page.get_by_text("确认导入数据").count() == 1, "failed local save must keep import unapplied"
        assert not errors, errors
        print("PASS B5 local import save failure does not partially apply")
    finally:
        context.close()


def test_b5_cloud_import_reports_syncing(browser, cloud_url, tmp_dir):
    reset_state()
    STATE["data"]["ub5"] = [valid_project("b5", "B5 项目")]
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    try:
        page.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, "ub5@test.com")
        page.wait_for_selector(".sync-status:has-text('已同步')", timeout=10000)
        page.get_by_role("button", name="设置与数据").first.click()
        page.wait_for_selector(".settings-panel", timeout=5000)
        source = tmp_dir / "import-cloud.json"
        import_file(source)
        page.locator('input[type="file"]').set_input_files(str(source))
        page.wait_for_selector("text=确认导入数据", timeout=5000)
        with page.expect_download(timeout=10000):
            page.get_by_role("button", name="确认导入").click()
        page.wait_for_selector("text=正在同步云端", timeout=5000)
        page.wait_for_selector(".sync-status:has-text('已同步')", timeout=10000)
        assert STATE["data"]["ub5"][0]["title"] == "导入测试项目"
        assert not errors, errors
        print("PASS B5 cloud import reports syncing and persists to cloud")
    finally:
        context.close()


def test_b5_import_blocked_when_cloud_has_error(browser, cloud_url, tmp_dir):
    reset_state()
    STATE["data"]["ub5b"] = [valid_project("b5b", "B5 阻断项目")]
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    try:
        page.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, "ub5b@test.com")
        page.wait_for_selector(".sync-status:has-text('已同步')", timeout=10000)
        STATE["post_fail"] = 1
        change_first_task(page)
        page.wait_for_selector(".sync-status:has-text('同步失败')", timeout=8000)
        page.get_by_role("button", name="设置与数据").first.click()
        page.wait_for_selector(".settings-panel", timeout=5000)
        source = tmp_dir / "import-blocked.json"
        import_file(source)
        page.locator('input[type="file"]').set_input_files(str(source))
        page.wait_for_timeout(500)
        assert page.get_by_text("确认导入数据").count() == 0, "import must be blocked while cloud sync is failing"
        assert not errors, errors
        print("PASS B5 import is blocked while cloud sync has an error")
    finally:
        context.close()


# ---------------------------------------------------------------------------
# Runner
# ---------------------------------------------------------------------------

def test_load_race_conflict(browser, cloud_url):
    reset_state()
    STATE["data"]["uconf"] = [valid_project("conf", "冲突项目")]
    STATE["get_delay"] = 2.0
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    try:
        page.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, "uconf@test.com")
        page.wait_for_selector(".sync-status:has-text('加载云端')", timeout=5000)
        open_project(page)
        expand_first_stage(page)
        page.locator(".stage-task .task-status-icon").first.click()
        page.wait_for_selector("text=检测到同步冲突", timeout=10000)
        assert STATE["posts"] == [], "must not write during cloud load"
        page.get_by_role("button", name="使用云端数据", exact=True).click()
        assert page.get_by_text("将丢弃本地未保存的修改", exact=False).count() == 1
        page.locator(".danger-btn").click()
        page.wait_for_selector("text=检测到同步冲突", state="detached", timeout=5000)
        page.wait_for_selector(".project-title-row h1", timeout=5000)
        assert "冲突项目" in page.locator(".project-title-row h1").inner_text()
        assert STATE["posts"] == []
        assert not errors, errors
        print("PASS load race: no write during load, conflict and second confirmation")
    finally:
        STATE["get_delay"] = 0.0
        context.close()


def test_account_switch(browser, cloud_url):
    reset_state()
    STATE["data"]["ua"] = [valid_project("ua", "A 项目")]
    STATE["data"]["ub"] = [valid_project("ub", "B 项目")]
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    try:
        page.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, "ua@test.com")
        page.wait_for_selector(".sync-status:has-text('已同步')", timeout=10000)
        open_project(page)
        assert "A 项目" in page.locator(".project-title-row h1").inner_text()
        page.get_by_role("button", name="退出登录").first.click()
        page.wait_for_selector('.nav-item:has-text("登录")', timeout=8000)
        login(page, "ub@test.com")
        page.wait_for_selector(".sync-status:has-text('已同步')", timeout=10000)
        open_project(page)
        assert "B 项目" in page.locator(".project-title-row h1").inner_text()
        assert not errors, errors
        print("PASS account switch loads the correct user data")
    finally:
        context.close()


def test_multiple_local_sources_open_picker_and_recover(browser, cloud_url):
    reset_state()
    STATE["data"]["umulti"] = [valid_project("multi-cloud", "云端源项目")]
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    try:
        page.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, "umulti@test.com")
        page.wait_for_selector(".sync-status:has-text('已同步')", timeout=10000)
        tab_id = page.evaluate("sessionStorage.getItem('planflow-v2-tab-id')")
        assert tab_id
        draft = {
            "schemaVersion": 1, "userId": "umulti", "baseVersion": 1, "localRev": 1,
            "savedAt": "2026-12-05T00:00:00.000Z", "writerTabId": "other-tab", "stamp": "shared-a",
            "projects": [valid_project("multi-shared", "共享草稿项目")],
        }
        emergency = {
            "schemaVersion": 1, "userId": "umulti", "baseVersion": 1, "localRev": 2,
            "savedAt": "2026-12-05T00:00:01.000Z", "writerTabId": tab_id, "stamp": "emergency-b",
            "projects": [valid_project("multi-emergency", "本标签页草稿项目")],
        }
        page.evaluate(
            """({ draft, emergency, tabId }) => {
              localStorage.setItem('planflow-v2-cloud-draft:umulti', JSON.stringify(draft));
              localStorage.setItem('planflow-v2-cloud-draft-emergency:umulti:' + tabId, JSON.stringify(emergency));
            }""",
            {"draft": draft, "emergency": emergency, "tabId": tab_id},
        )
        for _ in range(2):
            page.reload(wait_until="domcontentloaded")
            wait_app(page)
            page.wait_for_selector(".modal:has-text('发现多份未同步数据')", timeout=10000)
            assert "同步待处理" in page.locator(".sync-status").inner_text()
            page.get_by_role("button", name="稍后处理").click()
            page.wait_for_selector(".modal:has-text('发现多份未同步数据')", state="detached")
            page.locator(".sync-status").click()
            page.wait_for_selector(".modal:has-text('发现多份未同步数据')", timeout=5000)

        page.get_by_role("button", name="使用此数据").first.click()
        page.wait_for_selector(".modal:has-text('检测到同步冲突')", timeout=10000)
        page.get_by_role("button", name="使用云端数据").click()
        page.get_by_role("button", name="确认使用云端数据（丢弃本地修改）").click()
        page.wait_for_selector(".sync-status:has-text('已同步')", timeout=10000)
        page.wait_for_selector("text=云端源项目", timeout=10000)
        assert not page.locator(".modal:has-text('发现多份未同步数据')").count()
        assert not errors, errors
        print("PASS multiple local sources open picker, reopen from sync status, and recover to cloud")
    finally:
        context.close()


def test_offline_reload_uses_ack_snapshot(browser, cloud_url):
    reset_state()
    STATE["data"]["uoff"] = [valid_project("off", "离线快照项目")]
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    try:
        page.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, "uoff@test.com")
        page.wait_for_selector(".sync-status:has-text('已同步')", timeout=10000)
        assert page.evaluate("Object.keys(localStorage).some(key => key.startsWith('planflow-v2-cloud-ack:'))")
        page.route("**/rest/v1/user_projects*", lambda route: route.abort())
        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector("text=离线快照项目", timeout=10000)
        assert not errors, errors
        print("PASS offline reload shows the last acknowledged cloud snapshot")
    finally:
        context.close()


def test_retry_limit_and_single_flight(browser, cloud_url):
    reset_state()
    STATE["data"]["uret"] = [valid_project("ret", "重试项目")]
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    page.add_init_script("""
      const original = window.setTimeout;
      window.setTimeout = function(fn, ms, ...args) {
        return original(fn, typeof ms === 'number' && ms > 1000 ? ms / 10 : ms, ...args);
      };
    """)
    try:
        page.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, "uret@test.com")
        page.wait_for_selector(".sync-status:has-text('已同步')", timeout=10000)
        open_project(page)
        expand_first_stage(page)

        STATE["post_fail"] = 99
        STATE["posts"].clear()
        STATE["successful"] = 0
        page.locator(".stage-task .task-status-icon").first.click()
        page.wait_for_selector(".sync-status:has-text('同步失败')", timeout=8000)
        page.wait_for_timeout(6000)
        attempts = len(STATE["posts"])
        assert attempts == 4, f"expected initial + 3 retries, got {attempts}"
        page.wait_for_timeout(1500)
        assert len(STATE["posts"]) == attempts, "auto retry exceeded limit"
        STATE["post_fail"] = 0
        page.locator(".sync-status").click()
        page.wait_for_selector(".sync-status:has-text('已同步')", timeout=8000)
        assert STATE["successful"] == 1

        STATE["posts"].clear()
        STATE["successful"] = 0
        STATE["post_delay"] = 0.8
        page.locator(".stage-task .task-status-icon").first.click()
        page.wait_for_timeout(700)
        page.locator(".stage-task .task-status-icon").first.click()
        page.wait_for_timeout(100)
        page.locator(".stage-task .task-status-icon").first.click()
        page.wait_for_timeout(3500)
        assert STATE["successful"] == 2, f"expected 2 writes, got {STATE['successful']}"
        assert len(STATE["posts"]) == 2, f"expected 2 requests, got {len(STATE['posts'])}"
        assert not errors, errors
        print("PASS retry limit stops at 4 attempts; rapid edits are serialized")
    finally:
        STATE["post_delay"] = 0.0
        context.close()


def test_local_persistence_and_import_cancel(browser, local_url, tmp_dir):
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    try:
        page.goto(local_url, wait_until="domcontentloaded")
        wait_app(page)
        open_project(page)
        page.locator(".stage-task-main", has_text="整理复现环境说明").first.click()
        page.wait_for_selector(".task-drawer", timeout=5000)
        drawer = page.locator(".task-drawer")
        total = drawer.locator(".check-row").count()
        assert total > 0
        drawer.locator(".drawer-bottom button", has_text="标记完成").click()
        page.wait_for_timeout(300)
        assert drawer.locator(".check-row.is-done").count() == total
        drawer.locator(".drawer-bottom button", has_text="重新打开").click()
        page.wait_for_timeout(300)
        assert drawer.locator(".check-row.is-done").count() == total
        drawer.locator(".drawer-tools button").last.click()
        page.wait_for_timeout(500)

        stored = json.loads(page.evaluate("localStorage.getItem('planflow-v1-projects')"))
        thesis = next(item for item in stored if item["id"] == "demo-thesis")
        task = next(t for stage in thesis["stages"] for t in stage["tasks"] if t["title"] == "整理复现环境说明")
        assert task["status"] == "doing" and all(sub["done"] for sub in task["subtasks"])

        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        stored = json.loads(page.evaluate("localStorage.getItem('planflow-v1-projects')"))
        thesis = next(item for item in stored if item["id"] == "demo-thesis")
        task = next(t for stage in thesis["stages"] for t in stage["tasks"] if t["title"] == "整理复现环境说明")
        assert task["status"] == "doing" and all(sub["done"] for sub in task["subtasks"])

        page.get_by_role("button", name="设置与数据").first.click()
        page.wait_for_selector(".settings-panel", timeout=5000)
        before = page.evaluate("localStorage.getItem('planflow-v1-projects')")
        source = tmp_dir / "import-cancel.json"
        import_file(source)
        page.locator('input[type="file"]').set_input_files(str(source))
        page.wait_for_selector("text=确认导入数据", timeout=5000)
        page.get_by_role("button", name="取消").click()
        page.wait_for_timeout(300)
        assert page.get_by_text("确认导入数据").count() == 0
        assert page.evaluate("localStorage.getItem('planflow-v1-projects')") == before
        assert not errors, errors
        print("PASS local task persistence/reload and import cancel")
    finally:
        context.close()


def test_strictmode_single_write_and_corrupt_recovery(browser, local_url):
    errors, console_errors = [], []

    context, page = new_page(browser, errors, console_errors)
    page.add_init_script("""
      window.__planflowWrites = 0;
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key, value) {
        if (key === 'planflow-v1-projects') window.__planflowWrites++;
        return original.call(this, key, value);
      };
    """)
    try:
        page.goto(local_url, wait_until="domcontentloaded")
        wait_app(page)
        open_project(page)
        expand_first_stage(page)
        page.locator(".stage-task .task-status-icon").first.click()
        page.wait_for_timeout(1200)
        writes = page.evaluate("window.__planflowWrites")
        assert writes == 1, f"StrictMode should write once, got {writes}"
        assert not errors, errors
        print("PASS StrictMode does not duplicate local writes")
    finally:
        context.close()

    errors2, console_errors2 = [], []
    context, page = new_page(browser, errors2, console_errors2)
    try:
        page.goto(local_url, wait_until="domcontentloaded")
        wait_app(page)
        page.evaluate("localStorage.setItem('planflow-v1-projects', '{bad json')")
        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        keys = page.evaluate("Object.keys(localStorage)")
        assert any(key.startswith("planflow-v1-backup-corrupt-") for key in keys), keys
        assert page.locator(".project-card").count() >= 2
        assert not errors2, errors2
        print("PASS corrupt storage is backed up and falls back to demo")
    finally:
        context.close()


def test_r1_first_login_keep_local(browser, cloud_url):
    reset_state()
    STATE["data"]["ur1a"] = [valid_project("r1-cloud", "云端项目")]
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    try:
        seed_local_projects(page, cloud_url, [valid_project("r1-local", "本地项目")])
        login(page, "ur1a@test.com")
        page.wait_for_selector("text=检测到同步冲突", timeout=10000)
        assert STATE["posts"] == [], "must not silently upload or overwrite before choice"
        with page.expect_download(timeout=10000) as download_info:
            page.get_by_role("button", name="保留本地修改").click()
        assert "conflict-cloud" in download_info.value.suggested_filename
        page.wait_for_selector(".sync-status:has-text('已同步')", timeout=10000)
        assert STATE["posts"][-1]["projects"][0]["title"] == "本地项目"
        assert any("云端项目" in value for value in conflict_backup_values(page))
        assert not errors, errors
        print("PASS R1 first login with local data: conflict, cloud backed up, keep local")
    finally:
        context.close()


def test_r1_first_login_use_cloud(browser, cloud_url):
    reset_state()
    STATE["data"]["ur1b"] = [valid_project("r1-cloud", "云端项目")]
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    try:
        seed_local_projects(page, cloud_url, [valid_project("r1-local", "本地项目")])
        login(page, "ur1b@test.com")
        page.wait_for_selector("text=检测到同步冲突", timeout=10000)
        page.get_by_role("button", name="使用云端数据", exact=True).click()
        assert page.get_by_text("将丢弃本地未保存的修改", exact=False).count() == 1
        with page.expect_download(timeout=10000) as download_info:
            page.locator(".danger-btn").click()
        assert "conflict-local" in download_info.value.suggested_filename
        page.wait_for_selector("text=检测到同步冲突", state="detached", timeout=5000)
        open_project(page)
        assert "云端项目" in page.locator(".project-title-row h1").inner_text()
        assert STATE["posts"] == []
        assert any("本地项目" in value for value in conflict_backup_values(page))
        assert not errors, errors
        print("PASS R1 first login with local data: local backed up, use cloud")
    finally:
        context.close()


def test_r1_same_data_no_conflict(browser, cloud_url):
    reset_state()
    same = valid_project("r1-same", "相同项目")
    STATE["data"]["ur1c"] = [same]
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    try:
        seed_local_projects(page, cloud_url, [same])
        login(page, "ur1c@test.com")
        page.wait_for_selector(".sync-status:has-text('已同步')", timeout=10000)
        assert page.get_by_text("检测到同步冲突").count() == 0
        open_project(page)
        assert "相同项目" in page.locator(".project-title-row h1").inner_text()
        assert not errors, errors
        print("PASS R1 identical local/cloud data loads without conflict")
    finally:
        context.close()


def test_r1_no_cloud_record(browser, cloud_url):
    reset_state()
    STATE["data"].pop("ur1d", None)
    STATE["missing_rows"].add("ur1d")
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    try:
        seed_local_projects(page, cloud_url, [valid_project("r1-local", "本地项目")])
        login(page, "ur1d@test.com")
        page.wait_for_selector(".sync-status:has-text('待同步')", timeout=10000)
        assert page.get_by_text("检测到同步冲突").count() == 0
        open_project(page)
        assert "本地项目" in page.locator(".project-title-row h1").inner_text()
        assert STATE["posts"] == []
        assert not errors, errors
        print("PASS R1 no cloud record keeps local data without conflict")
    finally:
        context.close()


def test_r1_pristine_demo_normal_login(browser, cloud_url):
    reset_state()
    STATE["data"]["ur1e"] = [valid_project("r1-cloud", "云端项目")]
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    try:
        page.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, "ur1e@test.com")
        page.wait_for_selector(".sync-status:has-text('已同步')", timeout=10000)
        assert page.get_by_text("检测到同步冲突").count() == 0
        open_project(page)
        assert "云端项目" in page.locator(".project-title-row h1").inner_text()
        assert not errors, errors
        print("PASS R1 pristine demo keeps the normal login flow")
    finally:
        context.close()


def test_r1_restored_session_skips_conflict(browser, cloud_url):
    reset_state()
    STATE["data"]["ur1f"] = [valid_project("r1-cloud", "云端项目")]
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    try:
        seed_local_projects(page, cloud_url, [valid_project("r1-local", "本地项目")])
        login(page, "ur1f@test.com")
        page.wait_for_selector("text=检测到同步冲突", timeout=10000)
        page.get_by_role("button", name="使用云端数据", exact=True).click()
        with page.expect_download(timeout=10000):
            page.locator(".danger-btn").click()
        page.wait_for_selector("text=检测到同步冲突", state="detached", timeout=5000)
        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector(".sync-status:has-text('已同步')", timeout=10000)
        assert page.get_by_text("检测到同步冲突").count() == 0, "restored session must not re-prompt"
        open_project(page)
        assert "云端项目" in page.locator(".project-title-row h1").inner_text()
        assert not errors, errors
        print("PASS R1 restored session does not re-trigger local conflict")
    finally:
        context.close()


def test_no_false_conflict_after_normal_sync(browser, cloud_url):
    """Regression for '每次刷新都提示同步冲突' with 7 required scenarios."""
    reset_state()
    uid = "ufalse"
    STATE["data"][uid] = sync_fixture()
    STATE["versions"][uid] = 1
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)

    def open_new_page():
        fresh = context.new_page()
        fresh.on("pageerror", lambda error: errors.append(str(error)))
        fresh.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(fresh)
        return fresh

    def expect_synced_without_conflict(label):
        page.wait_for_selector(".sync-status:has-text('已同步')", timeout=20000)
        assert page.get_by_text("检测到同步冲突").count() == 0, label

    def draft_projects():
        raw = page.evaluate(f"localStorage.getItem('planflow-v2-cloud-draft:{uid}')")
        return json.loads(raw)["projects"] if raw else None

    def ack_projects():
        raw = page.evaluate(f"localStorage.getItem('planflow-v2-cloud-ack:{uid}')")
        return json.loads(raw)["projects"] if raw else None

    def open_named_project(title):
        page.locator('.sidebar .nav-item[data-nav="项目"]').first.click()
        page.wait_for_selector(".project-list-grid .project-card", timeout=8000)
        page.locator(".project-list-grid .project-card", has_text=title).first.click()
        page.wait_for_selector(".stage-toggle", timeout=8000)
        assert title in page.locator(".project-title-row h1").inner_text()

    def user_projects(projects):
        return [item for item in projects if item.get("id") != "__planflow_meta__"]

    try:
        page.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, "ufalse@test.com")
        expect_synced_without_conflict("initial sync must not conflict")
        assert page.evaluate(f"localStorage.getItem('planflow-v2-cloud-draft:{uid}')") is None, \
            "acknowledged data must not stay marked as a pending draft"

        # 1. Five consecutive refreshes after a normal sync.
        for index in range(5):
            page.reload(wait_until="domcontentloaded")
            wait_app(page)
            expect_synced_without_conflict(f"refresh {index + 1} must not conflict")

        # 2. Close the page and reopen in the same browser context.
        page.close()
        page = open_new_page()
        expect_synced_without_conflict("reopen must not conflict")
        assert count_projects(user_projects(ack_projects())) == (2, 3, 5)

        # 3. A genuinely unsynced local edit survives a refresh and is not marked synced.
        open_named_project("同步基线项目")
        expand_first_stage(page)
        STATE["post_fail"] = 99
        page.locator(".stage-task .task-status-icon").first.click()
        page.wait_for_selector(".sync-status:has-text('同步失败')", timeout=20000)
        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        assert "已同步" not in page.locator(".sync-status").inner_text(), \
            "unsynced local edits must not be reported as synced after reload"
        local_task = next(
            task
            for project in user_projects(draft_projects())
            for stage in project["stages"]
            for task in stage["tasks"]
            if task["id"] == "sync-base-t1"
        )
        assert local_task["status"] == "done", "local edit must persist across reload"
        assert STATE["data"][uid][0]["stages"][0]["tasks"][0]["status"] == "todo", \
            "cloud must not receive the blocked local edit"
        STATE["post_fail"] = 0
        page.locator(".sync-status").click()
        expect_synced_without_conflict("local edit should sync once uploads recover")
        assert STATE["data"][uid][0]["stages"][0]["tasks"][0]["status"] == "done"
        assert page.evaluate(f"localStorage.getItem('planflow-v2-cloud-draft:{uid}')") is None, \
            "the synced draft must be cleared after upload"

        # 4. A cloud-only change is recognised and applied without a false conflict.
        STATE["data"][uid][0]["title"] = "云端独立修改"
        STATE["versions"][uid] += 1
        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        expect_synced_without_conflict("cloud-only change must not conflict")
        open_named_project("云端独立修改")

        # 5. Edits on both sides still produce a real conflict.
        expand_first_stage(page)
        STATE["post_fail"] = 99
        page.locator(".stage-task .task-status-icon").nth(1).click()
        page.wait_for_selector(".sync-status:has-text('同步失败')", timeout=20000)
        STATE["data"][uid][0]["title"] = "双端冲突项目"
        STATE["data"][uid][0]["stages"][1]["tasks"][0]["title"] = "云端任务三"
        STATE["versions"][uid] += 1
        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector("text=检测到同步冲突", timeout=15000)
        assert STATE["data"][uid][0]["title"] == "双端冲突项目", \
            "conflict must not silently overwrite the cloud"
        STATE["post_fail"] = 0
        page.get_by_role("button", name="使用云端数据", exact=True).click()
        page.get_by_role("button", name="确认使用云端数据（丢弃本地修改）").click()
        expect_synced_without_conflict("resolving to cloud must settle sync")
        assert not page.locator(".modal:has-text('检测到同步冲突')").count()
        draft_keys = page.evaluate(
            "Object.keys(localStorage).filter(key => key.startsWith('planflow-v2-cloud-draft'))"
        )
        assert draft_keys == [], f"discarded drafts must be removed, got {draft_keys}"
        resolved = user_projects(ack_projects())
        assert resolved[0]["title"] == "双端冲突项目"
        assert resolved[0]["stages"][1]["tasks"][0]["title"] == "云端任务三"

        # 6. Refreshing after resolution never repeats the conflict.
        for index in range(3):
            page.reload(wait_until="domcontentloaded")
            wait_app(page)
            expect_synced_without_conflict(f"post-resolution refresh {index + 1} must not conflict")

        # 7. Projects, stages, tasks and subtasks are intact on both sides.
        local_counts = count_projects(user_projects(ack_projects()))
        cloud_counts = count_projects(STATE["data"][uid])
        assert local_counts == cloud_counts == (2, 3, 5), (local_counts, cloud_counts)
        assert STATE["data"][uid][0]["stages"][1]["tasks"][0]["subtasks"][1]["title"] == "子任务二"
        extra = next(project for project in ack_projects() if project["id"] == "sync-extra")
        assert extra["title"] == "同步附属项目"
        assert not errors, errors
        print("PASS no false conflicts across refresh/reopen; real conflicts still detected and resolved once")
    finally:
        STATE["post_fail"] = 0
        context.close()


def main():
    mock_port = free_port()
    server = QuietServer(("127.0.0.1", mock_port), MockHandler)
    threading.Thread(target=server.serve_forever, daemon=True).start()

    local_port = free_port()
    cloud_port = free_port()
    local_proc = None
    cloud_proc = None
    tmp_dir = Path(tempfile.mkdtemp(prefix="planflow-e2e-"))
    try:
        local_proc = start_vite(local_port)
        cloud_proc = start_vite(cloud_port, {
            "VITE_SUPABASE_URL": f"http://127.0.0.1:{mock_port}",
            "VITE_SUPABASE_ANON_KEY": "test-anon-key",
        })
        local_url = f"http://localhost:{local_port}"
        cloud_url = f"http://localhost:{cloud_port}"

        with sync_playwright() as playwright:
            try:
                browser = playwright.chromium.launch(channel="chrome", headless=True)
            except Exception:
                browser = playwright.chromium.launch(headless=True)
            try:
                test_b1_repaired_cloud_not_marked_synced(browser, cloud_url)
                test_b2_backup_failure_blocks_overwrite(browser, cloud_url)
                test_b3_noop_save_does_not_stick(browser, cloud_url)
                test_b4_signout_with_unsynced_changes(browser, cloud_url)
                test_b5_local_import_save_failure_does_not_apply(browser, local_url, tmp_dir)
                test_b5_cloud_import_reports_syncing(browser, cloud_url, tmp_dir)
                test_b5_import_blocked_when_cloud_has_error(browser, cloud_url, tmp_dir)
                test_load_race_conflict(browser, cloud_url)
                test_account_switch(browser, cloud_url)
                test_multiple_local_sources_open_picker_and_recover(browser, cloud_url)
                test_offline_reload_uses_ack_snapshot(browser, cloud_url)
                test_retry_limit_and_single_flight(browser, cloud_url)
                test_local_persistence_and_import_cancel(browser, local_url, tmp_dir)
                test_strictmode_single_write_and_corrupt_recovery(browser, local_url)
                test_r1_first_login_keep_local(browser, cloud_url)
                test_r1_first_login_use_cloud(browser, cloud_url)
                test_r1_same_data_no_conflict(browser, cloud_url)
                test_r1_no_cloud_record(browser, cloud_url)
                test_r1_pristine_demo_normal_login(browser, cloud_url)
                test_r1_restored_session_skips_conflict(browser, cloud_url)
                test_no_false_conflict_after_normal_sync(browser, cloud_url)
            finally:
                browser.close()
        print("ALL PHASE 1 E2E TESTS PASSED")
    finally:
        if local_proc:
            stop_process(local_proc)
        if cloud_proc:
            stop_process(cloud_proc)
        server.shutdown()
        shutil.rmtree(tmp_dir, ignore_errors=True)


if __name__ == "__main__":
    main()
