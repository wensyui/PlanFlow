"""Phase 7: read-only data and storage observability.

Run from the repository root:
    python tests/e2e/phase7_storage.py
"""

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
    seed_local_projects,
    start_vite,
    stop_process,
    valid_project,
    wait_app,
)


def stats_meta():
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
            "reviews": [{
                "id": "stats-review",
                "weekStart": "2026-11-30",
                "done": "完成统计验证",
                "unfinished": "",
                "reasons": "",
                "next": "",
                "createdAt": "2026-12-01T00:00:00.000Z",
                "projectId": "stats-project",
                "projectTitle": "统计项目",
            }],
            "timeEntries": [
                {"id": "stats-time-1", "taskId": "stats-project-t1", "projectId": "stats-project", "stageId": "stats-project-s1", "startedAt": "2026-12-03T08:00:00.000Z", "endedAt": "2026-12-03T09:00:00.000Z", "seconds": 3600},
                {"id": "stats-time-2", "taskId": "stats-project-t1", "projectId": "stats-project", "stageId": "stats-project-s1", "startedAt": "2026-12-03T09:00:00.000Z", "endedAt": "2026-12-03T09:30:00.000Z", "seconds": 1800},
            ],
            "focusSessions": [{
                "id": "stats-focus", "taskId": "stats-project-t1", "projectId": "stats-project", "stageId": "stats-project-s1",
                "mode": "focus", "startedAt": "2026-12-03T10:00:00.000Z", "endedAt": "2026-12-03T10:25:00.000Z", "minutes": 25, "completed": True,
            }],
            "activeTimer": None,
            "activePomodoro": None,
            "pomodoroSettings": {"focusMinutes": 25, "shortBreakMinutes": 5, "longBreakMinutes": 15},
            "checkinTasks": [{
                "id": "stats-checkin", "title": "统计打卡", "description": "", "startDate": "", "endDate": "",
                "createdAt": "2026-12-01T00:00:00.000Z",
            }],
            "checkinRecords": [
                {"id": "stats-checkin-r1", "taskId": "stats-checkin", "date": "2026-12-01", "checkedAt": "2026-12-01T08:00:00.000Z"},
                {"id": "stats-checkin-r2", "taskId": "stats-checkin", "date": "2026-12-02", "checkedAt": "2026-12-02T08:00:00.000Z"},
            ],
        },
    }


def stats_project(pid="stats-project", title="统计项目", note_size=0):
    project = valid_project(pid, title, "统计任务")
    task = project["stages"][0]["tasks"][0]
    task["subtasks"] = [
        {"id": f"{pid}-sub-1", "title": "执行清单一", "done": False, "children": [
            {"id": f"{pid}-sub-1-1", "title": "子项", "done": True},
        ]},
        {"id": f"{pid}-sub-2", "title": "执行清单二", "done": False},
    ]
    if note_size:
        task["notes"] = [{"id": f"{pid}-note", "date": "2026-12-03", "content": "x" * note_size}]
    return project


def open_settings(page):
    page.locator('.sidebar .nav-item[data-nav="设置与数据"]').click()
    page.wait_for_selector(".storage-panel", timeout=8000)


