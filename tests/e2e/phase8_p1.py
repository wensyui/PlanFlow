"""Phase 8: independent data management page, real deletion and sync guards.

Run from the repository root:
    python tests/e2e/phase8_p1.py
"""

import json
import sys
import threading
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
    reset_state,
    seed_local_projects,
    start_vite,
    stop_process,
    valid_project,
    wait_app,
)

ROOT = Path(__file__).resolve().parents[2]


def meta_project(meta=None):
    meta = meta or {}
    return {
        "id": "__planflow_meta__",
        "title": "PlanFlow 计划数据",
        "description": "",
        "category": "系统",
        "color": "#6d75df",
        "priority": "low",
        "status": "archived",
        "startDate": "",
        "endDate": "",
        "stages": [],
        "isSystem": True,
        "planflowMeta": {
            "schemaVersion": 1,
            "reviews": meta.get("reviews", []),
            "timeEntries": meta.get("timeEntries", []),
            "focusSessions": meta.get("focusSessions", []),
            "activeTimer": None,
            "activePomodoro": None,
            "pomodoroSettings": {"focusMinutes": 25, "shortBreakMinutes": 5, "longBreakMinutes": 15},
            "checkinTasks": meta.get("checkinTasks", []),
            "checkinRecords": meta.get("checkinRecords", []),
            "tombstones": meta.get("tombstones", []),
            "hourlySummaries": meta.get("hourlySummaries", []),
            "checkinSummaries": meta.get("checkinSummaries", []),
            "cleanupLogs": meta.get("cleanupLogs", []),
        },
    }


def p1_project(pid, title, status="active", manual=3.5, actual=5):
    project = valid_project(pid, title, "清理任务")
    project["status"] = status
    task = project["stages"][0]["tasks"][0]
    task["manualActualHours"] = manual
    task["actualHours"] = actual
    return project


def time_entry(entry_id, task_id, project_id, stage_id, seconds, started, ended, **extra):
    data = {
        "id": entry_id,
        "taskId": task_id,
        "projectId": project_id,
        "stageId": stage_id,
        "startedAt": started,
        "endedAt": ended,
        "seconds": seconds,
    }
    data.update(extra)
    return data


def many_time_entries(project, count=40, ghost=20, title=None):
    task = project["stages"][0]["tasks"][0]
    entries = []
    for index in range(count):
        entries.append(time_entry(
            f"{project['id']}-e{index}", task["id"], project["id"], project["stages"][0]["id"], 60,
            f"2026-01-{(index % 20) + 1:02d}T10:00:00.000Z",
            f"2026-01-{(index % 20) + 1:02d}T10:01:00.000Z",
            **({"taskTitle": title} if title else {}),
        ))
    for index in range(ghost):
        entries.append(time_entry(
            f"ghost-e{index}", "ghost-task", "ghost-project", "ghost-stage", 60,
            f"2026-01-{(index % 20) + 1:02d}T12:00:00.000Z",
            f"2026-01-{(index % 20) + 1:02d}T12:01:00.000Z",
            taskTitle="已删除任务", projectTitle="已删除项目",
        ))
    return entries


def stored_projects(page):
    return json.loads(page.evaluate("localStorage.getItem('planflow-v1-projects')"))


def stored_meta(page):
    projects = stored_projects(page)
    meta = next((item for item in projects if item["id"] == "__planflow_meta__"), None)
    return meta["planflowMeta"] if meta else {}


def open_settings(page):
    page.locator('.sidebar .nav-item[data-nav="设置与数据"]').click()
    page.wait_for_selector('[data-storage="panel"]', timeout=8000)


def open_data_page(page):
    if page.locator('[data-page="data-management"]').count() > 0:
        return
    open_settings(page)
    page.get_by_role("button", name="管理数据").first.click()
    page.wait_for_selector('[data-page="data-management"]', timeout=8000)


def open_tab(page, name):
    page.locator(f'button[data-data-tab="{name}"]').click()
    page.wait_for_timeout(200)


def open_mobile_data_page(page):
    page.locator('.mobile-bottom-nav button[data-page="more"]').click()
    page.wait_for_selector(".mobile-more-list", timeout=5000)
    page.locator('.mobile-more-list button[data-page="settings"]').click()
    page.wait_for_selector('[data-storage="panel"]', timeout=8000)
    page.get_by_role("button", name="管理数据").first.click()
    page.wait_for_selector('[data-page="data-management"]', timeout=8000)


def wait_until(predicate, timeout=12.0, message="condition"):
    deadline = time.time() + timeout
    while time.time() < deadline:
        if predicate():
            return
        time.sleep(0.1)
    raise AssertionError(f"timeout waiting for {message}")


def assert_no_download(downloads):
    assert not downloads, [item.suggested_filename for item in downloads]


