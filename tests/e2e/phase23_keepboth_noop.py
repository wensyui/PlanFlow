"""Mock regression for keep-both no-op and stale-draft protection.

Cloud has two projects at version 50. The local draft was based on version 49
and is missing one cloud project. Login must show a conflict instead of silently
uploading the stale draft; choosing keep-both must keep the cloud document and
produce zero save RPC/version change.

Run from the repository root:
    python tests/e2e/phase23_keepboth_noop.py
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
    uid = "up23noop"
    project_a = valid_project("cloud-a", "云端项目一", "任务一")
    project_b = valid_project("cloud-b", "云端项目二", "任务二")
    cloud = [project_a, project_b]
    STATE["data"][uid] = cloud
    STATE["versions"][uid] = 50
    ack = {
        "schemaVersion": 1,
        "userId": uid,
        "version": 50,
        "updatedAt": "2026-12-06T00:00:00Z",
        "projects": cloud,
    }
    stale_draft = {
        "schemaVersion": 1,
        "userId": uid,
        "baseVersion": 49,
        "localRev": 1,
        "savedAt": "2026-12-06T00:00:00Z",
        "writerTabId": "old-tab",
        "stamp": "old-stamp",
        "projects": [project_a],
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
                if (!localStorage.getItem('__phase23_seeded')) {{
                    localStorage.setItem('planflow-v2-cloud-ack:{uid}', {json.dumps(json.dumps(ack))});
                    localStorage.setItem('planflow-v2-cloud-draft:{uid}', {json.dumps(json.dumps(stale_draft))});
                    localStorage.setItem('__phase23_seeded', '1');
                }}
            """)
            try:
                page.goto(url, wait_until="domcontentloaded")
                wait_app(page)
                login(page, f"{uid}@test.com")
                page.wait_for_selector("text=检测到同步冲突", timeout=15000)
                assert STATE["versions"][uid] == 50, "stale draft must not auto-upload"
                assert STATE["posts"] == [], "stale draft must not reach the RPC"
                print("PASS stale draft shows conflict without silent upload")

                page.get_by_role("button", name="保留双方", exact=True).click()
                page.wait_for_selector(".sync-status:has-text('已同步')", timeout=20000)
                assert STATE["versions"][uid] == 50, "no-op keep-both must not save"
                assert STATE["posts"] == [], "no-op keep-both must not call RPC"
                titles = sorted(p["title"] for p in STATE["data"][uid])
                assert titles == ["云端项目一", "云端项目二"], titles
                assert page.get_by_text("检测到同步冲突").count() == 0
                print("PASS keep-both no-op: 0 RPC, version unchanged, cloud preserved")

                page.reload(wait_until="domcontentloaded")
                wait_app(page)
                try:
                    page.wait_for_selector(".sync-status:has-text('已同步')", timeout=20000)
                except Exception:
                    print("NOOP_RELOAD_DEBUG", {
                        "sync": page.locator(".sync-status").inner_text(),
                        "keys": page.evaluate("Object.keys(localStorage)"),
                    })
                    raise
                assert STATE["versions"][uid] == 50
                assert STATE["posts"] == [], "refresh must not create a save RPC"
                assert page.get_by_text("检测到同步冲突").count() == 0
                print("PASS refresh after no-op keep-both is clean")
            finally:
                context.close()
                browser.close()
    finally:
        if proc:
            stop_process(proc)
        server.shutdown()


if __name__ == "__main__":
    main()