def test_desktop_stats_and_read_only(browser, url):
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    try:
        seed_local_projects(page, url, [stats_project(), stats_meta()])
        raw_before = page.evaluate("localStorage.getItem('planflow-v1-projects')")
        page.evaluate(
            "(raw) => localStorage.setItem('planflow-v1-backup-preimport-stats', raw)",
            raw_before,
        )
        page.reload(wait_until="domcontentloaded")
        wait_app(page)
        raw_before_view = page.evaluate("localStorage.getItem('planflow-v1-projects')")

        open_settings(page)
        assert page.locator('[data-stat="projects"] b').inner_text().strip() == "1"
        assert page.locator('[data-stat="stages"] b').inner_text().strip() == "1"
        assert page.locator('[data-stat="tasks"] b').inner_text().strip() == "1"
        assert page.locator('[data-stat="subtasks"] b').inner_text().strip() == "3"
        assert page.locator('[data-stat="timeEntries"] b').inner_text().strip() == "2"
        assert page.locator('[data-stat="focusSessions"] b').inner_text().strip() == "1"
        assert page.locator('[data-stat="checkinTasks"] b').inner_text().strip() == "1"
        assert page.locator('[data-stat="checkinRecords"] b').inner_text().strip() == "2"
        assert page.locator('[data-stat="reviews"] b').inner_text().strip() == "1"
        assert page.locator('[data-stat="templates"] b').inner_text().strip() == "0"
        assert page.locator('[data-stat="archived"] b').inner_text().strip() == "0"

        size_text = page.locator('[data-storage="size"] b').inner_text()
        assert "KB" in size_text and "字节" in size_text, size_text
        assert page.locator('[data-storage="level"]').inner_text().strip() == "正常"

        local_text = page.locator('[data-storage="local"]').inner_text()
        assert "planflow-v1-projects" in local_text
        assert "本地备份" in local_text
        assert "疑似重复" in local_text

        estimate_text = page.locator('[data-storage="estimate"]').inner_text()
        assert "不等于 localStorage 精确占用" in estimate_text

        cloud_text = page.locator('[data-storage="cloud"]').inner_text()
        assert "不可用" in cloud_text
        assert page.locator('[data-cloud="version"]').inner_text().strip() == "不可用"
        assert page.locator('[data-cloud="pending"]').inner_text().strip() == "不可用"

        raw_after = page.evaluate("localStorage.getItem('planflow-v1-projects')")
        assert raw_after == raw_before_view
        assert page.evaluate("localStorage.getItem('planflow-v1-backup-preimport-stats')") is not None
        assert not errors, errors
        print("PASS desktop stats show counts, sizes, copies and cloud availability without changing data")
    finally:
        context.close()


def test_large_document_thresholds(browser, url):
    for note_size, expected in ((300_000, "提醒"), (600_000, "警告"), (950_000, "高风险")):
        errors, console_errors = [], []
        context, page = new_page(browser, errors, console_errors)
        try:
            seed_local_projects(page, url, [stats_project(pid=f"large-{note_size}", note_size=note_size), stats_meta()])
            open_settings(page)
            level = page.locator('[data-storage="level"]').inner_text().strip()
            assert level == expected, (note_size, level)
            size_text = page.locator('[data-storage="size"] b').inner_text()
            assert expected != "正常" and "字节" in size_text, size_text
            assert not errors, errors
        finally:
            context.close()
    print("PASS large documents switch between notice, warning and high-risk thresholds")


def test_empty_data(browser, url):
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    try:
        seed_local_projects(page, url, [])
        open_settings(page)
        for key in ("projects", "stages", "tasks", "subtasks", "timeEntries", "focusSessions", "checkinRecords", "reviews"):
            assert page.locator(f'[data-stat="{key}"] b').inner_text().strip() == "0", key
        size_text = page.locator('[data-storage="size"] b').inner_text()
        assert "2 B" in size_text and "2 字节" in size_text, size_text
        assert page.locator('[data-storage="level"]').inner_text().strip() == "正常"
        assert "没有项目数据" in page.locator('[data-storage="panel"]').inner_text()
        assert not errors, errors
        print("PASS empty data shows zero counts and the exact serialized byte size")
    finally:
        context.close()