def test_archive_restore_and_permanent_delete(browser, url):
    errors, console_errors, downloads = [], [], []
    context, page = new_page(browser, errors, console_errors)
    page.on("download", lambda item: downloads.append(item))
    try:
        restore = p1_project("arch-restore", "待恢复归档", status="archived")
        delete = p1_project("arch-delete", "待删除归档", status="archived")
        entries = many_time_entries(delete, count=2, ghost=1)
        seed_local_projects(page, url, [restore, delete, meta_project({"timeEntries": entries})])
        open_data_page(page)
        assert page.locator('[data-archive-project="arch-restore"]').count() == 1
        assert page.locator('[data-archive-project="arch-delete"]').count() == 1
        page.locator('input[aria-label="搜索归档项目"]').fill("不存在")
        page.wait_for_timeout(200)
        assert page.locator('[data-archive-project]').count() == 0
        page.locator('input[aria-label="搜索归档项目"]').fill("")
        page.wait_for_timeout(200)
        page.locator('select[aria-label="归档排序"]').select_option("size")
        page.wait_for_timeout(200)

        page.locator('[data-archive-project="arch-restore"]').get_by_role("button", name="恢复").click()
        page.locator(".modal").get_by_role("button", name="恢复归档").click()
        page.wait_for_timeout(400)
        saved = stored_projects(page)
        assert next(item for item in saved if item["id"] == "arch-restore")["status"] == "active"
        assert page.locator('[data-archive-project="arch-restore"]').count() == 0

        page.locator('[data-archive-project="arch-delete"]').get_by_role("button", name="永久删除").click()
        modal = page.locator(".modal")
        modal.wait_for(timeout=5000)
        assert "2" in modal.inner_text() and "归档" in modal.inner_text()
        modal.locator("input[type=checkbox]").check()
        modal.get_by_role("button", name="永久删除", exact=True).click()
        page.wait_for_selector(".modal", state="detached", timeout=8000)
        page.wait_for_selector(".toast:has-text('归档项目已永久删除')", timeout=5000)
        assert page.locator("[data-project-delete-result]").count() == 0

        saved = stored_projects(page)
        assert not any(item["id"] == "arch-delete" for item in saved)
        meta = stored_meta(page)
        assert any(item["id"] == "arch-delete" and item["kind"] == "project" for item in meta["tombstones"])
        assert len(meta["timeEntries"]) == 3
        assert "cleanupLogs" not in meta
        assert_no_download(downloads)

        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        open_data_page(page)
        assert page.locator('[data-archive-project="arch-delete"]').count() == 0
        assert not errors, errors
        print("PASS archive restore and permanent delete are real, clickable and do not force downloads")
    finally:
        context.close()


def test_time_cleanup_real_delete_and_summary(browser, url):
    errors, downloads = [], []
    context, page = new_page(browser, errors, [])
    page.on("download", lambda item: downloads.append(item))
    try:
        project = p1_project("p1", "清理项目", manual=1, actual=1 + 40 * 60 / 3600)
        entries = many_time_entries(project)
        seed_local_projects(page, url, [project, meta_project({"timeEntries": entries})])
        open_data_page(page)
        open_tab(page, "history")
        page.locator('input[aria-label="历史开始日期"]').fill("2026-01-01")
        page.locator('input[aria-label="历史结束日期"]').fill("2026-01-31")
        page.wait_for_timeout(250)
        assert page.locator("[data-history-id]").count() == 10
        assert "60" in page.locator(".data-selection-bar").inner_text()

        page.get_by_role("button", name="全选筛选结果").click()
        assert "已选 60 条" in page.locator(".data-selection-bar").inner_text()
        before_len = len(page.evaluate("localStorage.getItem('planflow-v1-projects')"))
        page.get_by_role("button", name="清理选中").click()
        modal = page.locator(".modal")
        modal.wait_for(timeout=5000)
        assert "60" in modal.inner_text()
        modal.locator("input[type=checkbox]").check()
        modal.get_by_role("button", name="确认删除").click()
        page.wait_for_selector(".modal", state="detached", timeout=8000)
        page.wait_for_selector(".toast:has-text('已删除 60 条')", timeout=5000)
        assert_no_download(downloads)

        saved = stored_projects(page)
        meta = stored_meta(page)
        assert meta["timeEntries"] == []
        assert len(meta["hourlySummaries"]) == 2
        task = next(item for item in saved if item["id"] == "p1")["stages"][0]["tasks"][0]
        assert abs(task["manualActualHours"] - (1 + 40 * 60 / 3600)) < 0.001
        assert abs(task["actualHours"] - (1 + 40 * 60 / 3600)) < 0.001
        ghost = next(item for item in meta["hourlySummaries"] if item["taskId"] == "ghost-task")
        assert abs((task["actualHours"] + ghost["seconds"] / 3600) - 2.0) < 0.001
        assert page.locator("[data-history-result]").count() == 0
        assert page.locator(".data-summary-section").count() == 0
        assert "已删除 60 条记录" not in page.locator('[data-data-panel="history"]').inner_text()
        assert "工时汇总" in page.locator('[data-summary-card="hours"]').inner_text()
        after_len = len(page.evaluate("localStorage.getItem('planflow-v1-projects')"))
        assert after_len < before_len, (before_len, after_len)

        page.get_by_role("button", name="返回设置").click()
        page.wait_for_selector('[data-storage="panel"]')
        assert page.locator('[data-stat="timeEntries"] b').inner_text().strip() == "0"
        page.get_by_role("button", name="管理数据").first.click()
        page.wait_for_selector('[data-page="data-management"]')
        open_tab(page, "history")
        page.locator('input[aria-label="历史开始日期"]').fill("")
        page.locator('input[aria-label="历史结束日期"]').fill("")
        page.wait_for_timeout(200)
        assert "60" not in page.locator(".data-selection-bar").inner_text()
        assert not errors
        print("PASS batch time cleanup deletes 60 real records, keeps hours, no forced download")
    finally:
        context.close()


