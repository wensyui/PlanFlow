"""A+B read-only isolation acceptance (real Supabase, no writes).

Preconditions: A has been reset to the clean a-clean target; B=v82; C=v20.
All save_user_projects requests are aborted. A/B UI data must not cross, cross
SELECT must return zero rows, and all row versions/data must stay unchanged.

Not executed in the preparation round.
"""

import json
import sys
import urllib.parse
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))

import a_reset_common as A  # noqa: E402
import real_supabase as R  # noqa: E402
from phase1_fixes import free_port, new_page, start_vite, stop_process, wait_app  # noqa: E402

B_SNAPSHOT = Path(__file__).resolve().parent / ".c-backups" / "b-readonly-v82-20261206T100537Z.json"


def parse_args(argv):
    if argv in (["--account", "AB"], ["--account", "ab"]):
        return True
    raise RuntimeError("use --account AB; nothing runs by default")


def read_rows(token, config, uid):
    url = (config["url"].rstrip("/") + "/rest/v1/user_projects"
           "?select=user_id,projects,version,updated_at&user_id=eq."
           + urllib.parse.quote(uid))
    request = urllib.request.Request(url, headers={
        "apikey": config["key"], "Authorization": f"Bearer {token}",
        "Accept": "application/json",
    })
    with urllib.request.urlopen(request, timeout=25) as response:
        rows = json.loads(response.read().decode() or "null")
    if not isinstance(rows, list):
        raise RuntimeError("REST SELECT returned a non-list document")
    return rows


def read_full_row(token, config, uid):
    rows = read_rows(token, config, uid)
    if len(rows) != 1:
        raise RuntimeError(f"expected one row, got {rows!r}")
    return rows[0]


def project_titles(page):
    page.locator('.sidebar .nav-item[data-nav="项目"]').first.click()
    page.wait_for_selector(".project-list-toolbar", timeout=10000)
    return page.locator(".project-list-grid .project-card-title").all_inner_texts()


def ui_login(page, email, password):
    page.get_by_role("button", name="登录", exact=True).first.click()
    page.wait_for_selector("text=登录 PlanFlow", timeout=10000)
    page.locator("input[type=email]").fill(email)
    page.locator("input[type=password]").fill(password)
    page.locator(".modal").get_by_role("button", name="登录", exact=True).click()
    page.wait_for_selector("text=登录 PlanFlow", state="detached", timeout=20000)
    page.wait_for_selector(".sync-status", timeout=10000)


def main(argv=None):
    try:
        parse_args(sys.argv[1:] if argv is None else argv)
    except RuntimeError as error:
        print(f"ERROR: {error}")
        return 2
    config = R.require_env()
    token_a = R.auth_token(config["email_a"], config["password_a"], config)
    token_b = R.auth_token(config["email_b"], config["password_b"], config)
    token_c = R.auth_token(config["email_c"], config["password_c"], config)
    uid_a = R.auth_user_id(token_a, config)
    uid_b = R.auth_user_id(token_b, config)
    uid_c = R.auth_user_id(token_c, config)
    a_before = read_full_row(token_a, config, uid_a)
    b_before = read_full_row(token_b, config, uid_b)
    c_before = read_full_row(token_c, config, uid_c)
    if not A.validate_clean_projects(a_before["projects"]):
        return 1
    if b_before["version"] != 82:
        raise RuntimeError(f"B version {b_before['version']} != 82")
    if c_before["version"] != 20:
        raise RuntimeError(f"C version {c_before['version']} != 20")
    b_snapshot = json.loads(B_SNAPSHOT.read_text(encoding="utf-8"))["row"]
    if b_before != b_snapshot:
        raise RuntimeError("B differs from original snapshot")
    if read_rows(token_a, config, uid_b) or read_rows(token_b, config, uid_a):
        raise RuntimeError("cross-account SELECT is not empty")

    port = free_port()
    proc = None
    try:
        proc = start_vite(port, {
            "VITE_SUPABASE_URL": config["url"],
            "VITE_SUPABASE_PUBLISHABLE_KEY": config["key"],
            "VITE_SUPABASE_ANON_KEY": config["key"],
        })
        url = f"http://localhost:{port}"
        with sync_playwright() as playwright:
            try:
                browser = playwright.chromium.launch(channel="chrome", headless=True)
            except Exception:
                browser = playwright.chromium.launch(headless=True)
            errors_a, errors_b = [], []
            ctx_a, page_a = new_page(browser, errors_a, [])
            ctx_b, page_b = new_page(browser, errors_b, [])
            aborted = []
            try:
                for page, email, password in (
                    (page_a, config["email_a"], config["password_a"]),
                    (page_b, config["email_b"], config["password_b"]),
                ):
                    page.route("**/rest/v1/rpc/save_user_projects*",
                               lambda route: (aborted.append(route.request.url), route.abort()))
                    page.goto(url, wait_until="domcontentloaded")
                    wait_app(page)
                    ui_login(page, email, password)
                    R.wait_synced(page)
                titles_a = project_titles(page_a)
                titles_b = project_titles(page_b)
                if A.A_CLEAN_TITLE not in titles_a or A.A_CLEAN_TITLE in titles_b:
                    raise RuntimeError(f"A clean title isolation failed: A={titles_a} B={titles_b}")
                if not titles_b:
                    raise RuntimeError("B has no visible project titles")
                leaked = [title for title in titles_b if title in titles_a]
                if leaked:
                    raise RuntimeError(f"B titles leaked into A: {leaked}")
                if aborted:
                    raise RuntimeError(f"save requests were attempted and aborted: {aborted}")
                if read_full_row(token_a, config, uid_a) != a_before:
                    raise RuntimeError("A row changed")
                if read_full_row(token_b, config, uid_b) != b_before:
                    raise RuntimeError("B row changed")
                if read_full_row(token_c, config, uid_c) != c_before:
                    raise RuntimeError("C row changed")
                if errors_a or errors_b:
                    raise RuntimeError(f"page errors: {errors_a}, {errors_b}")
                print("PASS A+B read-only isolation: no save RPC attempts; rows unchanged")
                return 0
            finally:
                ctx_a.close()
                ctx_b.close()
                browser.close()
    finally:
        if proc:
            stop_process(proc)


if __name__ == "__main__":
    raise SystemExit(main())
