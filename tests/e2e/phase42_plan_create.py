"""P1-5 smart task breakdown E2E: mocked AI stream, editable plan tree, confirm and cancel.

No real DeepSeek/Supabase request is made.
"""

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
DATA_KEY = "ai-user"
START = "2026-12-15"
END = "2027-03-01"


def fixture():
    project = valid_project("keep-p1", "已有项目", "已有任务")
    return [project]


def plan_operation(proposal_id, title="考研复习计划"):
    return {
        "proposal_id": proposal_id,
        "operation": {
            "type": "plan.create",
            "target": {},
            "changes": {
                "title": title,
                "startDate": START,
                "endDate": END,
                "stages": [
                    {
                        "title": "基础阶段",
                        "tasks": [
                            {
                                "title": "数学基础",
                                "dueDate": "2026-12-31",
                                "priority": "high",
                                "estimatedHours": 20,
                                "subtasks": [{
                                    "title": "高数",
                                    "subtasks": [{
                                        "title": "极限",
                                        "subtasks": [{"title": "极限习题"}],
                                    }],
                                }],
                            },
                            {
                                "title": "英语单词",
                                "dueDate": "2026-12-30",
                                "priority": "medium",
                                "estimatedHours": 10,
                            },
                        ],
                    },
                    {
                        "title": "强化阶段",
                        "tasks": [{
                            "title": "真题训练",
                            "dueDate": "2027-02-20",
                            "priority": "high",
                            "estimatedHours": 30,
                            "subtasks": [{"title": "数学真题"}],
                        }],
                    },
                ],
            },
        },
    }


def find_project(title):
    def check(projects):
        return next((project for project in projects if project.get("title") == title), None)
    return check


