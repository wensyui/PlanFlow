"""Phase 17 regressions for merge ("保留双方") conflict resolution.

Reproduces the report that after choosing merge-both in a sync conflict, every
refresh showed the conflict again, while choosing the cloud version did not.

Run from the repository root:
    python tests/e2e/phase17_merge_sync.py
"""

import json
import sys
import threading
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
    reset_state,
    start_vite,
    stop_process,
    valid_project,
    wait_app,
)
from phase2_sync import edit_project_title, toggle_first_task  # noqa: E402


def open_page(context, url, errors):
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(url, wait_until="domcontentloaded")
    wait_app(page)
    return page


def open_named_project(page, title):
    page.locator('.sidebar .nav-item[data-nav="项目"]').first.click()
    page.wait_for_selector(".project-list-grid .project-card", timeout=8000)
    page.locator(".project-list-grid .project-card", has_text=title).first.click()
    page.wait_for_selector(".stage-toggle", timeout=8000)
    assert title in page.locator(".project-title-row h1").inner_text()


def user_projects(projects):
    return [item for item in projects if item.get("id") != "__planflow_meta__"]


def cloud_projects(uid):
    return user_projects(STATE["data"].get(uid, []))


def assert_synced_without_conflict(page, label):
    page.wait_for_selector(".sync-status:has-text('已同步')", timeout=20000)
    assert page.get_by_text("检测到同步冲突").count() == 0, label


def test_close_reopen_merge_both(browser, cloud_url):
    """Local edit, close page, cloud edit, reopen, keep both, then refresh."""
    reset_state()
    uid = "up17merge"
    STATE["data"][uid] = [valid_project("p17", "合并项目", "任务")]
    STATE["versions"][uid] = 1
    errors = []
    context, page = new_page(browser, errors, [])
    try:
        page.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, f"{uid}@test.com")
        page.wait_for_selector(".sync-status:has-text('已同步')", timeout=20000)

        # Unsynced local edit, then close the page (a new tab id is issued on reopen).
        open_named_project(page, "合并项目")
        page.locator(".stage-toggle").first.click()
        page.wait_for_selector(".stage-task .task-status-icon", timeout=5000)
        STATE["post_fail"] = 99
        page.locator(".stage-task .task-status-icon").first.click()
        page.wait_for_selector(".sync-status:has-text('同步失败')", timeout=20000)
        page.close()

        # Independent cloud edit while the page is closed.
        STATE["data"][uid][0]["title"] = "云端重命名"
        STATE["versions"][uid] += 1
        page = open_page(context, cloud_url, errors)
        page.wait_for_selector("text=检测到同步冲突", timeout=15000)

        STATE["post_fail"] = 0
        page.get_by_role("button", name="保留双方", exact=True).click()
        assert_synced_without_conflict(page, "merge-both must settle sync")

        titles = [project["title"] for project in cloud_projects(uid)]
        assert "合并项目" in titles, titles
        assert any("云端重命名" in title for title in titles), titles
        assert any(
            task["status"] == "done"
            for project in cloud_projects(uid)
            for stage in project["stages"]
            for task in stage["tasks"]
        ), "local task edit must survive the merge"
        assert STATE["versions"][uid] == 3, STATE["versions"][uid]
        ack = json.loads(page.evaluate(f"localStorage.getItem('planflow-v2-cloud-ack:{uid}')"))
        assert user_projects(ack["projects"]) == cloud_projects(uid), "ACK must match the saved cloud data"
        assert page.evaluate(f"localStorage.getItem('planflow-v2-cloud-draft:{uid}')") is None, \
            "the merged draft must be cleared once the cloud accepted it"

        for index in range(5):
            page.reload(wait_until="domcontentloaded")
            wait_app(page)
            assert_synced_without_conflict(page, f"merge refresh {index + 1} must not conflict")

        page.close()
        page = open_page(context, cloud_url, errors)
        assert_synced_without_conflict(page, "reopen after merge must not conflict")
        counts = (
            len(cloud_projects(uid)),
            sum(len(project["stages"]) for project in cloud_projects(uid)),
            sum(len(stage["tasks"]) for project in cloud_projects(uid) for stage in project["stages"]),
        )
        assert counts == (2, 2, 2), counts
        ack = json.loads(page.evaluate(f"localStorage.getItem('planflow-v2-cloud-ack:{uid}')"))
        assert user_projects(ack["projects"]) == cloud_projects(uid), "reopen ACK must still match the cloud"
        assert any(
            task["status"] == "done"
            for project in cloud_projects(uid)
            for stage in project["stages"]
            for task in stage["tasks"]
        )

        # A fresh two-sided edit must still be detected as a real conflict.
        open_named_project(page, "合并项目")
        page.locator(".stage-toggle").first.click()
        page.wait_for_selector(".stage-task .task-status-icon", timeout=5000)
        STATE["post_fail"] = 99
        page.locator(".stage-task .task-status-icon").first.click()
        page.wait_for_selector(".sync-status:has-text('同步失败')", timeout=20000)
        STATE["data"][uid][0]["title"] = "二次云端修改"
        STATE["versions"][uid] += 1
        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector("text=检测到同步冲突", timeout=15000)
        assert not errors, errors
        print("PASS close/reopen cloud conflict: keep-both syncs, refreshes clean, real conflicts remain")
    finally:
        STATE["post_fail"] = 0
        context.close()