def test_optional_export_and_cancel(browser, url):
    errors, downloads = [], []
    context, page = new_page(browser, errors, [])
    page.on("download", lambda item: downloads.append(item))
    try:
        project = p1_project("p-export", "导出项目", manual=1, actual=1 + 4 * 60 / 3600)
        seed_local_projects(page, url, [project, meta_project({"timeEntries": many_time_entries(project, count=4, ghost=1)})])
        open_data_page(page)
        open_tab(page, "history")
        page.get_by_role("button", name="全选筛选结果").click()
        page.get_by_role("button", name="清理选中").click()
        modal = page.locator(".modal")
        with page.expect_download() as download:
            modal.get_by_role("button", name="导出备份").click()
        assert download.value.suggested_filename.endswith(".json")
        assert "已触发导出" in modal.inner_text()
        modal.get_by_role("button", name="取消").click()
        page.wait_for_timeout(300)
        assert len(stored_meta(page)["timeEntries"]) == 5
        assert len(downloads) == 1
        assert not errors
        print("PASS user-initiated export works and cancelling leaves every record")
    finally:
        context.close()


def test_export_failure_stops_until_skip(browser, url):
    errors, downloads = [], []
    context = browser.new_context(viewport={"width": 1440, "height": 900}, accept_downloads=True)
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("download", lambda item: downloads.append(item))
    page.add_init_script("window.URL.createObjectURL = function(){ throw new Error('download blocked') }")
    try:
        project = p1_project("p-fail", "导出失败项目", manual=1, actual=1 + 5 * 60 / 3600)
        seed_local_projects(page, url, [project, meta_project({"timeEntries": many_time_entries(project, count=5, ghost=1)})])
        open_data_page(page)
        open_tab(page, "history")
        page.get_by_role("button", name="全选筛选结果").click()
        page.get_by_role("button", name="清理选中").click()
        modal = page.locator(".modal")
        modal.get_by_role("button", name="导出备份").click()
        page.wait_for_timeout(300)
        assert "导出失败" in modal.inner_text()
        assert modal.get_by_role("button", name="确认删除").is_disabled()
        assert len(stored_meta(page)["timeEntries"]) == 6
        modal.get_by_role("button", name="不导出备份，继续删除").click()
        modal.locator("input[type=checkbox]").check()
        modal.get_by_role("button", name="确认删除").click()
        page.wait_for_selector(".modal", state="detached", timeout=8000)
        page.wait_for_selector(".toast:has-text('已删除 6 条')", timeout=5000)
        assert len(stored_meta(page)["timeEntries"]) == 0
        assert not downloads
        assert not errors
        print("PASS failed user-chosen export blocks deletion until the user explicitly skips backup")
    finally:
        context.close()


def test_cancel_confirmation_changes_nothing(browser, url):
    errors = []
    context, page = new_page(browser, errors, [])
    try:
        project = p1_project("p-cancel", "取消项目", manual=1, actual=1 + 4 * 60 / 3600)
        seed_local_projects(page, url, [project, meta_project({"timeEntries": many_time_entries(project, count=4, ghost=1)})])
        open_data_page(page)
        open_tab(page, "history")
        page.get_by_role("button", name="全选筛选结果").click()
        page.get_by_role("button", name="清理选中").click()
        page.locator(".modal").get_by_role("button", name="取消").click()
        page.wait_for_timeout(300)
        assert len(stored_meta(page)["timeEntries"]) == 5
        assert stored_meta(page)["tombstones"] == []
        print("PASS cancelling the delete modal leaves data unchanged")
    finally:
        context.close()


def test_local_write_failure_keeps_old_state(browser, url):
    errors = []
    context = browser.new_context(viewport={"width": 1440, "height": 900}, accept_downloads=True)
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.add_init_script("""
      window.__failMainWrite = false;
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key, value) {
        if (key === 'planflow-v1-projects' && window.__failMainWrite) throw new Error('quota exceeded');
        return original.call(this, key, value);
      };
    """)
    try:
        project = p1_project("p-write", "写入失败项目", manual=1, actual=1 + 3 * 60 / 3600)
        seed_local_projects(page, url, [project, meta_project({"timeEntries": many_time_entries(project, count=3, ghost=1)})])
        open_data_page(page)
        open_tab(page, "history")
        page.get_by_role("button", name="全选筛选结果").click()
        page.get_by_role("button", name="清理选中").click()
        modal = page.locator(".modal")
        modal.locator("input[type=checkbox]").check()
        page.evaluate("window.__failMainWrite = true")
        modal.get_by_role("button", name="确认删除").click()
        page.wait_for_selector("[data-cleanup-result]", timeout=8000)
        assert "本地保存失败" in modal.inner_text()
        assert len(stored_meta(page)["timeEntries"]) == 4
        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        open_data_page(page)
        open_tab(page, "history")
        assert len(stored_meta(page)["timeEntries"]) == 4
        assert not errors
        print("PASS local write failure aborts deletion and old data survives reload")
    finally:
        context.close()


