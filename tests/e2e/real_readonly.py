"""Read-only real Supabase acceptance for B/C.

This script does not create, update or delete cloud rows. It:
- authenticates B/C and reads their user_projects rows;
- verifies cross-account SELECT isolation;
- logs in/out, restores a session, switches B->C->B and reloads;
- establishes and disconnects a Realtime subscription;
- toggles offline/online without editing local data.

Every save_user_projects request is intercepted and aborted. The script fails if
any RPC is attempted, and verifies B/C versions are unchanged at the end.

Run only after explicit authorization:
    python tests/e2e/real_readonly.py
"""

import json
import sys
import time
from pathlib import Path
from urllib.request import Request, urlopen

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))

import real_supabase as R  # noqa: E402
from phase1_fixes import (  # noqa: E402
    free_port,
    new_page,
    start_vite,
    stop_process,
    wait_app,
)


def counts(projects):
    work = [p for p in projects if p.get("id") != R.ACTIVE_POMODORO_META_ID]
    return (
        len(work),
        sum(len(p.get("stages") or []) for p in work),
        sum(len(stage.get("tasks") or [])
            for p in work for stage in (p.get("stages") or [])),
    )


def rest_rows(token, query):
    request = Request(
        R.URL.rstrip("/") + "/rest/v1/user_projects?" + query,
        headers={
            "apikey": R.KEY,
            "Authorization": f"Bearer {token}",
            "Accept": "application/json",
        },
    )
    with urlopen(request, timeout=25) as response:
        return json.loads(response.read().decode() or "[]")


def wait_synced(page, timeout=25000):
    page.wait_for_selector(".sync-status:has-text('已同步')", timeout=timeout)


def ui_login(page, email, password):
    page.get_by_role("button", name="登录", exact=True).first.click()
    page.wait_for_selector("text=登录 PlanFlow", timeout=10000)
    page.locator("input[type=email]").fill(email)
    page.locator("input[type=password]").fill(password)
    page.locator(".modal").get_by_role("button", name="登录", exact=True).click()
    page.wait_for_selector("text=登录 PlanFlow", state="detached", timeout=20000)
    page.wait_for_selector(".sync-status", timeout=10000)


def ui_logout(page):
    page.locator(".nav-item", has_text="退出登录").first.click()
    page.wait_for_selector('.nav-item:has-text("登录")', timeout=15000)