def test_mobile_390_layout(browser, url):
    errors, console_errors = [], []
    context = browser.new_context(viewport={"width": 390, "height": 844}, accept_downloads=True)
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("console", lambda message: console_errors.append(message.text) if message.type == "error" else None)
    try:
        seed_local_projects(page, url, [stats_project(), stats_meta()])
        page.locator('.mobile-bottom-nav button[data-page="more"]').click()
        page.wait_for_selector(".mobile-more-list", timeout=5000)
        page.locator('.mobile-more-list button[data-page="settings"]').click()
        page.wait_for_selector(".storage-panel", timeout=8000)
        assert page.locator('[data-stat="projects"]').is_visible()
        assert page.locator(".storage-table-wrap").count() >= 1
        widths = page.evaluate("({scroll: document.documentElement.scrollWidth, inner: window.innerWidth})")
        assert widths["scroll"] <= widths["inner"] + 1, widths
        assert page.locator(".storage-panel").bounding_box()["width"] <= 390
        assert not errors, errors
        print("PASS 390px mobile storage view is visible without horizontal page overflow")
    finally:
        context.close()


def test_localstorage_unavailable(browser, url):
    errors = []
    context = browser.new_context(viewport={"width": 1440, "height": 900})
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.add_init_script("""
      try {
        Object.defineProperty(window, 'localStorage', {
          configurable: true,
          get() { throw new DOMException('blocked', 'SecurityError') }
        })
        window.__planflowStorageBlocked = true
      } catch (error) {
        window.__planflowStorageBlocked = false
      }
    """)
    try:
        page.goto(url, wait_until="domcontentloaded")
        wait_app(page)
        assert page.evaluate("Boolean(window.__planflowStorageBlocked)")
        open_settings(page)
        assert "localStorage 不可用" in page.locator('[data-storage="local"]').inner_text()
        assert not errors, errors
        print("PASS blocked localStorage is reported as unavailable without crashing")
    finally:
        context.close()


def test_cloud_status_and_pending(browser, cloud_url):
    reset_state()
    uid = "up7stats"
    STATE["data"][uid] = [valid_project("cloud-stats", "云端统计", "云端任务")]
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    try:
        page.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, f"{uid}@test.com")
        page.wait_for_selector(".sync-status:has-text('已同步')", timeout=10000)

        open_settings(page)
        version = page.locator('[data-cloud="version"]').inner_text().strip()
        assert version.isdigit(), version
        assert page.locator('[data-cloud="updated"]').inner_text().strip() != "不可用"
        assert page.locator('[data-cloud="pending"]').inner_text().strip() == "否"
        assert "已同步" in page.locator('[data-storage="cloud"]').inner_text()

        context.set_offline(True)
        page.evaluate("window.dispatchEvent(new Event('offline'))")
        page.locator('.sidebar .nav-item[data-nav="项目"]').click()
        page.wait_for_selector(".project-list-grid .project-card", timeout=8000)
        page.locator(".project-list-grid .project-card").first.click()
        page.wait_for_selector(".stage-toggle", timeout=8000)
        if page.locator(".stage-task .task-status-icon").count() == 0:
            page.locator(".stage-toggle").first.click()
            page.wait_for_selector(".stage-task .task-status-icon", timeout=5000)
        page.locator(".stage-task .task-status-icon").first.click()
        page.wait_for_selector(".sync-status:has-text('离线')", timeout=8000)

        open_settings(page)
        assert page.locator('[data-cloud="pending"]').inner_text().strip() == "是"
        assert "待同步" in page.locator('[data-storage="cloud"]').inner_text()
        assert not errors, errors
        print("PASS cloud version and update time are shown, and pending state follows offline edits")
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
                test_desktop_stats_and_read_only(browser, local_url)
                test_large_document_thresholds(browser, local_url)
                test_empty_data(browser, local_url)
                test_mobile_390_layout(browser, local_url)
                test_localstorage_unavailable(browser, local_url)
                test_cloud_status_and_pending(browser, cloud_url)
            finally:
                browser.close()
        print("ALL PHASE 7 STORAGE E2E TESTS PASSED")
    finally:
        if cloud_proc:
            stop_process(cloud_proc)
        if local_proc:
            stop_process(local_proc)
        server.shutdown()


if __name__ == "__main__":
    main()
