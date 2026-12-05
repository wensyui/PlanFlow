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
        login(page_1, EMAIL_A, PASSWORD_A)
        wait_synced(page_1)
        page_2.goto(app_url, wait_until="domcontentloaded")
        wait_app(page_2)
        login(page_2, EMAIL_A, PASSWORD_A)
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
        login(page_1, EMAIL_A, PASSWORD_A)
        wait_synced(page_1)
        page_2.goto(app_url, wait_until="domcontentloaded")
        wait_app(page_2)
        login(page_2, EMAIL_A, PASSWORD_A)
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
        login(page_1, EMAIL_A, PASSWORD_A)
        wait_synced(page_1)
        import_projects(page_1, [project], tmp_dir)
        wait_synced(page_1)

        page_2.goto(app_url, wait_until="domcontentloaded")
        wait_app(page_2)
        login(page_2, EMAIL_A, PASSWORD_A)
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
                "reviews": test_review_meta_sync_real,
                "checkin": test_checkin_meta_sync_real,
                "timer": test_timer_nested_note_cloud_real,
            }
            selected = sys.argv[1:] or ["isolation", "realtime", "conflict", "offline", "empty", "reviews", "checkin", "timer"]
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
