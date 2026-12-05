"""Phase 2 cloud sync regression tests against the mock Supabase server.

Run from the repository root:
    python tests/e2e/phase2_sync.py
"""

import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))

from phase1_fixes import (  # noqa: E402
    STATE,
    MockHandler,
    QuietServer,
    free_port,
    login,
    new_page,
    open_project,
    reset_state,
    start_vite,
    stop_process,
    valid_project,
    wait_app,
)

ROOT = Path(__file__).resolve().parents[2]


def wait_until(predicate, timeout=10.0, message="condition"):
    deadline = time.time() + timeout
    while time.time() < deadline:
        if predicate():
            return
        time.sleep(0.1)
    raise AssertionError(f"timeout waiting for {message}")


def edit_project_title(page, title):
    if page.locator(".project-title-row h1").count() == 0:
        open_project(page)
    page.get_by_role("button", name="编辑项目").click()
    page.wait_for_selector("text=编辑项目", timeout=5000)
    page.locator("input[name=title]").fill(title)
    page.get_by_role("button", name="保存修改").click()


def switch_project(page, title):
    open_project(page)
    page.locator(".switch-chip", has_text=title).first.click()


def toggle_first_task(page):
    open_project(page)
    if page.locator(".stage-task .task-status-icon").count() == 0:
        page.locator(".stage-toggle").first.click()
        page.wait_for_selector(".stage-task .task-status-icon", timeout=5000)
    page.locator(".stage-task .task-status-icon").first.click()


def test_version_conflict_auto_merges_disjoint_projects(browser, cloud_url):
    reset_state()
    uid = "up2merge"
    STATE["data"][uid] = [
        valid_project("merge-a", "项目 A", "任务 A"),
        valid_project("merge-b", "项目 B", "任务 B"),
    ]
    errors_a, errors_b = [], []
    ctx_a, page_a = new_page(browser, errors_a, [])
    ctx_b, page_b = new_page(browser, errors_b, [])
    try:
        page_a.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page_a)
        login(page_a, f"{uid}@test.com")
        page_a.wait_for_selector(".sync-status:has-text('已同步')", timeout=10000)

        page_b.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page_b)
        login(page_b, f"{uid}@test.com")
        page_b.wait_for_selector(".sync-status:has-text('已同步')", timeout=10000)

        # Both tabs start from version 0 and edit different projects.
        edit_project_title(page_a, "项目 A 本地改")
        switch_project(page_b, "项目 B")
        edit_project_title(page_b, "项目 B 本地改")

        wait_until(lambda: STATE["versions"].get(uid, 0) >= 2, 15, "two successful saves")
        wait_until(lambda: STATE["data"][uid][0]["title"] == "项目 A 本地改"
                   and STATE["data"][uid][1]["title"] == "项目 B 本地改", 10, "merged titles")

        assert page_b.get_by_text("检测到同步冲突").count() == 0, "disjoint edits must auto-merge"
        page_b.wait_for_selector(".sync-status:has-text('已同步')", timeout=10000)
        assert not errors_a and not errors_b, (errors_a, errors_b)
        print("PASS version conflict auto-merges disjoint project edits")
    finally:
        ctx_a.close()
        ctx_b.close()


def test_same_project_conflict_keep_both(browser, cloud_url):
    reset_state()
    uid = "up2both"
    STATE["data"][uid] = [valid_project("both-a", "冲突项目", "任务")]
    errors_a, errors_b = [], []
    ctx_a, page_a = new_page(browser, errors_a, [])
    ctx_b, page_b = new_page(browser, errors_b, [])
    try:
        for page in (page_a, page_b):
            page.goto(cloud_url, wait_until="domcontentloaded")
            wait_app(page)
            login(page, f"{uid}@test.com")
            page.wait_for_selector(".sync-status:has-text('已同步')", timeout=10000)

        toggle_first_task(page_a)
        edit_project_title(page_b, "冲突项目 B 改")

        page_b.wait_for_selector("text=检测到同步冲突", timeout=15000)
        assert page_b.get_by_text("重叠项目", exact=False).count() >= 1
        page_b.get_by_role("button", name="保留双方", exact=True).click()
        page_b.wait_for_selector(".sync-status:has-text('已同步')", timeout=15000)

        wait_until(lambda: any("（副本" in item["title"] for item in STATE["data"][uid]),
                   10, "duplicated conflict project")
        titles = [item["title"] for item in STATE["data"][uid]]
        assert "冲突项目 B 改" in titles
        copies = [title for title in titles if "（副本" in title]
        assert copies, titles
        assert any(item["stages"][0]["tasks"][0]["status"] == "done"
                   for item in STATE["data"][uid]), STATE["data"][uid]
        assert not errors_a and not errors_b, (errors_a, errors_b)
        print("PASS same-project conflict keeps both versions")
    finally:
        ctx_a.close()
        ctx_b.close()


