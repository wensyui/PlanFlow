"""P1-5 smart daily plan E2E: mocked AI stream, preview, confirmation, cancel.

No real DeepSeek/Supabase request is made.
"""

import copy
import sys
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))

from phase1_fixes import (  # noqa: E402
    MockHandler, QuietServer, STATE, free_port, login, new_page, reset_state,
    start_vite, stop_process, valid_project, wait_app,
)
from phase36_ai_assistant import install_ai_routes, open_assistant, wait_cloud  # noqa: E402

USER_EMAIL = "ai-user@test.com"
DATE = "2026-12-12"


def fixture():
    project = valid_project("sched-p1", "智能排期项目", "待排期任务一")
    stage = project["stages"][0]
    base = stage["tasks"][0]
    base["allowParallel"] = True  # Independent tasks for split/overlap checks.
    first = copy.deepcopy(base)
    first["id"] = "sched-p1-t1"
    first["title"] = "待排期任务一"
    second = copy.deepcopy(base)
    second["id"] = "sched-p1-t2"
    second["title"] = "待排期任务二"
    third = copy.deepcopy(base)
    third["id"] = "sched-p1-t3"
    third["title"] = "已有时间块"
    third["plannedStart"] = f"{DATE}T10:00"
    third["plannedEnd"] = f"{DATE}T11:00"
    fourth = copy.deepcopy(base)
    fourth["id"] = "sched-p1-t4"
    fourth["title"] = "待排期任务四"
    fifth = copy.deepcopy(base)
    fifth["id"] = "sched-p1-t5"
    fifth["title"] = "待排期任务五"
    stage["tasks"] = [first, second, third, fourth, fifth]
    return [project]


def operation(blocks, proposal_id):
    return {
        "proposal_id": proposal_id,
        "operation": {
            "type": "schedule.plan",
            "target": {},
            "changes": {
                "date": DATE,
                "windows": [{"start": "09:00", "end": "10:00"}, {"start": "14:00", "end": "16:00"}],
                "blocks": blocks,
            },
        },
    }


def block(task_id, start, end):
    return {
        "projectId": "sched-p1",
        "stageId": "sched-p1-s1",
        "taskId": task_id,
        "start": f"{DATE}T{start}",
        "end": f"{DATE}T{end}",
    }


def planned_at(task_id):
    def check(projects):
        for project in projects:
            for stage in project["stages"]:
                for task in stage["tasks"]:
                    if task["id"] == task_id:
                        return task.get("plannedStart", ""), task.get("plannedEnd", "")
        return None
    return check


def planned_slots(task_id):
    def check(projects):
        for project in projects:
            for stage in project["stages"]:
                for task in stage["tasks"]:
                    if task["id"] == task_id:
                        return task.get("plannedSlots") or []
        return []
    return check


def test_schedule_preview_confirm_cancel_and_conflict(browser, url, state):
    context, page = new_page(browser, [], [])
    try:
        install_ai_routes(context, state)
        open_assistant(page, url)
        login(page, USER_EMAIL)
        page.wait_for_selector("text=服务端已启用", timeout=10000)

        state.update(operation([
            block("sched-p1-t1", "09:00", "09:30"),
            block("sched-p1-t1", "14:00", "14:30"),
            block("sched-p1-t4", "15:00", "15:30"),
        ], "op-schedule-1"))
        page.locator(".ai-assistant-composer textarea").fill("帮我安排 2026-12-12 上午和下午的任务")
        page.get_by_role("button", name="发送").click()
        page.wait_for_selector("[data-ai-schedule-preview]", timeout=15000)
        preview = page.locator("[data-ai-schedule-preview]").last
        text = preview.inner_text()
        assert "智能每日计划" in text and DATE in text, text
        assert "09:00–10:00、14:00–16:00" in text, text
        assert "待排期任务一" in text and "智能排期项目" in text, text
        assert "09:00–09:30" in text and "14:00–14:30" in text and "15:00–15:30" in text, text
        assert "预计" in text, text

        preview.get_by_role("button", name="确认排期").click()
        page.wait_for_selector('[data-ai-operation-state="applied"]', timeout=10000)
        assert wait_cloud(lambda projects: planned_slots("sched-p1-t1")(projects) == [
            {"start": f"{DATE}T09:00", "end": f"{DATE}T09:30"},
            {"start": f"{DATE}T14:00", "end": f"{DATE}T14:30"},
        ])
        assert wait_cloud(lambda projects: planned_at("sched-p1-t4")(projects) == (f"{DATE}T15:00", f"{DATE}T15:30"))

        # Cancel a second valid batch and verify no task is written.
        state.update(operation([block("sched-p1-t5", "15:45", "16:00")], "op-schedule-2"))
        page.locator(".ai-assistant-composer textarea").fill("帮我重新安排待排期任务二")
        page.get_by_role("button", name="发送").click()
        page.wait_for_selector("[data-ai-schedule-preview]", timeout=15000)
        preview = page.locator("[data-ai-schedule-preview]").last
        preview.get_by_role("button", name="取消").click()
        page.wait_for_selector("text=已取消，不会写入任何数据。", timeout=8000)
        assert planned_at("sched-p1-t5")(STATE["data"]["ai-user"]) == ("", "")

        # Existing block conflict must fail before a preview/write.
        state.update(operation([block("sched-p1-t2", "14:45", "15:45")], "op-schedule-3"))
        page.locator(".ai-assistant-composer textarea").fill("再安排一次冲突时段")
        page.get_by_role("button", name="发送").click()
        page.wait_for_selector(".ai-op-empty.error", timeout=15000)
        assert "时间冲突" in page.locator(".ai-op-empty.error").last.inner_text()
        assert page.locator("[data-ai-schedule-preview]").count() == 0
        print("PASS smart daily plan preview, confirm, cancel and conflict")
    finally:
        context.close()


def main():
    mock_port = free_port()
    server = QuietServer(("127.0.0.1", mock_port), MockHandler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    proc = None
    try:
        reset_state()
        STATE["data"]["ai-user"] = fixture()
        state = {
            "chat_requests": [],
            "messages": [],
            "generation": 1,
            "cleared": 0,
            "operation": None,
            "proposal_id": None,
        }
        port = free_port()
        proc = start_vite(port, {
            "VITE_SUPABASE_URL": f"http://127.0.0.1:{mock_port}",
            "VITE_SUPABASE_ANON_KEY": "test-anon-key",
            "VITE_AI_LAB_ENABLED": "true",
            "VITE_AI_WRITE_LAB_ENABLED": "true",
        })
        url = f"http://localhost:{port}"
        with sync_playwright() as playwright:
            try:
                browser = playwright.chromium.launch(channel="chrome", headless=True)
            except Exception:
                browser = playwright.chromium.launch(headless=True)
            try:
                test_schedule_preview_confirm_cancel_and_conflict(browser, url, state)
            finally:
                browser.close()
        print("ALL SMART DAILY PLAN E2E TESTS PASSED")
    finally:
        if proc is not None:
            stop_process(proc)
        server.shutdown()


if __name__ == "__main__":
    main()
