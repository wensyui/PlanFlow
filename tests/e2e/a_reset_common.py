"""A-only reset helpers shared by the real runner and local Mock tests.

A keeps its Auth UID. The reset target is one minimal project plus an empty
plan meta record. This module contains no Supabase calls and performs no writes.
"""

import copy
import json
from datetime import datetime, timezone
from pathlib import Path

from phase1_fixes import valid_project
from phase8_p1 import meta_project

A_CLEAN_ID = "a-clean"
A_CLEAN_TITLE = "A隔离测试项目"
A_CLEAN_TASK = "A任务"
A_BACKUP_DIR = Path(__file__).resolve().parent / ".a-backups"


def empty_meta_project():
    meta = meta_project()
    meta["description"] = "周复盘、计时与专注记录（系统保留）"
    meta["category"] = "系统"
    meta["status"] = "archived"
    meta["isDemo"] = False
    meta["isTemplate"] = False
    meta["isSystem"] = True
    plan_meta = meta["planflowMeta"]
    plan_meta["schemaVersion"] = 1
    plan_meta["reviews"] = []
    plan_meta["timeEntries"] = []
    plan_meta["focusSessions"] = []
    plan_meta["activeTimer"] = None
    plan_meta["activePomodoro"] = None
    plan_meta["pomodoroSettings"] = {
        "focusMinutes": 25, "shortBreakMinutes": 5,
        "longBreakMinutes": 15, "longBreakEvery": 4,
    }
    plan_meta["checkinTasks"] = []
    plan_meta["checkinRecords"] = []
    plan_meta["tombstones"] = []
    plan_meta["hourlySummaries"] = []
    plan_meta["checkinSummaries"] = []
    plan_meta.pop("legacyReviewsMigrated", None)
    plan_meta.pop("cleanupLogs", None)
    return meta


def clean_projects():
    project = valid_project(A_CLEAN_ID, A_CLEAN_TITLE, A_CLEAN_TASK)
    project["isDemo"] = False
    project["isTemplate"] = False
    project["isSystem"] = False
    return [project, empty_meta_project()]


def meta_of(projects):
    return next((p for p in projects if isinstance(p, dict) and p.get("id") == "__planflow_meta__"), None)


def project_ids(projects):
    return sorted(p.get("id") for p in projects
                  if isinstance(p, dict) and p.get("id") and p.get("id") != "__planflow_meta__")


def tombstone_keys(projects):
    pm = (meta_of(projects) or {}).get("planflowMeta") or {}
    return sorted(f"{t.get('kind')}:{t.get('id')}" for t in (pm.get("tombstones") or [])
                  if isinstance(t, dict))


def parse_iso(value):
    if not isinstance(value, str) or not value:
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None


def branch_for(projects, now=None):
    """Return S if login will auto-settle an expired activePomodoro, else N."""
    plan_meta = (meta_of(projects) or {}).get("planflowMeta") or {}
    active = plan_meta.get("activePomodoro")
    if plan_meta.get("activeTimer"):
        raise RuntimeError("A has activeTimer; reset branch is unsafe")
    if not active:
        return "N"
    ends_at = parse_iso(active.get("endsAt"))
    if ends_at is None:
        return "N"
    current = now or datetime.now(timezone.utc)
    return "S" if ends_at <= current else "N"


def budget(start_version, branch):
    if branch == "S":
        return {"start": start_version, "success": 2, "cas_false": 0, "end": start_version + 2,
                "phases": ["login-settle", "reset-import"]}
    if branch == "N":
        return {"start": start_version, "success": 1, "cas_false": 0, "end": start_version + 1,
                "phases": ["reset-import"]}
    raise ValueError(f"unknown branch: {branch}")


def backup_payload(user_id, row, captured_at=None):
    if not isinstance(row, dict):
        raise RuntimeError("A backup row is missing")
    return {
        "account": "A",
        "captured_at": captured_at or datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ"),
        "row": copy.deepcopy(row),
    }


def validate_backup(payload, expected_user_id):
    if not isinstance(payload, dict) or payload.get("account") != "A":
        raise RuntimeError("A backup account must be A")
    row = payload.get("row")
    if not isinstance(row, dict):
        raise RuntimeError("A backup row is missing")
    if row.get("user_id") != expected_user_id:
        raise RuntimeError("A backup user_id mismatch")
    if not isinstance(row.get("projects"), list):
        raise RuntimeError("A backup projects is not a list")
    if meta_of(row["projects"]) is None:
        raise RuntimeError("A backup has no __planflow_meta__")
    return row


def restore_projects(payload, expected_user_id=None):
    row = validate_backup(payload, expected_user_id) if expected_user_id else payload.get("row")
    if not isinstance(row, dict) or not isinstance(row.get("projects"), list):
        raise RuntimeError("A backup row is invalid")
    return copy.deepcopy(row["projects"])


def validate_clean_projects(projects):
    ids = project_ids(projects)
    if ids != [A_CLEAN_ID]:
        raise RuntimeError(f"A clean project_ids={ids}, expected ['{A_CLEAN_ID}']")
    meta = meta_of(projects)
    if meta is None:
        raise RuntimeError("A clean target has no __planflow_meta__")
    pm = meta.get("planflowMeta") or {}
    if pm.get("activeTimer") is not None or pm.get("activePomodoro") is not None:
        raise RuntimeError("A clean target has active timer/pomodoro")
    if tombstone_keys(projects) != []:
        raise RuntimeError(f"A clean target has tombstones: {tombstone_keys(projects)}")
    for key in ("reviews", "timeEntries", "focusSessions", "checkinTasks",
                "checkinRecords", "hourlySummaries", "checkinSummaries"):
        if pm.get(key) not in ([], None):
            raise RuntimeError(f"A clean target meta.{key} is not empty")
    if any(project.get("isDemo") for project in projects if isinstance(project, dict)):
        raise RuntimeError("A clean target must not contain demo data")
    return True


def write_backup(path, payload):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    read_back = json.loads(path.read_text(encoding="utf-8"))
    if json.dumps(read_back, ensure_ascii=False, sort_keys=True) != json.dumps(payload, ensure_ascii=False, sort_keys=True):
        raise RuntimeError("A backup read-back mismatch")
    return path
