"""Local Mock regression for Phase 26 C8 backup restore.

The product import path must preserve a full backup containing meta, all six
tombstone kinds, reviews, time entries, focus sessions, check-ins, summaries
and nested task data. A single import save is allowed; reload must not alter the
document or produce another save.

This test uses the local Mock Supabase server only. It never connects to real
Supabase and never writes real user data.

Run from the repository root:
    python tests/e2e/phase26_restore_roundtrip.py
"""

import json
import sys
import tempfile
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
    wait_app,
)


def restore_fixture():
    project = {
        "id": "restore-project",
        "title": "恢复项目",
        "description": "描述",
        "category": "个人项目",
        "color": "#123abc",
        "priority": "high",
        "status": "active",
        "startDate": "2026-01-01",
        "endDate": "2026-12-31",
        "isDemo": False,
        "pinned": True,
        "notes": "项目备注",
        "isTemplate": False,
        "isSystem": False,
        "stages": [{
            "id": "restore-stage",
            "title": "阶段",
            "description": "阶段描述",
            "startDate": "2026-01-02",
            "endDate": "2026-02-02",
            "tasks": [{
                "id": "restore-task",
                "title": "任务",
                "description": "任务描述",
                "status": "doing",
                "priority": "medium",
                "startDate": "2026-01-03",
                "dueDate": "2026-01-20",
                "estimatedHours": 8,
                "completionCriteria": "完成标准",
                "steps": ["步骤一", "步骤二"],
                "cautions": ["注意一"],
                "subtasks": [{
                    "id": "restore-sub-1",
                    "title": "子任务一",
                    "done": False,
                    "description": "子任务描述",
                    "children": [{"id": "restore-sub-2", "title": "子任务二", "done": True}],
                }],
                "notes": [{"id": "restore-note", "date": "2026-01-05", "content": "记录内容", "updatedAt": "2026-01-05T10:00:00.000Z"}],
                "resources": [{"id": "restore-res", "title": "资料", "url": "https://example.com"}],
                "actualHours": 3.5,
                "manualActualHours": 1.25,
                "focusSeconds": 5400,
                "tags": ["标签一", "标签二"],
                "completedAt": "2026-01-10",
                "importance": "high",
                "urgency": "low",
                "plannedStart": "2026-01-05T09:00",
                "plannedEnd": "2026-01-05T11:00",
                "customTaskField": {"keep": True},
            }],
            "customStageField": "keep-stage",
        }],
    }

    meta = {
        "schemaVersion": 1,
        "reviews": [{
            "id": "restore-review", "weekStart": "2026-01-05", "done": "完成", "unfinished": "未完成",
            "reasons": "原因", "next": "下一步", "createdAt": "2026-01-10T10:00:00.000Z",
            "updatedAt": "2026-01-10T11:00:00.000Z", "copiedFrom": "copy-review",
            "projectId": "restore-project", "projectTitle": "恢复项目",
        }],
        "timeEntries": [{
            "id": "restore-time", "taskId": "restore-task", "projectId": "restore-project", "stageId": "restore-stage",
            "startedAt": "2026-01-10T10:00:00.000Z", "endedAt": "2026-01-10T11:00:00.000Z", "seconds": 3600,
            "copiedFrom": "copy-time", "taskTitle": "任务", "projectTitle": "恢复项目", "stageTitle": "阶段",
            "source": "timer-conflict", "actualHoursApplied": True,
        }],
        "focusSessions": [{
            "id": "restore-focus", "taskId": "restore-task", "projectId": "restore-project", "stageId": "restore-stage",
            "mode": "focus", "startedAt": "2026-01-10T10:00:00.000Z", "endedAt": "2026-01-10T10:25:00.000Z",
            "minutes": 25, "completed": True, "copiedFrom": "copy-focus", "taskTitle": "任务",
            "projectTitle": "恢复项目", "stageTitle": "阶段", "seconds": 1500, "creditedSeconds": 1200,
        }],
        "activeTimer": None,
        "activePomodoro": None,
        "pomodoroSettings": {"focusMinutes": 25, "shortBreakMinutes": 5, "longBreakMinutes": 15, "longBreakEvery": 4},
        "checkinTasks": [{
            "id": "restore-checkin-task", "title": "常驻任务", "description": "常驻描述",
            "startDate": "2026-01-01", "endDate": "2026-12-31", "createdAt": "2026-01-01T00:00:00.000Z",
            "updatedAt": "2026-01-02T00:00:00.000Z", "copiedFrom": "copy-checkin-task",
        }],
        "checkinRecords": [{
            "id": "restore-checkin-record", "taskId": "restore-checkin-task", "date": "2026-01-05",
            "checkedAt": "2026-01-05T08:00:00.000Z", "copiedFrom": "copy-checkin-record",
            "timezoneOffsetMinutes": -480, "timeZone": "Asia/Shanghai",
        }],
        "tombstones": [
            {"id": "deleted-project", "kind": "project", "deletedAt": "2026-01-10T00:00:00.000Z"},
            {"id": "deleted-time", "kind": "timeEntry", "deletedAt": "2026-01-10T00:00:00.000Z"},
            {"id": "deleted-focus", "kind": "focusSession", "deletedAt": "2026-01-10T00:00:00.000Z"},
            {"id": "deleted-checkin-record", "kind": "checkinRecord", "deletedAt": "2026-01-10T00:00:00.000Z"},
            {"id": "deleted-checkin-task", "kind": "checkinTask", "deletedAt": "2026-01-10T00:00:00.000Z"},
            {"id": "deleted-review", "kind": "review", "deletedAt": "2026-01-10T00:00:00.000Z"},
        ],
        "hourlySummaries": [{
            "id": "restore-hourly", "month": "2026-01", "projectId": "restore-project", "stageId": "restore-stage",
            "taskId": "restore-task", "projectTitle": "恢复项目", "stageTitle": "阶段", "taskTitle": "任务",
            "seconds": 3600, "entryCount": 1, "entryIds": ["restore-time"], "entrySeconds": {"restore-time": 3600},
            "absorbedIntoTask": True, "firstStartedAt": "2026-01-10T10:00:00.000Z",
            "lastEndedAt": "2026-01-10T11:00:00.000Z", "generatedAt": "2026-01-10T11:01:00.000Z",
        }],
        "checkinSummaries": [{
            "id": "restore-checkin-summary", "month": "2026-01", "taskId": "restore-checkin-task",
            "taskTitle": "常驻任务", "checkedDays": 1, "checkedCount": 1, "dates": ["2026-01-05"],
            "recordIds": ["restore-checkin-record"], "firstDate": "2026-01-05", "lastDate": "2026-01-05",
            "generatedAt": "2026-01-10T00:00:00.000Z",
        }],
        "legacyReviewsMigrated": True,
    }

    meta_record = {
        "id": "__planflow_meta__", "title": "PlanFlow 计划数据",
        "description": "周复盘、计时与专注记录（系统保留）",
        "category": "系统", "color": "#6d75df", "priority": "low",
        "status": "archived", "startDate": "", "endDate": "", "stages": [],
        "isSystem": True, "isTemplate": False, "isDemo": False,
        "planflowMeta": meta,
    }
    return [project, meta_record]