def test_checkin_cleanup_summary(browser, url):
    errors = []
    context, page = new_page(browser, errors, [])
    try:
        task = {"id": "checkin-p1", "title": "每日打卡", "description": "", "startDate": "", "endDate": "", "createdAt": "2026-01-01T00:00:00.000Z"}
        records = []
        for day in range(1, 11):
            records.append({"id": f"cr-{day}", "taskId": task["id"], "date": f"2026-01-{day:02d}", "checkedAt": f"2026-01-{day:02d}T08:00:00.000Z"})
        records.append({"id": "cr-feb", "taskId": task["id"], "date": "2026-02-01", "checkedAt": "2026-02-01T08:00:00.000Z"})
        seed_local_projects(page, url, [meta_project({"checkinTasks": [task], "checkinRecords": records})])
        open_data_page(page)
        open_tab(page, "history")
        page.locator('button[data-history-kind="checkinRecords"]').click()
        page.wait_for_timeout(250)
        page.locator('input[aria-label="历史开始日期"]').fill("2026-01-01")
        page.locator('input[aria-label="历史结束日期"]').fill("2026-01-31")
        page.wait_for_timeout(250)
        page.get_by_role("button", name="全选筛选结果").click()
        page.get_by_role("button", name="清理选中").click()
        modal = page.locator(".modal")
        modal.locator("input[type=checkbox]").check()
        modal.get_by_role("button", name="确认删除").click()
        page.wait_for_selector(".modal", state="detached", timeout=8000)
        page.wait_for_selector(".toast:has-text('已删除 10 条')", timeout=5000)
        meta = stored_meta(page)
        assert len(meta["checkinRecords"]) == 1
        assert meta["checkinSummaries"][0]["checkedDays"] == 10
        assert meta["checkinSummaries"][0]["checkedCount"] == 10
        assert "打卡摘要" in page.locator('[data-summary-card="checkin"]').inner_text()
        assert "10 天" in page.locator('[data-summary-card="checkin"]').inner_text()
        print("PASS check-in cleanup writes a monthly summary and preserves history")
    finally:
        context.close()


def test_copy_center_export_delete_and_restore(browser, url):
    errors, downloads = [], []
    context, page = new_page(browser, errors, [])
    page.on("download", lambda item: downloads.append(item))
    try:
        project = p1_project("copy-main", "当前项目")
        seed_local_projects(page, url, [project, meta_project()])
        raw = page.evaluate("localStorage.getItem('planflow-v1-projects')")
        restored_project = p1_project("copy-restored", "从副本恢复的项目")
        page.evaluate(
            "({raw, restored}) => { localStorage.setItem('planflow-v1-backup-preimport-test', raw); localStorage.setItem('planflow-v1-backup-conflict-restore', JSON.stringify([restored])); localStorage.setItem('planflow-v1-reviews:local', '[]') }",
            {"raw": raw, "restored": restored_project},
        )
        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        open_data_page(page)
        open_tab(page, "copies")

        main_row = page.locator('[data-copy-key="planflow-v1-projects"]')
        reviews_row = page.locator('[data-copy-key="planflow-v1-reviews:local"]')
        assert main_row.get_by_role("button", name="删除").is_disabled()
        assert reviews_row.get_by_role("button", name="删除").is_disabled()

        backup_row = page.locator('[data-copy-key="planflow-v1-backup-preimport-test"]')
        backup_row.get_by_role("button", name="删除").click()
        modal = page.locator(".modal")
        modal.wait_for(timeout=5000)
        modal.locator("input[type=checkbox]").check()
        modal.get_by_role("button", name="永久删除").click()
        page.wait_for_selector(".modal", state="detached", timeout=8000)
        page.wait_for_selector(".toast:has-text('本地副本已永久删除')", timeout=5000)
        assert page.evaluate("localStorage.getItem('planflow-v1-backup-preimport-test')") is None
        assert not downloads

        restore_row = page.locator('[data-copy-key="planflow-v1-backup-conflict-restore"]')
        restore_row.get_by_role("button", name="恢复").click()
        page.wait_for_selector(".modal", timeout=5000)
        modal = page.locator(".modal")
        modal.locator("input[type=checkbox]").check()
        modal.get_by_role("button", name="确认恢复").click()
        page.wait_for_selector(".modal", state="detached", timeout=8000)
        page.wait_for_selector(".toast:has-text('副本已恢复')", timeout=5000)
        assert any(item["id"] == "copy-restored" for item in stored_projects(page))
        assert not errors
        print("PASS copy center locks protected keys, deletes real keys and restores a backup")
    finally:
        context.close()