def test_plan_preview_edit_confirm_and_cancel(browser, url, state):
    context, page = new_page(browser, [], [])
    try:
        install_ai_routes(context, state)
        open_assistant(page, url)
        login(page, USER_EMAIL)
        page.wait_for_selector("text=服务端已启用", timeout=10000)

        state.update(plan_operation("op-plan-1"))
        page.locator(".ai-assistant-composer textarea").fill("帮我制定一个考研复习计划，拆解成阶段、任务和子任务")
        page.get_by_role("button", name="发送").click()
        page.wait_for_selector("[data-ai-plan-preview]", timeout=15000)
        preview = page.locator("[data-ai-plan-preview]").last
        text = preview.inner_text()
        assert "智能任务拆解" in text, text
        assert "2 个阶段 · 3 个任务 · 4 个子任务" in text, text
        assert preview.locator('input[aria-label="项目标题"]').input_value() == "考研复习计划"
        assert preview.locator('input[aria-label="项目开始日期"]').input_value() == START
        assert preview.locator('input[aria-label="项目结束日期"]').input_value() == END
        assert preview.locator('input[aria-label="阶段 1 标题"]').input_value() == "基础阶段"
        assert preview.locator('input[aria-label="阶段 1 任务 1 截止日期"]').input_value() == "2026-12-31"
        assert preview.locator('select[aria-label="阶段 1 任务 1 优先级"]').input_value() == "high"
        assert preview.locator('input[aria-label="阶段 1 任务 1 预计耗时"]').input_value() == "20"
        assert preview.locator('input[aria-label="阶段 1 任务 1 子任务 1.1.1 标题"]').input_value() == "极限习题"

        preview.locator('input[aria-label="项目标题"]').fill("考研复习计划（已调整）")
        preview.locator('input[aria-label="项目开始日期"]').fill("2026-12-16")
        preview.locator('input[aria-label="项目结束日期"]').fill("2027-03-10")
        preview.locator('input[aria-label="阶段 1 标题"]').fill("基础阶段（已调整）")
        preview.locator('input[aria-label="阶段 1 任务 1 标题"]').fill("数学基础（已调整）")
        preview.locator('input[aria-label="阶段 1 任务 1 截止日期"]').fill("2027-01-05")
        preview.locator('button[aria-label="阶段 1 任务 1 优先级"]').click()
        page.locator("button.select-option", has_text="低优先级").click()
        preview.locator('input[aria-label="阶段 1 任务 1 预计耗时"]').fill("42")
        preview.locator('input[aria-label="阶段 1 任务 1 子任务 1 标题"]').fill("高等数学")
        preview.locator('input[aria-label="阶段 1 任务 1 子任务 1.1 标题"]').fill("极限（已调整）")
        preview.locator('input[aria-label="阶段 1 任务 1 子任务 1.1.1 标题"]').fill("极限习题（已调整）")

        assert preview.get_by_role("button", name="不创建", exact=True).get_attribute("aria-pressed") == "true"
        preview.get_by_role("button", name="周一至周五").click()
        preview.get_by_role("button", name="确认创建").click()
        page.wait_for_selector('[data-ai-operation-state="applied"]', timeout=10000)
        assert wait_cloud(lambda projects: find_project("考研复习计划（已调整）")(projects) is not None)

        assert wait_cloud(lambda projects: any(
            item.get("title") == "考研复习计划（已调整）" and item.get("weekdaysOnly") is True
            for p in projects for item in p.get("planflowMeta", {}).get("checkinTasks", [])
        ))

        def edited_project(projects):
            project = find_project("考研复习计划（已调整）")(projects)
            if not project:
                return False
            if project.get("startDate") != "2026-12-16" or project.get("endDate") != "2027-03-10":
                return False
            if len(project.get("stages", [])) != 2:
                return False
            stage = project["stages"][0]
            if stage.get("title") != "基础阶段（已调整）" or len(stage.get("tasks", [])) != 2:
                return False
            task = stage["tasks"][0]
            if task.get("title") != "数学基础（已调整）":
                return False
            if task.get("dueDate") != "2027-01-05" or task.get("priority") != "low":
                return False
            if task.get("estimatedHours") != 42 or task.get("status") != "todo":
                return False
            subtasks = task.get("subtasks", [])
            if not subtasks or subtasks[0].get("title") != "高等数学":
                return False
            if subtasks[0].get("children", [{}])[0].get("title") != "极限（已调整）":
                return False
            return subtasks[0]["children"][0].get("children", [{}])[0].get("title") == "极限习题（已调整）"
        assert wait_cloud(edited_project)

        assert find_project("已有项目")(STATE["data"][DATA_KEY]) is not None, "existing project changed or disappeared"

        # Cancel a second valid plan and verify no project is written.
        state.update(plan_operation("op-plan-2", "第二个计划"))
        page.locator(".ai-assistant-composer textarea").fill("再帮我制定一个第二个计划")
        page.get_by_role("button", name="发送").click()
        page.wait_for_selector("[data-ai-plan-preview]", timeout=15000)
        preview = page.locator("[data-ai-plan-preview]").last
        preview.get_by_role("button", name="取消").click()
        page.wait_for_selector("text=已取消，不会写入任何数据。", timeout=8000)
        assert find_project("第二个计划")(STATE["data"][DATA_KEY]) is None
        saved = STATE["data"][DATA_KEY]
        assert len([p for p in saved if not p.get("isSystem")]) == 2
        assert sum(len(p.get("planflowMeta", {}).get("checkinTasks", [])) for p in saved) == 1
        state.update(plan_operation("op-plan-3", "学习初稿"))
        page.get_by_label("AI 助手输入框").fill("帮我制定一个英语学习计划，每天一小时，周末休息，持续八周")
        page.get_by_role("button", name="发送", exact=True).click()
        page.locator('[data-ai-plan-preview]').wait_for()
        state.update(plan_operation("op-plan-4", "学习修订稿"))
        page.get_by_label("AI 助手输入框").fill("每天改为两小时")
        page.get_by_role("button", name="发送", exact=True).click()
        page.wait_for_function("""() => Array.from(document.querySelectorAll('[aria-label="项目标题"]')).some(el => el.value === '学习修订稿')""")
        assert page.locator("[data-ai-plan-preview]").count() == 1
        revised = state["chat_requests"][-1]["question"]
        assert all(value in revised for value in ["每天 2 小时", "持续 8 周", "周末休息", "英语"]), revised
        assert "每天 1 小时" not in revised
        assert find_project("学习初稿")(STATE["data"][DATA_KEY]) is None
        print("PASS smart task breakdown preview, edit, confirm, cancel and revision")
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
                test_plan_preview_edit_confirm_and_cancel(browser, url, state)
            finally:
                browser.close()
        print("ALL SMART TASK BREAKDOWN E2E TESTS PASSED")
    finally:
        if proc is not None:
            stop_process(proc)
        server.shutdown()


if __name__ == "__main__":
    main()
