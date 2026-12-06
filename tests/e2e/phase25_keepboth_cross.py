"""Mock E2E for keep-both with cross-missing projects.

ACK/base = [A, B], local draft = [A, C], current cloud = [B, D].
Choosing keep-both must save the union [A, B, C, D], not discard C or D.

Run from the repository root:
    python tests/e2e/phase25_keepboth_cross.py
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
from phase8_p1 import meta_project  # noqa: E402


def compatible_meta():
    meta = meta_project()
    meta["description"] = "周复盘、计时与专注记录（系统保留）"
    meta["isTemplate"] = False
    meta["isDemo"] = False
    meta["planflowMeta"]["pomodoroSettings"]["longBreakEvery"] = 4
    meta["planflowMeta"].pop("cleanupLogs", None)
    return meta


def project_titles(page):
    page.locator('.sidebar .nav-item[data-nav="项目"]').first.click()
    page.wait_for_selector(".project-list-toolbar", timeout=10000)
    return set(page.locator(".project-list-grid .project-card-title").all_inner_texts())


def main():
    reset_state()
    uid = "up25cross"
    meta = compatible_meta()
    project_a = valid_project("cross-a", "项目A", "任务A")
    project_b = valid_project("cross-b", "项目B", "任务B")
    project_c = valid_project("cross-c", "项目C", "任务C")
    project_d = valid_project("cross-d", "项目D", "任务D")
    STATE["data"][uid] = [project_b, project_d, meta]
    STATE["versions"][uid] = 11
    ack = {
        "schemaVersion": 1,
        "userId": uid,
        "version": 10,
        "updatedAt": "2026-12-06T00:00:00Z",
        "projects": [project_a, project_b, meta],
    }
    draft = {
        "schemaVersion": 1,
        "userId": uid,
        "baseVersion": 9,
        "localRev": 1,
        "savedAt": "2026-12-06T00:00:00Z",
        "writerTabId": "old-tab",
        "stamp": "old-stamp",
        "projects": [project_a, project_c, meta],
    }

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
        url = f"http://localhost:{port}"
        with sync_playwright() as playwright:
            try:
                browser = playwright.chromium.launch(channel="chrome", headless=True)
            except Exception:
                browser = playwright.chromium.launch(headless=True)
            errors = []
            context, page = new_page(browser, errors, [])
            context.add_init_script(f"""
                localStorage.setItem('planflow-v2-cloud-ack:{uid}', {json.dumps(json.dumps(ack))});
                localStorage.setItem('planflow-v2-cloud-draft:{uid}', {json.dumps(json.dumps(draft))});
            """)
            try:
                page.goto(url, wait_until="domcontentloaded")
                wait_app(page)
                login(page, f"{uid}@test.com")
                page.wait_for_selector("text=检测到同步冲突", timeout=15000)
                page.get_by_role("button", name="保留双方", exact=True).click()
                page.wait_for_selector(".sync-status:has-text('已同步')", timeout=20000)
                titles = project_titles(page)
                assert titles == {"项目A", "项目B", "项目C", "项目D"}, titles
                assert STATE["versions"][uid] == 12
                assert STATE["successful"] == 1
                assert page.get_by_text("检测到同步冲突").count() == 0
                print("PASS keep-both cross-missing: A/B/C/D all preserved")
            finally:
                context.close()
                browser.close()
    finally:
        if proc:
            stop_process(proc)
        server.shutdown()


if __name__ == "__main__":
    main()