def test_multi_tab_local_draft_conflict(browser, cloud_url):
    reset_state()
    uid = "up2tab"
    STATE["data"][uid] = [valid_project("tab-a", "标签页项目", "任务")]
    errors_a, errors_b = [], []
    context, page_a = new_page(browser, errors_a, [])
    page_b = context.new_page()
    page_b.on("pageerror", lambda error: errors_b.append(str(error)))
    try:
        page_a.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page_a)
        login(page_a, f"{uid}@test.com")
        page_a.wait_for_selector(".sync-status:has-text('已同步')", timeout=10000)

        page_b.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page_b)
        page_b.wait_for_selector(".sync-status:has-text('已同步')", timeout=10000)

        # Keep both tabs dirty so the storage event cannot be adopted silently.
        context.set_offline(True)
        for page in (page_a, page_b):
            page.evaluate("window.dispatchEvent(new Event('offline'))")

        toggle_first_task(page_a)
        edit_project_title(page_b, "标签页项目 B 改")

        page_a.wait_for_selector("text=另一标签页也在修改", timeout=10000)
        page_a.get_by_role("button", name="保留双方", exact=True).click()

        context.set_offline(False)
        page_a.evaluate("window.dispatchEvent(new Event('online'))")
        page_a.wait_for_selector(".sync-status:has-text('已同步')", timeout=15000)

        wait_until(lambda: STATE["versions"].get(uid, 0) >= 1, 10, "cloud save")
        wait_until(lambda: any("（其他标签页副本" in item["title"] for item in STATE["data"][uid]),
                   10, "tab copy in cloud")
        assert not errors_a and not errors_b, (errors_a, errors_b)
        print("PASS concurrent tab drafts are detected and both can be kept")
    finally:
        context.close()


def test_offline_draft_survives_close_and_reconnect(browser, cloud_url):
    reset_state()
    uid = "up2off"
    STATE["data"][uid] = [valid_project("off-a", "离线项目", "任务")]
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    try:
        page.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, f"{uid}@test.com")
        page.wait_for_selector(".sync-status:has-text('已同步')", timeout=10000)

        context.set_offline(True)
        page.evaluate("window.dispatchEvent(new Event('offline'))")
        edit_project_title(page, "离线修改后的项目")
        open_project(page)
        if page.locator(".stage-task .task-status-icon").count() == 0:
            page.locator(".stage-toggle").first.click()
        page.locator(".stage-task-main").first.click()
        page.wait_for_selector(".task-drawer", timeout=5000)
        for title, parent in (("离线一级", None), ("离线二级", "离线一级"), ("离线三级完成", "离线二级"), ("离线三级未完成", "离线二级")):
            if parent:
                page.get_by_role("button", name=f"为 {parent} 添加子项").click()
                form = page.locator(".nested-child", has=page.locator(f'input[aria-label="为 {parent} 添加子项标题"]'))
                form.locator("input").fill(title)
                form.get_by_role("button", name="添加").click()
            else:
                form = page.locator(".add-subtask-form").first
                form.locator("input[name=subtask]").fill(title)
                form.get_by_role("button", name="添加").click()
            page.wait_for_timeout(150)
        page.locator(".subtask-row", has_text="离线三级完成").first.locator('input[type=checkbox]').click()
        page.wait_for_timeout(250)
        assert page.locator(".subtask-row", has_text="离线二级").first.locator('input[type=checkbox]').evaluate("el => el.indeterminate")
        page.locator("#note-input").fill("离线执行记录")
        page.get_by_role("button", name="添加记录").click()
        page.wait_for_timeout(300)
        page.locator('.task-drawer button[aria-label="关闭任务详情"]').click()
        page.locator(".project-more-btn").click()
        page.locator(".project-menu").get_by_role("button", name="归档项目", exact=True).click()
        page.locator(".modal").get_by_role("button", name="归档项目", exact=True).click()
        page.wait_for_timeout(300)
        page.wait_for_selector(".sync-status:has-text('离线')", timeout=8000)
        wait_until(lambda: page.evaluate(
            "Boolean(localStorage.getItem('planflow-v2-cloud-draft:" + uid + "'))"), 5, "draft stored")
        page.close()

        context.set_offline(False)
        page = context.new_page()
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector(".sync-status:has-text('已同步')", timeout=15000)
        wait_until(lambda: STATE["data"][uid][0]["title"] == "离线修改后的项目", 10, "offline edit uploaded")
        assert STATE["data"][uid][0]["status"] == "archived"
        task = STATE["data"][uid][0]["stages"][0]["tasks"][0]
        parent = task["subtasks"][0]["children"][0]
        assert parent["title"] == "离线二级" and parent["done"] is False
        assert parent["children"][0]["title"] == "离线三级完成" and parent["children"][0]["done"] is True
        assert parent["children"][1]["title"] == "离线三级未完成" and parent["children"][1]["done"] is False
        assert task["notes"][0]["content"] == "离线执行记录"
        assert not errors, errors
        print("PASS offline draft survives closing the tab and uploads after reconnect")
    finally:
        context.close()


