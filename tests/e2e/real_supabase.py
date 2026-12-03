"""Real Supabase end-to-end tests for PlanFlow phase 2.

Uses only the two dedicated test accounts from .env. Never prints secrets.
Run from the repository root:
    python tests/e2e/real_supabase.py
"""

import json
import os
import sys
import tempfile
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))

from phase1_fixes import (  # noqa: E402
    ROOT,
    free_port,
    new_page,
    open_project,
    start_vite,
    stop_process,
    valid_project,
    wait_app,
)

ENV_PATH = ROOT / ".env"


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


def require_env():
    missing = [name for name, value in {
        "VITE_SUPABASE_URL": URL,
        "VITE_SUPABASE_PUBLISHABLE_KEY": KEY,
        "PLANFLOW_TEST_EMAIL": EMAIL_A,
        "PLANFLOW_TEST_PASSWORD": PASSWORD_A,
        "PLANFLOW_TEST_EMAIL_2": EMAIL_B,
        "PLANFLOW_TEST_PASSWORD_2": PASSWORD_B,
    }.items() if not value]
    if missing:
        raise RuntimeError(f"missing .env values: {', '.join(missing)}")
    if EMAIL_A == EMAIL_B:
        raise RuntimeError("the two test account emails must be different")


def login(page, email, password):
    page.get_by_role("button", name="登录 / 注册").first.click()
    page.wait_for_selector("text=登录 PlanFlow", timeout=10000)
    page.locator("input[type=email]").fill(email)
    page.locator("input[type=password]").fill(password)
    page.get_by_role("button", name="登录", exact=True).click()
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


def unique_title(prefix):
    return f"{prefix}-{int(time.time() * 1000)}"


def import_projects(page, projects, tmp_dir):
    page.get_by_role("button", name="复盘统计").first.click()
    page.wait_for_selector(".settings-panel", timeout=10000)
    source = Path(tmp_dir) / f"planflow-real-{int(time.time() * 1000)}.json"
    source.write_text(json.dumps(projects, ensure_ascii=False), encoding="utf-8")
    page.locator('input[type="file"]').set_input_files(str(source))
    page.wait_for_selector("text=确认导入数据", timeout=10000)
    page.get_by_role("button", name="确认导入").click()
    page.wait_for_selector("text=确认导入数据", state="detached", timeout=10000)
    page.wait_for_selector(".toast:has-text('正在同步云端')", timeout=5000)


def project_titles(page):
    page.get_by_role("button", name="我的项目").first.click()
    page.wait_for_timeout(500)
    return page.locator(".switch-chip").all_inner_texts()


def edit_title(page, title):
    open_project(page)
    page.get_by_role("button", name="编辑项目").click()
    page.wait_for_selector("text=编辑项目", timeout=5000)
    page.locator("input[name=title]").fill(title)
    page.get_by_role("button", name="保存修改").click()


def test_two_accounts_are_isolated(browser, app_url, tmp_dir):
    marker_a = unique_title("账号A数据")
    marker_b = unique_title("账号B数据")
    errors_a, errors_b = [], []
    ctx_a, page_a = new_page(browser, errors_a, [])
    ctx_b, page_b = new_page(browser, errors_b, [])
    try:
        page_a.goto(app_url, wait_until="domcontentloaded")
        wait_app(page_a)
        login(page_a, EMAIL_A, PASSWORD_A)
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
    marker = unique_title("实时同步项目")
    errors_1, errors_2 = [], []
    ctx_1, page_1 = new_page(browser, errors_1, [])
    ctx_2, page_2 = new_page(browser, errors_2, [])
    try:
        page_1.goto(app_url, wait_until="domcontentloaded")
        wait_app(page_1)
        login(page_1, EMAIL_A, PASSWORD_A)
        wait_ready(page_1)
        import_projects(page_1, [valid_project("realtime-1", marker, "实时任务")], tmp_dir)
        wait_synced(page_1)

        page_2.goto(app_url, wait_until="domcontentloaded")
        wait_app(page_2)
        login(page_2, EMAIL_A, PASSWORD_A)
        wait_ready(page_2)
        open_project(page_2)
        page_2.wait_for_timeout(3000)

        updated = unique_title("实时更新后")
        edit_title(page_1, updated)
        wait_synced(page_1)
        page_2.wait_for_selector(f".project-title-row h1:has-text('{updated}')", timeout=20000)
        assert not errors_1 and not errors_2, (errors_1, errors_2)
        print("PASS realtime update reaches a second browser context")
    finally:
        ctx_1.close()
        ctx_2.close()