def test_two_tab_merge_both_survives_refresh(browser, cloud_url):
    """Two tabs: keep both in the tab-conflict modal, then refresh and reopen."""
    reset_state()
    uid = "up17tab"
    STATE["data"][uid] = [valid_project("p17tab", "标签页项目", "任务")]
    STATE["versions"][uid] = 1
    errors = []
    context = browser.new_context(viewport={"width": 1440, "height": 900}, accept_downloads=True)
    page_a = open_page(context, cloud_url, errors)
    page_b = open_page(context, cloud_url, errors)
    try:
        login(page_a, f"{uid}@test.com")
        page_a.wait_for_selector(".sync-status:has-text('已同步')", timeout=20000)
        page_b.wait_for_selector(".sync-status:has-text('已同步')", timeout=20000)

        context.set_offline(True)
        for page in (page_a, page_b):
            page.evaluate("window.dispatchEvent(new Event('offline'))")
        toggle_first_task(page_a)
        edit_project_title(page_b, "标签页 B 改")
        page_a.wait_for_selector("text=另一标签页也在修改", timeout=10000)

        page_a.get_by_role("button", name="保留双方", exact=True).click()
        context.set_offline(False)
        for page in (page_a, page_b):
            page.evaluate("window.dispatchEvent(new Event('online'))")
        assert_synced_without_conflict(page_a, "tab merge must settle sync")

        titles = [project["title"] for project in cloud_projects(uid)]
        assert "标签页项目" in titles, titles
        assert any("标签页 B 改（其他标签页副本）" in title for title in titles), titles
        assert any(
            task["status"] == "done"
            for project in cloud_projects(uid)
            for stage in project["stages"]
            for task in stage["tasks"]
        ), "local tab edit must survive the merge"
        tab_id = page_a.evaluate("sessionStorage.getItem('planflow-v2-tab-id')")
        assert page_a.evaluate(f"localStorage.getItem('planflow-v2-cloud-draft-emergency:{uid}:{tab_id}')") is None, \
            "the pre-merge emergency copy must be removed after keeping both"
        assert page_a.evaluate(f"localStorage.getItem('planflow-v2-cloud-draft:{uid}')") is None
        ack = json.loads(page_a.evaluate(f"localStorage.getItem('planflow-v2-cloud-ack:{uid}')"))
        assert user_projects(ack["projects"]) == cloud_projects(uid), "tab merge ACK must match the cloud"

        page_b.close()
        for index in range(5):
            page_a.reload(wait_until="domcontentloaded")
            wait_app(page_a)
            assert_synced_without_conflict(page_a, f"tab merge refresh {index + 1} must not conflict")

        page_a.close()
        page_a = open_page(context, cloud_url, errors)
        assert_synced_without_conflict(page_a, "reopen after tab merge must not conflict")
        titles = [project["title"] for project in cloud_projects(uid)]
        assert any("（其他标签页副本）" in title for title in titles), titles
        assert not errors, errors
        print("PASS two-tab keep-both syncs and survives repeated refresh and reopen")
    finally:
        context.close()