def main():
    reset_state()
    uid = "up26restore"
    backup = restore_fixture()
    STATE["data"][uid] = []
    STATE["versions"][uid] = 5

    mock_port = free_port()
    server = QuietServer(("127.0.0.1", mock_port), MockHandler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    port = free_port()
    proc = None
    tmp_dir = Path(tempfile.mkdtemp(prefix="planflow-p26-restore-"))
    try:
        proc = start_vite(port, {
            "VITE_SUPABASE_URL": f"http://127.0.0.1:{mock_port}",
            "VITE_SUPABASE_ANON_KEY": "test-anon-key",
        })
        url = f"http://localhost:{port}"
        with sync_playwright() as playwright:
            try:
                browser = playwright.chromium.launch(channel="chrome", headless=True)
            except Exception:
                browser = playwright.chromium.launch(headless=True)
            errors = []
            context, page = new_page(browser, errors, [])
            try:
                page.goto(url, wait_until="domcontentloaded")
                wait_app(page)
                login(page, f"{uid}@test.com")
                page.wait_for_selector(".sync-status:has-text('已同步')", timeout=20000)

                page.get_by_role("button", name="设置与数据").first.click()
                page.wait_for_selector(".settings-panel", timeout=10000)
                backup_file = tmp_dir / "c-restore.json"
                backup_file.write_text(json.dumps(backup, ensure_ascii=False), encoding="utf-8")
                page.locator('input[type="file"]').set_input_files(str(backup_file))
                page.wait_for_selector("text=确认导入数据", timeout=10000)
                page.get_by_role("button", name="确认导入").click()
                page.wait_for_selector("text=确认导入数据", state="detached", timeout=10000)
                page.wait_for_selector(".sync-status:has-text('已同步')", timeout=20000)

                assert STATE["versions"][uid] == 6, STATE["versions"][uid]
                assert STATE["successful"] == 1, STATE["successful"]
                assert STATE["data"][uid] == backup, "imported cloud document must deep-equal backup"
                print("PASS import cloud document deep-equals full backup")

                page.reload(wait_until="domcontentloaded")
                wait_app(page)
                page.wait_for_selector(".sync-status:has-text('已同步')", timeout=20000)
                assert STATE["data"][uid] == backup, "reload must not alter imported backup"
                assert STATE["successful"] == 1, STATE["successful"]
                assert not errors, errors
                print("PASS reload keeps meta/tombstones/business fields unchanged; no extra save")
            finally:
                context.close()
                browser.close()
        print("ALL PHASE 26 RESTORE ROUND-TRIP TESTS PASSED")
    finally:
        if proc:
            stop_process(proc)
        server.shutdown()


if __name__ == "__main__":
    main()
