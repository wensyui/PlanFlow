"""Mock regression for keep-both merging demo/local data with an existing cloud.

A local demo/draft based on an older version is merged with an unchanged cloud
row using the shared ACK as base. Keep-both must preserve both the cloud-only
project and the local demo projects, then save exactly once.

Run from the repository root:
    python tests/e2e/phase23_keepboth_demo_repro.py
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


def demo_like(pid, title, task_title):
    project = valid_project(pid, title, task_title)
    project["isDemo"] = True
    return project


def main():
    reset_state()
    uid = "up23demo"
    cloud_project = valid_project("cloud-real", "云端原有项目", "云端任务")
    local_demo = [
        demo_like("demo-thesis", "本地示例毕业设计", "示例任务一"),
        demo_like("demo-learning", "本地示例学习", "示例任务二"),
    ]
    STATE["data"][uid] = [cloud_project]
    STATE["versions"][uid] = 41
    ack = {
        "schemaVersion": 1,
        "userId": uid,
        "version": 41,
        "updatedAt": "2026-12-06T00:00:00Z",
        "projects": [cloud_project],
    }
    draft = {
        "schemaVersion": 1,
        "userId": uid,
        "baseVersion": 40,
        "localRev": 1,
        "savedAt": "2026-12-06T00:00:00Z",
        "writerTabId": "old-tab",
        "stamp": "old-stamp",
        "projects": local_demo,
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

                titles = [p["title"] for p in STATE["data"][uid]]
                counts = (
                    len(titles),
                    sum(len(p.get("stages", [])) for p in STATE["data"][uid]),
                    sum(len(s.get("tasks", [])) for p in STATE["data"][uid]
                        for s in p.get("stages", [])),
                )
                print("KEEP_BOTH_REPRO_RESULT", {
                    "titles": titles,
                    "counts": counts,
                    "version": STATE["versions"][uid],
                })
                assert "云端原有项目" in titles, "cloud project was lost during keep-both"
                assert set(titles) == {"云端原有项目", "本地示例毕业设计", "本地示例学习"}
                assert STATE["versions"][uid] == 42
                print("PASS keep-both preserves cloud and local projects")
            finally:
                context.close()
                browser.close()
    finally:
        if proc:
            stop_process(proc)
        server.shutdown()


if __name__ == "__main__":
    main()
