"""Layout audit helper for the mobile/desktop follow-up.

Usage: python tests/e2e/_layout_audit.py before|after
Writes screenshots and a JSON metric file under docs/mobile-ui-shots/.
"""

import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))
from phase1_fixes import free_port, seed_local_projects, start_vite, stop_process, wait_app, valid_project

MODE = sys.argv[1] if len(sys.argv) > 1 else "before"
ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "docs" / "mobile-ui-shots"
OUT.mkdir(parents=True, exist_ok=True)

WIDTHS = [320, 360, 375, 390, 430]
PAGES = ["home", "project-list", "projects", "calendar", "schedule", "checkin", "stats", "reviews", "templates", "settings", "data-management", "more"]


def seed(page, url):
    project = valid_project("audit-project", "移动端复核项目", "检查每日计划对齐")
    project["color"] = "#c87935"
    task = project["stages"][0]["tasks"][0]
    task["plannedStart"] = "2026-12-04T09:00"
    task["plannedEnd"] = "2026-12-04T10:30"
    task["status"] = "doing"
    second = valid_project("audit-done", "已完成项目", "已完成任务")
    second["stages"][0]["tasks"][0]["status"] = "done"
    second["stages"][0]["tasks"][0]["completedAt"] = "2026-12-03"
    seed_local_projects(page, url, [project, second])


def metrics(page):
    return page.evaluate("""() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      innerWidth: window.innerWidth,
      bodyScroll: document.body.scrollWidth,
      backButtons: [...document.querySelectorAll('button')].filter(b => (b.getAttribute('aria-label') || b.innerText || '').includes('返回')).length,
      templateCards: [...document.querySelectorAll('.template-card')].map(card => ({ x: card.getBoundingClientRect().x, y: card.getBoundingClientRect().y, w: card.getBoundingClientRect().width, h: card.getBoundingClientRect().height, text: card.innerText })),
      myQuick: document.querySelectorAll('.mobile-more-quick button').length,
      searchVisible: (() => { const el = document.querySelector('.global-search input'); if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).display !== 'none' })(),
      settingRows: [...document.querySelectorAll('.settings-panel .setting-row')].slice(0, 5).map(row => ({ text: row.innerText, buttonTop: row.querySelector('button, .file-button') ? row.querySelector('button, .file-button').getBoundingClientRect().top : null, rowTop: row.getBoundingClientRect().top })),
      dataHeading: (() => { const el = document.querySelector('.data-page-heading'); if (!el) return null; const r = el.getBoundingClientRect(); return { display: getComputedStyle(el).display, height: r.height } })(),
      schedule: (() => { const label = document.querySelector('.schedule-hour-label'); const blocks = document.querySelector('.schedule-blocks'); const block = document.querySelector('.schedule-block'); if (!label || !blocks) return null; const l = label.getBoundingClientRect(), b = blocks.getBoundingClientRect(), k = block ? block.getBoundingClientRect() : null; return { labelLeft: Math.round(l.left), labelRight: Math.round(l.right), blocksLeft: Math.round(b.left), blocksWidth: Math.round(b.width), blockLeft: k ? Math.round(k.left) : null, blockWidth: k ? Math.round(k.width) : null } })(),
      templateDescVisible: (() => { const el = document.querySelector('.template-card > p'); return el ? getComputedStyle(el).display !== 'none' : null })(),
      templateRows: (() => { const rows = {}; document.querySelectorAll('.template-card').forEach(card => { const y = Math.round(card.getBoundingClientRect().y); rows[y] = (rows[y] || 0) + 1 }); return rows })(),
    })""")


def main():
    port = free_port()
    proc = start_vite(port)
    report = {"mode": MODE, "mobile": {}, "desktop": {}}
    try:
        url = f"http://localhost:{port}"
        with sync_playwright() as p:
            try:
                browser = p.chromium.launch(channel="chrome", headless=True)
            except Exception:
                browser = p.chromium.launch(headless=True)

            # 1+ Ace 5 Pro: 1264x2780 physical at DPR 3.5 -> about 361x794 CSS.
            for label, width, height, dpr in [("ace5pro", 361, 794, 3.5)] + [(f"w{w}", w, 844, 3) for w in WIDTHS]:
                context = browser.new_context(viewport={"width": width, "height": height}, device_scale_factor=dpr, is_mobile=True, has_touch=True)
                page = context.new_page()
                page.goto(url, wait_until="domcontentloaded")
                seed(page, url)
                for key in PAGES:
                    page.goto(f"{url}/#{key}", wait_until="domcontentloaded")
                    wait_app(page)
                    page.wait_for_timeout(220)
                    data = metrics(page)
                    report["mobile"].setdefault(label, {})[key] = data
                    if label in ("w320", "w390", "ace5pro") and key in ("schedule", "templates", "more", "data-management", "stats", "settings", "projects"):
                        page.screenshot(path=str(OUT / f"{MODE}-{label}-{key}.png"), full_page=True)
                # Pomodoro and quadrant screenshots.
                page.goto(f"{url}/#home", wait_until="domcontentloaded")
                wait_app(page)
                page.locator(".focus-btn").click()
                page.wait_for_selector(".focus-center")
                page.get_by_role("button", name="番茄钟", exact=True).click()
                page.wait_for_timeout(250)
                page.screenshot(path=str(OUT / f"{MODE}-{label}-pomodoro.png"))
                page.locator(".modal [data-modal-close]").click()
                page.goto(f"{url}/#calendar", wait_until="domcontentloaded")
                wait_app(page)
                page.locator(".calendar-tabs").get_by_role("button", name="四象限").click()
                page.wait_for_selector(".quadrant-panel")
                page.wait_for_timeout(250)
                report["mobile"].setdefault(label, {})["quadrant"] = page.evaluate("""() => ({
                  doneCards: [...document.querySelectorAll('.quadrant-task.done')].length,
                  allCards: document.querySelectorAll('.quadrant-task').length,
                  text: document.querySelector('.quadrant-panel').innerText,
                })""")
                page.screenshot(path=str(OUT / f"{MODE}-{label}-quadrant.png"), full_page=True)
                context.close()

            for width in (1280, 1440):
                context = browser.new_context(viewport={"width": width, "height": 1000})
                page = context.new_page()
                page.goto(url, wait_until="domcontentloaded")
                seed(page, url)
                page.goto(f"{url}/#settings", wait_until="domcontentloaded")
                wait_app(page)
                page.wait_for_selector('[data-storage="panel"]')
                page.wait_for_timeout(300)
                cards = page.evaluate("""() => [...document.querySelectorAll('.storage-card')].map(card => { const r = card.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), text: card.innerText } })""")
                row_counts = {}
                for card in cards:
                    row_counts[card["y"]] = row_counts.get(card["y"], 0) + 1
                report["desktop"][str(width)] = {"cards": cards, "rowCounts": row_counts, "overflow": page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")}
                page.screenshot(path=str(OUT / f"{MODE}-desktop-{width}-settings.png"), full_page=True)
                context.close()
            browser.close()
        (OUT / f"{MODE}-report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
        print(json.dumps({"mobile": {k: {p: v.get("scrollWidth", 0) - v.get("clientWidth", 0) for p, v in pages.items() if isinstance(v, dict) and "scrollWidth" in v} for k, pages in report["mobile"].items()}, "desktop": report["desktop"]}, ensure_ascii=False, indent=2))
    finally:
        stop_process(proc)


if __name__ == "__main__":
    main()