def test_local_and_cloud_choices_no_regression(browser, cloud_url):
    """Keep-local and use-cloud choices still settle sync and persist correctly."""
    reset_state()
    uid = "up17choice"
    STATE["data"][uid] = [valid_project("p17c", "选择项目", "任务")]
    STATE["versions"][uid] = 1
    errors = []
    context, page = new_page(browser, errors, [])
    try:
        page.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, f"{uid}@test.com")
        page.wait_for_selector(".sync-status:has-text('已同步')", timeout=20000)

        # Conflict 1: choose the cloud version.
        open_named_project(page, "选择项目")
        page.locator(".stage-toggle").first.click()
        page.wait_for_selector(".stage-task .task-status-icon", timeout=5000)
        STATE["post_fail"] = 99
        page.locator(".stage-task .task-status-icon").first.click()
        page.wait_for_selector(".sync-status:has-text('同步失败')", timeout=20000)
        STATE["data"][uid][0]["title"] = "云端版本标题"
        STATE["versions"][uid] += 1
        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector("text=检测到同步冲突", timeout=15000)
        STATE["post_fail"] = 0
        page.get_by_role("button", name="使用云端数据", exact=True).click()
        page.get_by_role("button", name="确认使用云端数据（丢弃本地修改）").click()
        assert_synced_without_conflict(page, "use-cloud choice must settle sync")
        assert cloud_projects(uid)[0]["title"] == "云端版本标题"
        assert cloud_projects(uid)[0]["stages"][0]["tasks"][0]["status"] == "todo"
        open_named_project(page, "云端版本标题")
        for index in range(2):
            page.reload(wait_until="domcontentloaded")
            wait_app(page)
            assert_synced_without_conflict(page, f"use-cloud refresh {index + 1} must not conflict")

        # Conflict 2: choose the local version.
        open_named_project(page, "云端版本标题")
        page.locator(".stage-toggle").first.click()
        page.wait_for_selector(".stage-task .task-status-icon", timeout=5000)
        STATE["post_fail"] = 99
        page.locator(".stage-task .task-status-icon").first.click()
        page.wait_for_selector(".sync-status:has-text('同步失败')", timeout=20000)
        STATE["data"][uid][0]["title"] = "另一版云端标题"
        STATE["versions"][uid] += 1
        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector("text=检测到同步冲突", timeout=15000)
        STATE["post_fail"] = 0
        with page.expect_download(timeout=10000):
            page.get_by_role("button", name="保留本地修改", exact=True).click()
        assert_synced_without_conflict(page, "keep-local choice must settle sync")
        assert cloud_projects(uid)[0]["title"] == "云端版本标题"
        assert cloud_projects(uid)[0]["stages"][0]["tasks"][0]["status"] == "done"
        for index in range(2):
            page.reload(wait_until="domcontentloaded")
            wait_app(page)
            assert_synced_without_conflict(page, f"keep-local refresh {index + 1} must not conflict")
        assert not errors, errors
        print("PASS use-cloud and keep-local choices still sync and survive refresh")
    finally:
        STATE["post_fail"] = 0
        context.close()


def main():
    mock_port = free_port()
    server = QuietServer(("127.0.0.1", mock_port), MockHandler)
    threading.Thread(target=server.serve_forever, daemon=True).start()

    port = free_port()
    proc = None
    try:
        proc = start_vite(port, {
            "VITE_SUPABASE_URL": f"http://127.0.0.1:{mock_port}",
            "VITE_SUPABASE_ANON_KEY": "test-anon-key",
        })
        cloud_url = f"http://localhost:{port}"
        with sync_playwright() as playwright:
            try:
                browser = playwright.chromium.launch(channel="chrome", headless=True)
            except Exception:
                browser = playwright.chromium.launch(headless=True)
            try:
                test_close_reopen_merge_both(browser, cloud_url)
                test_two_tab_merge_both_survives_refresh(browser, cloud_url)
                test_local_and_cloud_choices_no_regression(browser, cloud_url)
            finally:
                browser.close()
        print("ALL PHASE 17 MERGE E2E TESTS PASSED")
    finally:
        if proc:
            stop_process(proc)
        server.shutdown()


if __name__ == "__main__":
    main()