def test_same_project_conflict_keep_both_real(browser, app_url, tmp_dir):
    marker = unique_title("真实冲突项目")
    errors_1, errors_2 = [], []
    ctx_1, page_1 = new_page(browser, errors_1, [])
    ctx_2, page_2 = new_page(browser, errors_2, [])
    try:
        page_1.goto(app_url, wait_until="domcontentloaded")
        wait_app(page_1)
        login(page_1, EMAIL_A, PASSWORD_A)
        wait_ready(page_1)
        import_projects(page_1, [valid_project("real-conflict", marker, "冲突任务")], tmp_dir)
        wait_synced(page_1)

        page_2.goto(app_url, wait_until="domcontentloaded")
        wait_app(page_2)
        login(page_2, EMAIL_A, PASSWORD_A)
        wait_ready(page_2)
        page_2.wait_for_timeout(3000)

        ctx_2.set_offline(True)
        page_2.evaluate("window.dispatchEvent(new Event('offline'))")
        second_title = unique_title("离线冲突修改")
        edit_title(page_2, second_title)
        page_2.wait_for_selector(".sync-status:has-text('离线')", timeout=10000)

        first_title = unique_title("在线冲突修改")
        edit_title(page_1, first_title)
        wait_synced(page_1)
        time.sleep(1.0)

        ctx_2.set_offline(False)
        page_2.evaluate("window.dispatchEvent(new Event('online'))")
        page_2.wait_for_selector("text=检测到同步冲突", timeout=25000)
        page_2.get_by_role("button", name="保留双方", exact=True).click()
        wait_synced(page_2, timeout=25000)

        page_1.reload(wait_until="domcontentloaded")
        wait_app(page_1)
        wait_synced(page_1)
        titles = project_titles(page_1)
        assert second_title in titles, titles
        assert any(title.startswith(first_title) for title in titles), titles
        assert any("（副本" in title for title in titles), titles
        assert not errors_1 and not errors_2, (errors_1, errors_2)
        print("PASS real version conflict keeps both projects")
    finally:
        ctx_1.close()
        ctx_2.close()


def test_offline_draft_recovers_after_reload_real(browser, app_url, tmp_dir):
    marker = unique_title("离线草稿项目")
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    try:
        page.goto(app_url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, EMAIL_A, PASSWORD_A)
        wait_ready(page)
        import_projects(page, [valid_project("real-offline", marker, "离线任务")], tmp_dir)
        wait_synced(page)

        context.set_offline(True)
        page.evaluate("window.dispatchEvent(new Event('offline'))")
        updated = unique_title("离线保存后")
        edit_title(page, updated)
        page.wait_for_selector(".sync-status:has-text('离线')", timeout=10000)
        page.close()

        context.set_offline(False)
        page = context.new_page()
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(app_url, wait_until="domcontentloaded")
        wait_app(page)
        wait_synced(page, timeout=25000)
        open_project(page)
        page.wait_for_selector(f".project-title-row h1:has-text('{updated}')", timeout=15000)

        context.close()
        context, page = new_page(browser, errors, console)
        page.goto(app_url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, EMAIL_A, PASSWORD_A)
        wait_synced(page)
        open_project(page)
        assert updated in page.locator(".project-title-row h1").inner_text()
        assert not errors, errors
        print("PASS real offline draft survives reload and syncs on reconnect")
    finally:
        context.close()



def test_reopen_session_only(browser, app_url, tmp_dir):
    errors, console = [], []
    context, page = new_page(browser, errors, console)
    try:
        page.goto(app_url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, EMAIL_A, PASSWORD_A)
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
        login(page, EMAIL_B, PASSWORD_B)
        wait_ready(page)
        import_projects(page, [], tmp_dir)
        wait_synced(page)
        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        wait_synced(page)
        page.get_by_role("button", name="我的项目").first.click()
        page.wait_for_timeout(500)
        assert page.locator(".switch-chip").count() == 0, "empty cloud array must stay empty"
        assert page.get_by_text("还没有项目").count() >= 1
        assert not errors, errors
        print("PASS real empty cloud array is honored")
    finally:
        context.close()


def main():
    require_env()
    tmp_dir = Path(tempfile.mkdtemp(prefix="planflow-real-"))
    port = free_port()
    proc = None
    try:
        proc = start_vite(port, {
            "VITE_SUPABASE_URL": URL,
            "VITE_SUPABASE_PUBLISHABLE_KEY": KEY,
            "VITE_SUPABASE_ANON_KEY": KEY,
        })
        app_url = f"http://localhost:{port}"
        with sync_playwright() as playwright:
            try:
                browser = playwright.chromium.launch(channel="chrome", headless=True)
            except Exception:
                browser = playwright.chromium.launch(headless=True)
            tests = {
                "isolation": test_two_accounts_are_isolated,
                "realtime": test_realtime_cross_context_update,
                "conflict": test_same_project_conflict_keep_both_real,
                "offline": test_offline_draft_recovers_after_reload_real,
                "reopen": test_reopen_session_only,
                "empty": test_empty_cloud_array_real,
            }
            selected = sys.argv[1:] or ["isolation", "realtime", "conflict", "offline", "empty"]
            try:
                for name in selected:
                    tests[name](browser, app_url, tmp_dir)
            finally:
                browser.close()
        print("ALL REAL SUPABASE E2E TESTS PASSED")
    finally:
        if proc:
            stop_process(proc)
        import shutil
        shutil.rmtree(tmp_dir, ignore_errors=True)


if __name__ == "__main__":
    main()
