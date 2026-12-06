"""Local Mock regression for the Phase 26 C7 retry timing.

Cloud starts at v17 with [A, B]. The main page deletes A. The product queues the
cloud save after its 500ms debounce; the test waits for that exact request to be
held, verifies its payload contains [B] plus project:A tombstone, then lets a
remote page edit A and save v18. Releasing the stale delete request must produce
CAS false, auto-merge with tombstone-first deletion, and a final v19 document
containing only B.

No real Supabase connection or write is made.

Run from the repository root:
    python tests/e2e/phase26_c7_tombstone_mock.py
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
    start_vite,
    stop_process,
    valid_project,
    wait_app,
)
from phase8_p1 import meta_project  # noqa: E402
from real_supabase import install_rpc_recorder  # noqa: E402


def compatible_meta():
    meta = meta_project()
    meta["description"] = "周复盘、计时与专注记录（系统保留）"
    meta["isTemplate"] = False
    meta["isDemo"] = False
    meta["planflowMeta"]["pomodoroSettings"]["longBreakEvery"] = 4
    meta["planflowMeta"]["activeTimer"] = None
    meta["planflowMeta"]["activePomodoro"] = None
    meta["planflowMeta"]["tombstones"] = []
    meta["planflowMeta"].pop("cleanupLogs", None)
    return meta


def open_projects(page):
    page.locator('.sidebar .nav-item[data-nav="项目"]').first.click()
    page.wait_for_selector(".project-list-toolbar", timeout=10000)


def delete_project(page, title):
    open_projects(page)
    card = page.locator(".project-list-grid .project-card", has_text=title).first
    card.locator(".project-card-actions .menu-wrap > button").click()
    page.locator(".project-menu").get_by_role("button", name="删除项目", exact=True).click()
    page.locator(".modal").get_by_role("button", name="删除项目", exact=True).click()
    page.wait_for_function(
        "(title) => [...document.querySelectorAll('.project-list-grid .project-card-title')]"
        ".every(node => node.textContent !== title)",
        arg=title,
        timeout=10000,
    )


def edit_project_title(page, current, next_title):
    open_projects(page)
    card = page.locator(".project-list-grid .project-card", has_text=current).first
    card.locator(".project-card-actions .menu-wrap > button").click()
    page.locator(".project-menu").get_by_role("button", name="编辑项目", exact=True).click()
    page.wait_for_selector("text=编辑项目", timeout=5000)
    page.locator("input[name=title]").fill(next_title)
    page.get_by_role("button", name="保存修改", exact=True).click()
    page.wait_for_function(
        "(title) => [...document.querySelectorAll('.project-list-grid .project-card-title')]"
        ".some(node => node.textContent === title)",
        arg=next_title,
        timeout=10000,
    )


def wait_held(page, held, uid, timeout=15):
    deadline = time.time() + timeout
    while time.time() < deadline:
        if held:
            return held[0]
        page.wait_for_timeout(100)
    state = page.evaluate(
        """(uid) => {
          let local = null;
          let draft = null;
          try { local = JSON.parse(localStorage.getItem('planflow-v1-projects') || 'null'); } catch (e) {}
          try { draft = JSON.parse(localStorage.getItem('planflow-v2-cloud-draft:' + uid) || 'null'); } catch (e) {}
          return {
            local_ids: Array.isArray(local) ? local.map(p => p.id).sort() : null,
            draft_ids: draft && Array.isArray(draft.projects) ? draft.projects.map(p => p.id).sort() : null,
          };
        }""",
        uid,
    )
    raise AssertionError(f"delete save not held within {timeout}s; local={state}")


def project_ids(projects):
    return sorted(item.get("id") for item in projects
                  if isinstance(item, dict) and item.get("id") != "__planflow_meta__")


def tombstone_keys(projects):
    meta = next((item for item in projects
                 if isinstance(item, dict) and item.get("id") == "__planflow_meta__"), None)
    plan_meta = (meta or {}).get("planflowMeta") or {}
    return sorted(f"{item.get('kind')}:{item.get('id')}"
                  for item in (plan_meta.get("tombstones") or [])
                  if isinstance(item, dict))


def main():
    reset_state()
    uid = "up26c7"
    meta = compatible_meta()
    project_a = valid_project("phase26-a", "项目A", "任务A")
    project_b = valid_project("phase26-b", "项目B", "任务B")
    STATE["data"][uid] = [project_a, project_b, meta]
    STATE["versions"][uid] = 17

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
            errors_main, errors_remote = [], []
            context_main, page_main = new_page(browser, errors_main, [])
            context_remote, page_remote = new_page(browser, errors_remote, [])
            events = []
            phase_main = {"value": "main-delete"}
            phase_remote = {"value": "remote-edit"}
            install_rpc_recorder(page_main, "main", phase_main, events)
            install_rpc_recorder(page_remote, "remote", phase_remote, events)
            held = []
            try:
                page_main.goto(url, wait_until="domcontentloaded")
                wait_app(page_main)
                login(page_main, f"{uid}@test.com")
                page_main.wait_for_selector(".sync-status:has-text('已同步')", timeout=20000)
                page_main.route("**/rest/v1/rpc/save_user_projects*", lambda route: held.append(route))

                delete_project(page_main, "项目A")
                route = wait_held(page_main, held, uid)
                payload = json.loads(route.request.post_data or "null")
                request_projects = payload.get("p_projects") or []
                assert payload.get("p_base_version") == 17, payload
                assert project_ids(request_projects) == ["phase26-b"], request_projects
                assert tombstone_keys(request_projects) == ["project:phase26-a"], request_projects
                print("PASS Mock c7: delete save held with [phase26-b] and project:phase26-a tombstone")

                page_remote.goto(url, wait_until="domcontentloaded")
                wait_app(page_remote)
                login(page_remote, f"{uid}@test.com")
                page_remote.wait_for_selector(".sync-status:has-text('已同步')", timeout=20000)
                edit_project_title(page_remote, "项目A", "项目A-远端")
                page_remote.wait_for_selector(".sync-status:has-text('已同步')", timeout=20000)
                assert STATE["versions"][uid] == 18, STATE["versions"]

                phase_main["value"] = "auto-merge"
                held.pop(0).continue_()
                page_main.unroute("**/rest/v1/rpc/save_user_projects*")
                page_main.wait_for_selector(".sync-status:has-text('已同步')", timeout=20000)
                assert STATE["versions"][uid] == 19, STATE["versions"]
                assert page_main.get_by_text("检测到同步冲突").count() == 0
                final = STATE["data"][uid]
                assert project_ids(final) == ["phase26-b"], project_ids(final)
                assert tombstone_keys(final) == ["project:phase26-a"], tombstone_keys(final)
                assert STATE["successful"] == 2, STATE["successful"]
                assert len(STATE["posts"]) == 3, STATE["posts"]
                assert len(events) == 3, events
                assert [event["page"] for event in events] == ["remote", "main", "main"], events
                assert [event["saved"] for event in events] == [True, False, True], events
                assert [event["base"] for event in events] == [17, 17, 18], events
                assert [event["version"] for event in events] == [18, 18, 19], events
                assert [event["request_phase"] for event in events] == [
                    "remote-edit", "main-delete", "auto-merge"
                ], events
                assert events[1]["payload"]["project_ids"] == ["phase26-b"], events[1]
                assert events[1]["payload"]["tombstone_keys"] == ["project:phase26-a"], events[1]
                assert events[2]["payload"]["project_ids"] == ["phase26-b"], events[2]
                assert events[2]["payload"]["tombstone_keys"] == ["project:phase26-a"], events[2]
                print("SCENARIO_EVENTS " + json.dumps(events, ensure_ascii=False, default=str))
                print("PASS Mock c7: CAS false, tombstone-first merge, final [phase26-b] v19")
                assert not errors_main and not errors_remote, (errors_main, errors_remote)
            finally:
                for route in held:
                    try:
                        route.abort()
                    except Exception:
                        pass
                context_main.close()
                context_remote.close()
                browser.close()
        print("ALL PHASE 26 C7 RETRY MOCK TESTS PASSED")
    finally:
        if proc:
            stop_process(proc)
        server.shutdown()


if __name__ == "__main__":
    main()