def main():
    cfg = R.validate_test_config()
    assert cfg.get("c_enabled"), "account C must be enabled for B/C read-only checks"
    print("READONLY_REF", R.mask_ref(cfg["ref"]))
    print("READONLY_ACCOUNTS", {"B": bool(cfg["email_b"]), "C": cfg["c_enabled"], "D": cfg["d_enabled"]})

    token_b = R.auth_token(cfg["email_b"], cfg["password_b"], cfg)
    token_c = R.auth_token(cfg["email_c"], cfg["password_c"], cfg)
    uid_b = R.auth_user_id(token_b, cfg)
    uid_c = R.auth_user_id(token_c, cfg)
    row_b_before = R.fetch_cloud_row(token_b, cfg)
    row_c_before = R.fetch_cloud_row(token_c, cfg)
    assert row_b_before is not None and row_c_before is not None
    version_b0 = row_b_before["version"]
    version_c0 = row_c_before["version"]
    print("READONLY_BEFORE", {
        "B": {"version": version_b0, "counts": counts(row_b_before["projects"])},
        "C": {"version": version_c0, "counts": counts(row_c_before["projects"])},
    })

    # Cross-account SELECT must be denied by RLS; own row must be readable.
    for label, token, uid, other_uid in (
        ("B", token_b, uid_b, uid_c),
        ("C", token_c, uid_c, uid_b),
    ):
        own = rest_rows(token, "select=user_id,version")
        assert len(own) == 1 and own[0]["user_id"] == uid, (label, own)
        cross = rest_rows(token, f"select=user_id,version&user_id=eq.{other_uid}")
        assert cross == [], (label, cross)
        print(f"READONLY_RLS_{label}", {"own": len(own), "cross": len(cross)})

    rpc_attempts = []
    realtime = None
    port = free_port()
    proc = None
    ctx = None
    try:
        proc = start_vite(port, {
            "VITE_SUPABASE_URL": R.URL,
            "VITE_SUPABASE_PUBLISHABLE_KEY": R.KEY,
            "VITE_SUPABASE_ANON_KEY": R.KEY,
        })
        app_url = f"http://localhost:{port}"
        with sync_playwright() as playwright:
            try:
                browser = playwright.chromium.launch(channel="chrome", headless=True)
            except Exception:
                browser = playwright.chromium.launch(headless=True)
            try:
                errors, console = [], []
                ctx, page = new_page(browser, errors, console)

                def block_save(route):
                    rpc_attempts.append({
                        "method": route.request.method,
                        "url": route.request.url,
                    })
                    route.abort()

                ctx.route("**/rest/v1/rpc/save_user_projects*", block_save)
                realtime = R.watch_realtime(page, "B", {"value": "readonly"})
                page.goto(app_url, wait_until="domcontentloaded")
                wait_app(page)
                ui_login(page, cfg["email_b"], cfg["password_b"])
                wait_synced(page)
                assert rpc_attempts == [], rpc_attempts
                R.wait_until(lambda: realtime["join"] >= 1, 20, "B Realtime join", page)
                b_topic = R.topic_for_user(realtime, uid_b)
                assert b_topic is not None
                print("READONLY_REALTIME_B", {"join": realtime["join"], "topic_matches_uid": bool(b_topic)})

                # Session restore.
                page.reload(wait_until="domcontentloaded")
                wait_app(page)
                wait_synced(page)
                assert page.locator('.nav-item:has-text("退出登录")').count() == 1
                assert rpc_attempts == [], rpc_attempts
                print("READONLY_SESSION_B", "restored")

                # Account switch B -> C -> B.
                ui_logout(page)
                ui_login(page, cfg["email_c"], cfg["password_c"])
                wait_synced(page)
                assert rpc_attempts == [], rpc_attempts
                ui_logout(page)
                ui_login(page, cfg["email_b"], cfg["password_b"])
                wait_synced(page)
                assert rpc_attempts == [], rpc_attempts
                print("READONLY_SWITCH", "B->C->B")

                # Offline/online without local edits must not write.
                ctx.set_offline(True)
                page.evaluate("window.dispatchEvent(new Event('offline'))")
                page.wait_for_selector(".sync-status:has-text('离线')", timeout=10000)
                ctx.set_offline(False)
                page.evaluate("window.dispatchEvent(new Event('online'))")
                wait_synced(page)
                assert rpc_attempts == [], rpc_attempts
                print("READONLY_OFFLINE_RECOVERY", "no RPC")

                # Disconnect Realtime by closing the page/context.
                ctx.close()
                ctx = None
                assert rpc_attempts == [], rpc_attempts
                assert not errors, errors
                print("READONLY_REALTIME_DISCONNECT", "closed")
            finally:
                if ctx is not None:
                    ctx.close()
                browser.close()
    finally:
        if proc:
            stop_process(proc)

    row_b_after = R.fetch_cloud_row(token_b, cfg)
    row_c_after = R.fetch_cloud_row(token_c, cfg)
    version_b1 = row_b_after["version"]
    version_c1 = row_c_after["version"]
    print("READONLY_AFTER", {
        "B": {"version": version_b1, "counts": counts(row_b_after["projects"])},
        "C": {"version": version_c1, "counts": counts(row_c_after["projects"])},
        "rpc_attempts": len(rpc_attempts),
    })
    assert version_b1 == version_b0, (version_b0, version_b1)
    assert version_c1 == version_c0, (version_c0, version_c1)
    assert counts(row_b_after["projects"]) == counts(row_b_before["projects"])
    assert counts(row_c_after["projects"]) == counts(row_c_before["projects"])
    assert rpc_attempts == [], rpc_attempts
    print("PASS real read-only acceptance: no save RPC, versions/counts unchanged")


if __name__ == "__main__":
    main()