def test_legacy_cleanup_logs_are_removed(browser, url):
    errors = []
    context, page = new_page(browser, errors, [])
    try:
        project = p1_project("legacy-p", "历史日志项目")
        task = project["stages"][0]["tasks"][0]
        meta = meta_project({
            "tombstones": [{"id": "keep-project", "kind": "project", "deletedAt": "2026-01-01T00:00:00.000Z"}],
            "hourlySummaries": [{
                "id": "sum-keep", "month": "2026-01", "projectId": project["id"], "stageId": project["stages"][0]["id"],
                "taskId": task["id"], "projectTitle": project["title"], "stageTitle": project["stages"][0]["title"],
                "taskTitle": task["title"], "seconds": 3600, "entryCount": 1, "entryIds": ["e-keep"],
                "entrySeconds": {"e-keep": 3600}, "absorbedIntoTask": True,
                "firstStartedAt": "2026-01-01T00:00:00.000Z", "lastEndedAt": "2026-01-01T01:00:00.000Z",
                "generatedAt": "2026-02-01T00:00:00.000Z",
            }],
            "checkinSummaries": [{
                "id": "checkin-keep", "month": "2026-01", "taskId": "checkin-keep", "taskTitle": "保留打卡",
                "checkedDays": 2, "checkedCount": 2, "dates": ["2026-01-01", "2026-01-02"],
                "recordIds": ["r1", "r2"], "firstDate": "2026-01-01", "lastDate": "2026-01-02",
                "generatedAt": "2026-02-01T00:00:00.000Z",
            }],
        })
        meta["planflowMeta"]["cleanupLogs"] = [{"id": "legacy-log", "at": "2026-01-01T00:00:00.000Z", "kind": "timeEntries"}]
        seed_local_projects(page, url, [project, meta])
        page.evaluate("localStorage.setItem('planflow-v1-local-cleanup-log', JSON.stringify([{id:'local-log',at:'2026-01-01T00:00:00.000Z'}]))")
        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_timeout(700)
        stored = stored_meta(page)
        assert "cleanupLogs" not in stored
        assert len(stored["tombstones"]) == 1
        assert len(stored["hourlySummaries"]) == 1
        assert len(stored["checkinSummaries"]) == 1
        assert page.evaluate("localStorage.getItem('planflow-v1-local-cleanup-log')") is None
        open_data_page(page)
        assert page.locator('button[data-data-tab="logs"]').count() == 0
        assert page.locator('[data-data-panel="logs"]').count() == 0
        assert not errors
        print("PASS legacy cleanup logs are removed while tombstones and summaries survive")
    finally:
        context.close()


def test_empty_copies_are_classified_and_deletable(browser, url):
    errors, downloads = [], []
    context, page = new_page(browser, errors, [])
    page.on("download", lambda item: downloads.append(item))
    try:
        project = p1_project("empty-main", "当前项目")
        seed_local_projects(page, url, [project, meta_project()])
        valid = json.dumps([p1_project("empty-valid", "有效备份")], ensure_ascii=False)
        page.evaluate(
            "({valid}) => { localStorage.setItem('planflow-v1-backup-empty-string', ''); localStorage.setItem('planflow-v1-backup-empty-array', '[]'); localStorage.setItem('planflow-v1-backup-empty-object', '{}'); localStorage.setItem('planflow-v1-backup-valid', valid); localStorage.setItem('planflow-v2-cloud-ack:local', JSON.stringify({schemaVersion:1,userId:'local',version:1,updatedAt:null,projects:[]})) }",
            {"valid": valid},
        )
        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        open_data_page(page)
        open_tab(page, "copies")
        for key in ("planflow-v1-backup-empty-string", "planflow-v1-backup-empty-array", "planflow-v1-backup-empty-object", "planflow-v2-cloud-ack:local"):
            row = page.locator(f'[data-copy-key="{key}"]')
            assert "空副本" in row.inner_text(), key
            assert row.get_by_role("button", name="删除").is_enabled(), key
            assert row.get_by_role("button", name="恢复").is_disabled(), key
        assert page.locator('[data-copy-key="planflow-v1-projects"]').get_by_role("button", name="删除").is_disabled()

        row = page.locator('[data-copy-key="planflow-v1-backup-empty-array"]')
        row.get_by_role("button", name="删除").click()
        modal = page.locator(".modal")
        modal.locator("input[type=checkbox]").check()
        modal.get_by_role("button", name="永久删除").click()
        page.wait_for_selector(".modal", state="detached", timeout=8000)
        page.wait_for_selector(".toast:has-text('本地副本已永久删除')", timeout=5000)
        assert page.evaluate("localStorage.getItem('planflow-v1-backup-empty-array')") is None
        assert not downloads
        assert not errors
        print("PASS empty copies are identified, protected or deleted without forced download")
    finally:
        context.close()


