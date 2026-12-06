"""Mock regression for pristine demo drafts.

A draft containing the exact pristine demo document must be ignored during
login: it is not user data and must not create a conflict or save RPC. Modified
demo data is covered by phase23_keepboth_demo_repro.py.

Run from the repository root:
    python tests/e2e/phase23_pristine_draft.py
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


def main():
    reset_state()
    uid = "up23pristine"
    cloud = [valid_project("cloud-pristine", "云端项目", "任务")]
    STATE["data"][uid] = cloud
    STATE["versions"][uid] = 10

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
            try:
                page.goto(url, wait_until="domcontentloaded")
                wait_app(page)
                demo = page.evaluate("async () => (await import('/src/data.ts')).cloneDemo()")
                assert any(project.get("id") == "demo-thesis" for project in demo), demo
                ack = {
                    "schemaVersion": 1,
                    "userId": uid,
                    "version": 10,
                    "updatedAt": "2026-12-06T00:00:00Z",
                    "projects": cloud,
                }
                draft = {
                    "schemaVersion": 1,
                    "userId": uid,
                    "baseVersion": 9,
                    "localRev": 1,
                    "savedAt": "2026-12-06T00:00:00Z",
                    "writerTabId": "old-tab",
                    "stamp": "old-stamp",
                    "projects": demo,
                }
                page.evaluate(
                    "([ack, draft]) => {"
                    "localStorage.setItem('planflow-v2-cloud-ack:" + uid + "', JSON.stringify(ack));"
                    "localStorage.setItem('planflow-v2-cloud-draft:" + uid + "', JSON.stringify(draft));"
                    "}",
                    [ack, draft],
                )
                login(page, f"{uid}@test.com")
                page.wait_for_selector(".sync-status:has-text('已同步')", timeout=20000)
                assert page.get_by_text("检测到同步冲突").count() == 0
                assert STATE["versions"][uid] == 10
                assert STATE["posts"] == []
                page.locator('.sidebar .nav-item[data-nav="项目"]').first.click()
                page.wait_for_selector(".project-list-toolbar", timeout=10000)
                titles = page.locator(".project-list-grid .project-card-title").all_inner_texts()
                assert "云端项目" in titles
                print("PASS pristine demo draft ignored without conflict or RPC")
            finally:
                context.close()
                browser.close()
    finally:
        if proc:
            stop_process(proc)
        server.shutdown()


if __name__ == "__main__":
    main()