def test_empty_cloud_array_is_valid(browser, cloud_url):
    reset_state()
    uid = "up2empty"
    STATE["data"][uid] = []
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    try:
        page.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, f"{uid}@test.com")
        page.wait_for_selector(".sync-status:has-text('已同步')", timeout=10000)
        assert page.get_by_text("检测到同步冲突").count() == 0
        page.locator('.sidebar .nav-item[data-nav="项目"]').first.click()
        page.wait_for_selector(".project-list-toolbar", timeout=5000)
        assert page.locator(".project-list-grid .project-card").count() == 0
        assert page.locator(".stage-toggle").count() == 0
        assert STATE["data"][uid] == []
        assert STATE["posts"] == []
        assert not errors, errors
        print("PASS empty cloud project array is applied as valid data")
    finally:
        context.close()


def test_m11_active_project_and_stage_consistency(browser, cloud_url):
    reset_state()
    uid = "up2m11"
    STATE["data"][uid] = [valid_project("m11-p", "云端唯一项目", "任务")]
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    try:
        page.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, f"{uid}@test.com")
        page.wait_for_selector(".sync-status:has-text('已同步')", timeout=10000)
        open_project(page)
        assert "云端唯一项目" in page.locator(".project-title-row h1").inner_text()
        active = page.locator(".switch-chip.active")
        assert active.count() == 1
        assert "云端唯一项目" in active.inner_text()
        assert page.locator(".stage-card").count() == 1
        assert not errors, errors
        print("PASS active project and expanded stages follow applied cloud data")
    finally:
        context.close()


def main():
    mock_port = free_port()
    server = QuietServer(("127.0.0.1", mock_port), MockHandler)
    thread = __import__("threading").Thread(target=server.serve_forever, daemon=True)
    thread.start()
    cloud_port = free_port()
    cloud_proc = None
    try:
        cloud_proc = start_vite(cloud_port, {
            "VITE_SUPABASE_URL": f"http://127.0.0.1:{mock_port}",
            "VITE_SUPABASE_ANON_KEY": "test-anon-key",
        })
        cloud_url = f"http://localhost:{cloud_port}"
        with sync_playwright() as playwright:
            try:
                browser = playwright.chromium.launch(channel="chrome", headless=True)
            except Exception:
                browser = playwright.chromium.launch(headless=True)
            try:
                test_version_conflict_auto_merges_disjoint_projects(browser, cloud_url)
                test_same_project_conflict_keep_both(browser, cloud_url)
                test_multi_tab_local_draft_conflict(browser, cloud_url)
                test_offline_draft_survives_close_and_reconnect(browser, cloud_url)
                test_empty_cloud_array_is_valid(browser, cloud_url)
                test_m11_active_project_and_stage_consistency(browser, cloud_url)
            finally:
                browser.close()
        print("ALL PHASE 2 MOCK E2E TESTS PASSED")
    finally:
        if cloud_proc:
            stop_process(cloud_proc)
        server.shutdown()


if __name__ == "__main__":
    main()