def test_every_copy_restore_entry_works(browser, url):
    errors = []
    context, page = new_page(browser, errors, [])
    try:
        main_project = p1_project("restore-main", "主数据项目")
        draft_project = p1_project("restore-draft", "草稿项目")
        ack_project = p1_project("restore-ack", "确认快照项目")
        emergency_project = p1_project("restore-emergency", "应急副本项目")
        backup_project = p1_project("restore-backup", "普通备份项目")
        seed_local_projects(page, url, [main_project, meta_project()])
        page.evaluate(
            "({draft, ack, emergency, backup}) => { localStorage.setItem('planflow-v2-cloud-draft:local', JSON.stringify({schemaVersion:1,userId:'local',baseVersion:0,localRev:1,savedAt:'2026-12-04T00:00:00.000Z',writerTabId:'tab',stamp:'s',projects:draft})); localStorage.setItem('planflow-v2-cloud-ack:local', JSON.stringify({schemaVersion:1,userId:'local',version:1,updatedAt:'2026-12-04T00:00:00.000Z',projects:ack})); localStorage.setItem('planflow-v2-cloud-draft-emergency:local:tab', JSON.stringify({schemaVersion:1,userId:'local',baseVersion:0,localRev:1,savedAt:'2026-12-04T00:00:00.000Z',writerTabId:'tab',stamp:'e',projects:emergency})); localStorage.setItem('planflow-v1-backup-restore', JSON.stringify(backup)) }",
            {"draft": [draft_project], "ack": [ack_project], "emergency": [emergency_project], "backup": [backup_project]},
        )
        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        open_data_page(page)
        open_tab(page, "copies")

        def restore(key, expected):
            row = page.locator(f'[data-copy-key="{key}"]')
            assert row.get_by_role("button", name="恢复").is_enabled(), key
            row.get_by_role("button", name="恢复").click()
            modal = page.locator(".modal")
            modal.wait_for(timeout=5000)
            assert "当前项目" in modal.inner_text() and "副本项目" in modal.inner_text()
            modal.locator("input[type=checkbox]").check()
            modal.get_by_role("button", name="确认恢复").click()
            page.wait_for_selector(".modal", state="detached", timeout=8000)
            page.wait_for_timeout(300)
            assert any(item["id"] == expected for item in stored_projects(page)), (key, expected)

        restore("planflow-v1-projects", "restore-main")
        page.wait_for_selector(".toast", timeout=5000)
        assert any(text in page.locator(".toast").inner_text() for text in ("无需恢复", "副本已恢复"))
        restore("planflow-v2-cloud-draft:local", "restore-draft")
        restore("planflow-v2-cloud-ack:local", "restore-ack")
        restore("planflow-v2-cloud-draft-emergency:local:tab", "restore-emergency")
        restore("planflow-v1-backup-restore", "restore-backup")
        assert not errors
        print("PASS main, draft, ACK, emergency and backup restore entries all work")
    finally:
        context.close()


def test_checkbox_uses_checkmark_style(browser, url):
    errors = []
    context, page = new_page(browser, errors, [])
    try:
        project = p1_project("checkbox-p", "选择框项目", manual=1, actual=1 + 60 / 3600)
        seed_local_projects(page, url, [project, meta_project({"timeEntries": many_time_entries(project, count=1, ghost=0)})])
        open_data_page(page)
        open_tab(page, "history")
        custom = page.locator(".data-record-row .custom-check").first
        opacity_before = page.evaluate("el => getComputedStyle(el, '::after').opacity", custom.element_handle())
        assert opacity_before == "0", opacity_before
        page.locator(".data-record-row .check-row").first.click()
        page.wait_for_timeout(150)
        opacity_after = page.evaluate("el => getComputedStyle(el, '::after').opacity", custom.element_handle())
        assert opacity_after == "1", opacity_after
        radius = page.evaluate("el => getComputedStyle(el).borderRadius", custom.element_handle())
        assert "50%" not in radius
        print("PASS data management checkboxes render square checkmarks, not radio dots")
    finally:
        context.close()



def test_history_search_filters_and_pagination(browser, url):
    errors = []
    context, page = new_page(browser, errors, [])
    try:
        project = p1_project("page-project", "分页项目", manual=0, actual=25 * 60 / 3600)
        entries = []
        for index in range(25):
            entries.append(time_entry(
                f"page-{index}", project["stages"][0]["tasks"][0]["id"], project["id"], project["stages"][0]["id"],
                60, f"2026-01-{(index % 25) + 1:02d}T10:00:00.000Z", f"2026-01-{(index % 25) + 1:02d}T10:01:00.000Z",
                taskTitle=f"分页任务 {index + 1:02d}",
            ))
        seed_local_projects(page, url, [project, meta_project({"timeEntries": entries})])
        open_data_page(page)
        open_tab(page, "history")
        assert page.locator("[data-history-id]").count() == 10
        assert "共 25 条" in page.locator(".data-pagination").inner_text()
        page.get_by_role("button", name="下一页").click()
        page.wait_for_timeout(200)
        assert page.locator("[data-history-id]").count() == 10
        page.locator('input[aria-label="搜索历史记录"]').fill("分页任务 25")
        page.wait_for_timeout(250)
        assert page.locator("[data-history-id]").count() == 1
        assert "分页任务 25" in page.locator("[data-history-id]").inner_text()
        page.locator('input[aria-label="搜索历史记录"]').fill("")
        page.wait_for_timeout(200)
        page.locator('select[aria-label="按任务筛选"]').select_option(index=1)
        page.wait_for_timeout(250)
        assert "共 25 条" in page.locator(".data-pagination").inner_text()
        assert page.locator("[data-history-id]").count() == 10
        assert not errors
        print("PASS history search, project/task filtering and pagination work")
    finally:
        context.close()


def test_mobile_390_layout(browser, url):
    errors = []
    context = browser.new_context(viewport={"width": 390, "height": 844}, accept_downloads=True)
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    try:
        seed_local_projects(page, url, [p1_project("m-arch", "移动归档", status="archived"), meta_project({"timeEntries": many_time_entries(p1_project("m-p", "移动项目"), count=3, ghost=1)})])
        open_mobile_data_page(page)
        assert page.locator('[data-archive-project="m-arch"]').is_visible()
        page.locator('button[data-data-tab="history"]').click()
        page.wait_for_timeout(250)
        assert page.locator('[data-data-panel="history"]').is_visible()
        page.locator('button[data-data-tab="copies"]').click()
        page.wait_for_timeout(250)
        assert page.locator('[data-data-panel="copies"]').is_visible()
        widths = page.evaluate("({scroll: document.documentElement.scrollWidth, inner: window.innerWidth})")
        assert widths["scroll"] <= widths["inner"] + 1, widths
        assert not errors
        print("PASS 390px data management page has working tabs and no horizontal overflow")
    finally:
        context.close()


def test_cloud_draft_restore_enters_sync_queue(browser, cloud_url):
    reset_state()
    uid = "up8draftrestore"
    STATE["data"][uid] = [p1_project("cloud-before", "云端原项目")]
    restored = p1_project("cloud-draft-restored", "草稿恢复项目")
    errors = []
    context, page = new_page(browser, errors, [])
    try:
        page.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, f"{uid}@test.com")
        page.wait_for_selector(".sync-status:has-text('已同步')", timeout=10000)
        draft_key = f"planflow-v2-cloud-draft:{uid}"
        page.evaluate(
            "({key, uid, projects}) => localStorage.setItem(key, JSON.stringify({schemaVersion:1,userId:uid,baseVersion:0,localRev:1,savedAt:'2026-12-04T00:00:00.000Z',writerTabId:'manual',stamp:'manual',projects}))",
            {"key": draft_key, "uid": uid, "projects": [restored]},
        )
        open_data_page(page)
        open_tab(page, "copies")
        row = page.locator(f'[data-copy-key="{draft_key}"]')
        row.get_by_role("button", name="恢复").click()
        modal = page.locator(".modal")
        modal.locator("input[type=checkbox]").check()
        modal.get_by_role("button", name="确认恢复").click()
        page.wait_for_selector(".modal", state="detached", timeout=8000)
        wait_until(lambda: any(item["id"] == "cloud-draft-restored" for item in STATE["data"][uid]), 15, "draft restore uploaded")
        page.wait_for_selector(".sync-status:has-text('已同步')", timeout=15000)
        assert not errors
        print("PASS cloud draft restore enters the existing sync queue")
    finally:
        context.close()


def test_cloud_offline_delete_is_blocked(browser, cloud_url):
    reset_state()
    uid = "up8offline"
    STATE["data"][uid] = [p1_project("cloud-arch", "云端归档", status="archived")]
    errors = []
    context, page = new_page(browser, errors, [])
    try:
        page.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, f"{uid}@test.com")
        page.wait_for_selector(".sync-status:has-text('已同步')", timeout=10000)
        open_data_page(page)
        context.set_offline(True)
        page.evaluate("window.dispatchEvent(new Event('offline'))")
        page.wait_for_selector(".sync-status:has-text('离线')", timeout=8000)
        page.locator('[data-archive-project="cloud-arch"]').get_by_role("button", name="永久删除").click()
        modal = page.locator(".modal")
        modal.locator("input[type=checkbox]").check()
        modal.get_by_role("button", name="永久删除", exact=True).click()
        page.wait_for_selector("[data-project-delete-result]", timeout=8000)
        assert "离线状态无法完成云端写入" in modal.inner_text()
        assert any(item["id"] == "cloud-arch" for item in STATE["data"][uid])
        assert not errors
        print("PASS cloud permanent delete is blocked offline with a concrete reason")
    finally:
        context.close()


def test_empty_cloud_ack_can_be_cleaned(browser, cloud_url):
    reset_state()
    uid = "up8emptyack"
    STATE["data"][uid] = [p1_project("cloud-empty-ack", "空确认项目")]
    errors, downloads = [], []
    context, page = new_page(browser, errors, [])
    page.on("download", lambda item: downloads.append(item))
    try:
        page.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, f"{uid}@test.com")
        page.wait_for_selector(".sync-status:has-text('已同步')", timeout=10000)
        ack_key = f"planflow-v2-cloud-ack:{uid}"
        page.evaluate(
            "({key, uid}) => localStorage.setItem(key, JSON.stringify({schemaVersion:1,userId:uid,version:1,updatedAt:null,projects:[]}))",
            {"key": ack_key, "uid": uid},
        )
        open_data_page(page)
        open_tab(page, "copies")
        row = page.locator(f'[data-copy-key="{ack_key}"]')
        assert "空副本" in row.inner_text()
        assert row.get_by_role("button", name="删除").is_enabled()
        row.get_by_role("button", name="删除").click()
        modal = page.locator(".modal")
        modal.locator("input[type=checkbox]").check()
        modal.get_by_role("button", name="永久删除").click()
        page.wait_for_selector(".modal", state="detached", timeout=8000)
        page.wait_for_selector(".toast:has-text('本地副本已永久删除')", timeout=5000)
        assert page.evaluate("(key) => localStorage.getItem(key)", ack_key) is None
        assert not downloads
        assert not errors
        print("PASS an empty cloud ACK snapshot can be safely cleaned")
    finally:
        context.close()


def test_cloud_delete_retry_cas_and_stale_draft(browser, cloud_url):
    reset_state()
    uid = "up8cas"
    project = p1_project("cloud-delete", "云端待删除", status="archived")
    STATE["data"][uid] = [project, meta_project({"timeEntries": many_time_entries(project, count=2, ghost=1)})]
    old_projects = json.dumps(STATE["data"][uid], ensure_ascii=False)
    errors = []
    context, page = new_page(browser, errors, [])
    try:
        page.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, f"{uid}@test.com")
        page.wait_for_selector(".sync-status:has-text('已同步')", timeout=10000)
        open_data_page(page)

        STATE["versions"][uid] = STATE["versions"].get(uid, 0) + 3
        STATE["post_fail"] = 1
        page.locator('[data-archive-project="cloud-delete"]').get_by_role("button", name="永久删除").click()
        modal = page.locator(".modal")
        modal.locator("input[type=checkbox]").check()
        modal.get_by_role("button", name="永久删除", exact=True).click()
        page.wait_for_selector(".modal", state="detached", timeout=8000)

        wait_until(lambda: not any(item["id"] == "cloud-delete" for item in STATE["data"][uid]), 20, "cloud deletion retry")
        wait_until(lambda: page.locator(".sync-status").inner_text().strip().startswith("已同步"), 15, "sync saved")
        cloud_meta = next(item for item in STATE["data"][uid] if item["id"] == "__planflow_meta__")["planflowMeta"]
        assert any(item["id"] == "cloud-delete" and item["kind"] == "project" for item in cloud_meta["tombstones"])

        draft_key = f"planflow-v2-cloud-draft:{uid}"
        draft = {
            "schemaVersion": 1, "userId": uid, "baseVersion": 0, "localRev": 999,
            "savedAt": "2026-12-03T00:00:00.000Z", "writerTabId": "stale-tab", "stamp": "stale",
            "projects": json.loads(old_projects),
        }
        page.evaluate(
            "({key, value}) => { localStorage.setItem(key, value); window.dispatchEvent(new StorageEvent('storage', {key, newValue: value, storageArea: localStorage})) }",
            {"key": draft_key, "value": json.dumps(draft, ensure_ascii=False)},
        )
        page.wait_for_timeout(1200)
        wait_until(lambda: not any(item["id"] == "cloud-delete" for item in STATE["data"][uid]), 10, "stale draft filtered")

        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_timeout(2000)
        open_data_page(page)
        assert page.locator('[data-archive-project="cloud-delete"]').count() == 0

        page.locator('.sidebar .nav-item[data-nav="退出登录"]').click()
        page.wait_for_timeout(500)
        login(page, f"{uid}@test.com")
        wait_until(lambda: page.locator(".sync-status").inner_text().strip().startswith(("已同步", "已连接")), 15, "re-login sync")
        open_data_page(page)
        assert page.locator('[data-archive-project="cloud-delete"]').count() == 0
        assert not errors
        print("PASS cloud delete retries after failure and survives CAS, reload, re-login and stale drafts")
    finally:
        context.close()


def main():
    mock_port = free_port()
    server = QuietServer(("127.0.0.1", mock_port), MockHandler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    local_proc = None
    cloud_proc = None
    try:
        local_port = free_port()
        local_proc = start_vite(local_port)
        cloud_port = free_port()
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
                test_archive_restore_and_permanent_delete(browser, local_url)
                test_time_cleanup_real_delete_and_summary(browser, local_url)
                test_optional_export_and_cancel(browser, local_url)
                test_export_failure_stops_until_skip(browser, local_url)
                test_cancel_confirmation_changes_nothing(browser, local_url)
                test_local_write_failure_keeps_old_state(browser, local_url)
                test_checkin_cleanup_summary(browser, local_url)
                test_copy_center_export_delete_and_restore(browser, local_url)
                test_legacy_cleanup_logs_are_removed(browser, local_url)
                test_empty_copies_are_classified_and_deletable(browser, local_url)
                test_every_copy_restore_entry_works(browser, local_url)
                test_checkbox_uses_checkmark_style(browser, local_url)
                test_history_search_filters_and_pagination(browser, local_url)
                test_mobile_390_layout(browser, local_url)
                test_cloud_draft_restore_enters_sync_queue(browser, cloud_url)
                test_cloud_offline_delete_is_blocked(browser, cloud_url)
                test_empty_cloud_ack_can_be_cleaned(browser, cloud_url)
                test_cloud_delete_retry_cas_and_stale_draft(browser, cloud_url)
            finally:
                browser.close()
        print("ALL PHASE 8 P1 E2E TESTS PASSED")
    finally:
        if cloud_proc:
            stop_process(cloud_proc)
        if local_proc:
            stop_process(local_proc)
        server.shutdown()


if __name__ == "__main__":
    main()
