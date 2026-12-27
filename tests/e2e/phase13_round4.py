"""Phase 13: round-4 custom select, pomodoro inputs, schedule resize and calendar.

All checks use local storage and the mock-free local Vite build. Touch gestures
are dispatched through Chrome DevTools Protocol touch events in a mobile
context; they are not physical-device gestures.
"""

import copy
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))

from phase1_fixes import (  # noqa: E402
    free_port,
    seed_local_projects,
    start_vite,
    stop_process,
    valid_project,
    wait_app,
)
from phase4_ux import stored_task  # noqa: E402

DATE = "2026-12-04"
WIDTHS = (320, 360, 375, 390, 430)


def mobile_context(browser, width=390, height=844):
    context = browser.new_context(
        viewport={"width": width, "height": height},
        device_scale_factor=3,
        is_mobile=True,
        has_touch=True,
    )
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    return context, page, errors


def overflow(page):
    return page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")


def select_trigger(page, label):
    return page.locator(f'button.select-trigger[aria-label="{label}"]')


def add_tasks(project, count, prefix):
    base = project["stages"][0]["tasks"][0]
    tasks = []
    for index in range(count):
        task = copy.deepcopy(base)
        task["id"] = f"{prefix}-t{index:02d}"
        task["title"] = f"任务 {index:03d}"
        tasks.append(task)
    project["stages"][0]["tasks"] = tasks
    return [task["id"] for task in tasks]


def assert_inside(box, width, height, label):
    assert box, label
    assert box["x"] >= -0.5, (label, box)
    assert box["y"] >= -0.5, (label, box)
    assert box["x"] + box["width"] <= width + 0.5, (label, box)
    assert box["y"] + box["height"] <= height + 0.5, (label, box)


def read_project(page, project_id):
    return page.evaluate("""(pid) => {
      const data = JSON.parse(localStorage.getItem('planflow-v1-projects'));
      return data.find(project => project.id === pid);
    }""", project_id)


def test_desktop_select_popover_and_form(browser, url):
    errors = []
    context = browser.new_context(viewport={"width": 1440, "height": 900}, accept_downloads=True)
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    try:
        active = valid_project("r4-desktop", "第四轮桌面项目")
        archived = valid_project("r4-archived", "第四轮归档项目")
        archived["status"] = "archived"
        seed_local_projects(page, url, [active, archived])
        page.locator('.sidebar .nav-item[data-nav="项目"]').click()
        page.wait_for_selector(".project-list-toolbar", timeout=5000)

        assert page.locator("select:not(.select-native)").count() == 0
        assert page.locator(".project-list-toolbar .select-trigger").count() >= 4
        trigger_height = page.locator(".project-list-toolbar .select-trigger").first.evaluate("el => el.getBoundingClientRect().height")
        assert trigger_height == 36, trigger_height

        trigger = select_trigger(page, "项目排序")
        trigger.click()
        page.wait_for_selector(".select-popover", timeout=3000)
        assert page.locator(".select-modal").count() == 0
        popover = page.locator(".select-popover")
        box = popover.bounding_box()
        assert_inside(box, 1440, 900, "desktop popover")
        assert popover.evaluate("el => el.parentElement === document.body")
        style = popover.evaluate("""el => {
          const s = getComputedStyle(el);
          return { position: s.position, zIndex: Number(s.zIndex), maxHeight: s.maxHeight, overflow: s.overflow };
        }""")
        assert style["position"] == "fixed" and style["zIndex"] >= 90, style
        assert style["overflow"] == "hidden" and style["maxHeight"] != "none", style
        page.keyboard.press("Escape")
        page.wait_for_selector(".select-popover", state="detached", timeout=3000)
        page.wait_for_timeout(80)
        assert trigger.evaluate("el => document.activeElement === el")

        # Keyboard-only open and selection: ArrowDown opens, ArrowDown moves, Enter commits.
        trigger.focus()
        trigger.press("ArrowDown")
        page.wait_for_selector(".select-popover", timeout=3000)
        page.keyboard.press("ArrowDown")
        page.keyboard.press("Enter")
        page.wait_for_selector(".select-popover", state="detached", timeout=3000)
        page.wait_for_timeout(80)
        assert page.locator('select[aria-label="项目排序"]').input_value() == "progress"
        assert trigger.inner_text().strip() == "完成进度"
        assert trigger.evaluate("el => document.activeElement === el")

        # Native binding and visible trigger stay in sync for filtering.
        archive = select_trigger(page, "归档筛选")
        archive.click()
        page.wait_for_selector(".select-popover", timeout=3000)
        page.locator(".select-popover .select-option", has_text="仅归档").click()
        page.wait_for_selector(".select-popover", state="detached", timeout=3000)
        page.wait_for_timeout(150)
        assert page.locator('select[aria-label="归档筛选"]').input_value() == "archived"
        assert archive.inner_text().strip() == "仅归档"
        assert page.locator(".project-list-grid .project-card", has_text="第四轮归档项目").count() == 1

        # A custom select inside a form still submits through the hidden native control.
        archive.click()
        page.wait_for_selector(".select-popover", timeout=3000)
        page.locator(".select-popover .select-option", has_text="未归档").click()
        page.wait_for_timeout(150)
        card = page.locator(".project-list-grid .project-card", has_text="第四轮桌面项目").first
        card.locator('button[aria-label="项目操作"]').click()
        page.locator(".mini-menu").get_by_role("button", name="编辑项目").click()
        page.wait_for_selector(".modal", timeout=3000)
        priority = page.locator(".modal label", has_text="优先级").locator(".select-trigger")
        priority.click()
        page.wait_for_selector(".modal ~ .select-popover, .select-popover", timeout=3000)
        page.locator(".select-popover .select-option", has_text="高").click()
        page.wait_for_timeout(80)
        page.locator(".modal").get_by_role("button", name="保存修改").click()
        page.wait_for_selector(".modal", state="detached", timeout=5000)
        assert read_project(page, "r4-desktop")["priority"] == "high"
        assert not errors, errors
        print("PASS custom select: desktop popover, keyboard, Esc, focus, native sync and form submit")
    finally:
        context.close()


def test_desktop_long_select_uses_modal(browser, url):
    errors = []
    context = browser.new_context(viewport={"width": 1440, "height": 900}, accept_downloads=True)
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    try:
        project = valid_project("r4-long", "长列表项目", "任务 000")
        add_tasks(project, 14, "r4-long")
        seed_local_projects(page, url, [project])
        page.locator('button[aria-label="打开计时与专注"]').click()
        page.wait_for_selector(".focus-center", timeout=5000)
        page.locator(".focus-start .focus-choice").click()
        page.wait_for_selector(".focus-options", timeout=3000)
        assert page.locator(".select-popover").count() == 0
        modal = page.locator(".focus-options")
        assert_inside(modal.bounding_box(), 1440, 900, "desktop long select")
        assert modal.locator(".focus-search input").is_visible()
        options = modal.locator("button[aria-pressed]")
        assert options.count() == 15, options.count()
        scroll = modal.locator(".focus-results").evaluate("el => { el.scrollTop = 80; return { scroll: el.scrollHeight, client: el.clientHeight, top: el.scrollTop } }")
        assert scroll["scroll"] > scroll["client"] and scroll["top"] > 0, scroll
        modal.locator(".focus-search input").fill("任务 013")
        page.wait_for_timeout(100)
        assert modal.locator("button[aria-pressed]").count() == 1
        page.keyboard.press("Enter")
        page.wait_for_selector(".focus-options", state="detached", timeout=3000)
        page.wait_for_timeout(80)
        assert "任务 013" in page.locator(".focus-start .focus-choice").inner_text()
        assert page.locator(".focus-start .focus-choice").get_attribute("data-task-id") == "r4-long-t13"
        assert not errors, errors
        print("PASS desktop long select uses a scrollable searchable modal and keyboard Enter")
    finally:
        context.close()


def test_mobile_select_modal(browser, url):
    errors = []
    context, page, errors = mobile_context(browser, 390)
    try:
        active = valid_project("r4-mobile", "第四轮移动项目", "移动任务 000")
        add_tasks(active, 14, "r4-mobile")
        archived = valid_project("r4-mobile-archived", "移动归档项目")
        archived["status"] = "archived"
        seed_local_projects(page, url, [active, archived])
        page.locator('.mobile-bottom-nav button[data-page="projects"]').click()
        page.wait_for_selector(".project-list-toolbar", timeout=5000)
        assert page.locator("select:not(.select-native)").count() == 0

        archive = select_trigger(page, "归档筛选")
        assert archive.evaluate("el => el.getBoundingClientRect().height") == 44
        archive.click()
        page.wait_for_selector(".select-modal", timeout=3000)
        modal = page.locator(".select-modal")
        assert_inside(modal.bounding_box(), 390, 844, "mobile archive select")
        assert page.locator(".select-modal .select-search").count() == 0
        option_style = page.locator(".select-modal .select-option").first.evaluate("el => { const s = getComputedStyle(el); return { height: el.getBoundingClientRect().height, fontSize: s.fontSize } }")
        assert option_style["height"] >= 48 and option_style["fontSize"] == "14px", option_style
        page.locator(".select-modal .select-option", has_text="仅归档").click()
        page.wait_for_selector(".select-modal", state="detached", timeout=3000)
        page.wait_for_timeout(150)
        assert page.locator('select[aria-label="归档筛选"]').input_value() == "archived"
        assert archive.inner_text().strip() == "仅归档"
        assert page.locator(".project-list-grid .project-card", has_text="移动归档项目").count() == 1

        # Enter on the cancel button closes instead of committing the active option.
        archive.click()
        page.wait_for_selector(".select-modal", timeout=3000)
        page.locator(".select-modal-foot button").focus()
        page.keyboard.press("Enter")
        page.wait_for_selector(".select-modal", state="detached", timeout=3000)
        assert page.locator('select[aria-label="归档筛选"]').input_value() == "archived"

        # Escape and backdrop both close, restoring focus to the trigger.
        archive.click()
        page.wait_for_selector(".select-modal", timeout=3000)
        page.keyboard.press("Escape")
        page.wait_for_selector(".select-modal", state="detached", timeout=3000)
        page.wait_for_timeout(80)
        assert archive.evaluate("el => document.activeElement === el")
        archive.click()
        page.wait_for_selector(".select-modal", timeout=3000)
        page.mouse.click(5, 5)
        page.wait_for_selector(".select-modal", state="detached", timeout=3000)

        # Long mobile list: search, inner scrolling, keyboard commit.
        page.locator('button[aria-label="打开计时与专注"]').click()
        page.wait_for_selector(".focus-center", timeout=5000)
        trigger = page.locator(".focus-start .focus-choice")
        trigger.click()
        page.wait_for_selector(".focus-options", timeout=3000)
        modal = page.locator(".focus-options")
        assert_inside(modal.bounding_box(), 390, 844, "mobile long select")
        search = modal.locator(".focus-search input")
        assert search.is_visible()
        options = modal.locator(".focus-results")
        metrics = options.evaluate("el => { el.scrollTop = 60; return { scroll: el.scrollHeight, client: el.clientHeight, top: el.scrollTop } }")
        assert metrics["scroll"] > metrics["client"] and metrics["top"] > 0, metrics
        search.fill("任务 013")
        page.wait_for_timeout(100)
        assert modal.locator("button[aria-pressed]").count() == 1
        page.keyboard.press("Enter")
        page.wait_for_selector(".focus-options", state="detached", timeout=3000)
        page.wait_for_timeout(80)
        assert "任务 013" in trigger.inner_text()
        assert page.locator(".focus-start .focus-choice").get_attribute("data-task-id") == "r4-mobile-t13"
        assert overflow(page) <= 1
        assert not errors, errors
        print("PASS mobile select modal: sizing, backdrop/Esc, search, scroll, keyboard and native sync")
    finally:
        context.close()


def test_mobile_select_320(browser, url):
    errors = []
    context, page, errors = mobile_context(browser, 320, 568)
    try:
        active = valid_project("r4-320", "三二零项目")
        archived = valid_project("r4-320-archived", "三二零归档项目")
        archived["status"] = "archived"
        seed_local_projects(page, url, [active, archived])
        page.locator('.mobile-bottom-nav button[data-page="projects"]').click()
        page.wait_for_selector(".project-list-toolbar", timeout=5000)
        trigger = select_trigger(page, "归档筛选")
        assert trigger.evaluate("el => el.getBoundingClientRect().height") == 44
        trigger.click()
        page.wait_for_selector(".select-modal", timeout=3000)
        modal = page.locator(".select-modal")
        box = modal.bounding_box()
        assert_inside(box, 320, 568, "320 select modal")
        assert box["width"] <= 302, box
        assert overflow(page) <= 1, overflow(page)
        page.locator(".select-modal .select-option", has_text="仅归档").click()
        page.wait_for_selector(".select-modal", state="detached", timeout=3000)
        page.wait_for_timeout(120)
        assert page.locator('select[aria-label="归档筛选"]').input_value() == "archived"
        assert not errors, errors
        print("PASS mobile select at 320px: 44px trigger, modal inside viewport, no overflow")
    finally:
        context.close()


def test_pomodoro_number_inputs(browser, url):
    errors_all = []
    for width, height in ((320, 568), (360, 740), (375, 812), (390, 844), (430, 932)):
        project = valid_project(f"r4-pomo-{width}", "番茄钟输入项目")
        context, page, errors = mobile_context(browser, width, height)
        try:
            seed_local_projects(page, url, [project])
            page.locator('button[aria-label="打开计时与专注"]').click()
            page.wait_for_selector(".focus-center", timeout=5000)
            page.locator(".focus-tabs").get_by_role("button", name="番茄钟").click()
            page.locator(".pomodoro-settings-toggle").click()
            page.wait_for_selector(".pomodoro-settings", timeout=3000)
            page.wait_for_timeout(120)
            metrics = page.evaluate("""() => {
              const settings = document.querySelector('.pomodoro-settings').getBoundingClientRect();
              const inputs = [...document.querySelectorAll('.pomodoro-settings input[type="number"]')].map(el => {
                const r = el.getBoundingClientRect();
                const p = el.parentElement.getBoundingClientRect();
                const s = getComputedStyle(el);
                return { x: r.x, right: r.right, width: r.width, height: r.height, parentWidth: p.width, parentRight: p.right, textAlign: s.textAlign, fontSize: s.fontSize, border: s.borderTopWidth };
              });
              return { settings: { x: settings.x, right: settings.right, width: settings.width }, inputs, scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth };
            }""")
            assert len(metrics["inputs"]) == 4, metrics
            assert metrics["settings"]["x"] >= 0 and metrics["settings"]["right"] <= width + 0.5, (width, metrics)
            for item in metrics["inputs"]:
                assert 55 <= item["width"] <= width, (width, item)
                assert item["right"] <= width + 0.5 and item["x"] >= 0, (width, item)
                assert item["width"] <= item["parentWidth"] + 0.5, (width, item)
                assert item["height"] >= 44, (width, item)
                assert item["textAlign"] == "center", (width, item)
                assert item["fontSize"] == "16px", (width, item)
                assert item["border"] == "1px", (width, item)
            first = page.locator('.pomodoro-settings input[type="number"]').first
            before = first.evaluate("el => getComputedStyle(el).borderTopColor")
            first.focus()
            page.wait_for_timeout(60)
            after = first.evaluate("el => { const s = getComputedStyle(el); return { color: s.borderTopColor, shadow: s.boxShadow } }")
            assert after["color"] != before or after["shadow"] != "none", (width, before, after)
            assert overflow(page) <= 1, (width, overflow(page))
            assert not errors, (width, errors)
        finally:
            context.close()
        errors_all.extend(errors)
    assert not errors_all, errors_all
    print("PASS pomodoro numeric inputs at 320/360/375/390/430: no overflow, 44px, centered, focus ring")


def test_calendar_layout(browser, url):
    errors_all = []
    for width, height in ((320, 568), (360, 740), (375, 812), (390, 844), (430, 932)):
        project = valid_project(f"r4-cal-{width}", "日历项目", "日历任务 A")
        stage = project["stages"][0]
        base = stage["tasks"][0]
        tasks = []
        for index in range(3):
            task = copy.deepcopy(base)
            task["id"] = f"r4-cal-{width}-t{index}"
            task["title"] = f"日历任务 {index + 1}"
            task["dueDate"] = "2026-12-15"
            tasks.append(task)
        stage["tasks"] = tasks
        context, page, errors = mobile_context(browser, width, height)
        try:
            seed_local_projects(page, url, [project])
            page.goto(f"{url}/#calendar", wait_until="domcontentloaded")
            wait_app(page)
            page.wait_for_selector(".calendar-grid .calendar-cell", timeout=5000)
            metrics = page.evaluate("""() => {
              const panel = document.querySelector('.calendar-panel').getBoundingClientRect();
              const wraps = [...document.querySelectorAll('.calendar-panel')];
              const cell = document.querySelector('.calendar-cell:not(.blank)');
              const c = cell.getBoundingClientRect();
              const cs = getComputedStyle(cell);
              const event = document.querySelector('.calendar-event');
              const es = event ? getComputedStyle(event) : null;
              const wrap = document.querySelector('.content-wrap').getBoundingClientRect();
              return {
                panel: { x: panel.x, right: panel.right, width: panel.width },
                wrap: { x: wrap.x, right: wrap.right, width: wrap.width },
                cell: { width: c.width, height: c.height, minHeight: cs.minHeight, padding: cs.padding, top: c.top },
                event: event ? { count: document.querySelectorAll('.calendar-event').length, fontSize: es.fontSize, padding: es.padding } : null,
                scrollWidth: document.documentElement.scrollWidth,
                innerWidth: window.innerWidth,
              };
            }""")
            assert metrics["panel"]["width"] >= width - 26, (width, metrics)
            assert metrics["panel"]["x"] >= 0 and metrics["panel"]["right"] <= width + 0.5, (width, metrics)
            assert metrics["cell"]["height"] >= 77, (width, metrics)
            assert metrics["cell"]["minHeight"] == "78px", (width, metrics)
            assert metrics["cell"]["padding"] == "4px", (width, metrics)
            assert metrics["cell"]["width"] >= (36 if width == 320 else 42), (width, metrics)
            assert metrics["event"] and metrics["event"]["count"] >= 2, (width, metrics)
            assert float(metrics["event"]["fontSize"].replace("px", "")) >= 8.4, (width, metrics)
            assert overflow(page) <= 1, (width, overflow(page))
            assert not errors, (width, errors)
        finally:
            context.close()
        errors_all.extend(errors)

    context = browser.new_context(viewport={"width": 1440, "height": 900}, accept_downloads=True)
    page = context.new_page()
    page.on("pageerror", lambda error: errors_all.append(str(error)))
    try:
        project = valid_project("r4-cal-desktop", "桌面日历项目", "桌面日历任务")
        project["stages"][0]["tasks"][0]["dueDate"] = "2026-12-15"
        seed_local_projects(page, url, [project])
        page.goto(f"{url}/#calendar", wait_until="domcontentloaded")
        wait_app(page)
        page.wait_for_selector(".calendar-grid .calendar-cell", timeout=5000)
        desktop = page.evaluate("""() => {
          const cell = document.querySelector('.calendar-cell:not(.blank)');
          const c = cell.getBoundingClientRect();
          const cs = getComputedStyle(cell);
          const panel = document.querySelector('.calendar-panel').getBoundingClientRect();
          return { height: c.height, width: c.width, minHeight: cs.minHeight, padding: cs.padding, panel: panel.width };
        }""")
        assert desktop["height"] >= 91, desktop
        assert desktop["minHeight"] == "91px" and desktop["padding"] == "7px", desktop
        assert desktop["width"] >= 140, desktop
        assert overflow(page) <= 1
    finally:
        context.close()
    assert not errors_all, errors_all
    print("PASS calendar restored at 320/390 and desktop: 78px mobile cells, 91px desktop, no overflow")


def test_schedule_geometry_all_widths(browser, url):
    errors_all = []
    for width, height in ((360, 740), (375, 812), (430, 932)):
        project, _ids = schedule_setup()
        context, page, errors = mobile_context(browser, width, height)
        try:
            seed_local_projects(page, url, [project])
            page.goto(f"{url}/#schedule", wait_until="domcontentloaded")
            wait_app(page)
            page.wait_for_selector(".schedule-layout", timeout=5000)
            page.wait_for_timeout(220)
            metrics = page.evaluate("""() => {
              const layout = document.querySelector('.schedule-layout').getBoundingClientRect();
              const panel = document.querySelector('.schedule-panel').getBoundingClientRect();
              return { inner: window.innerHeight, bottom: layout.bottom, panel: panel.height, scroll: document.documentElement.scrollHeight };
            }""")
            assert 20 <= metrics["inner"] - metrics["bottom"] <= 30, (width, metrics)
            assert metrics["panel"] > 400, (width, metrics)
            assert metrics["scroll"] <= metrics["inner"] + 10, (width, metrics)
            assert overflow(page) <= 1, (width, overflow(page))
            assert not errors, (width, errors)
        finally:
            context.close()
        errors_all.extend(errors)
    assert not errors_all, errors_all
    print("PASS timeline fills 360/375/430 viewports without page overflow")


def scroll_timeline(page, hour):
    page.evaluate("""(hour) => {
      const g = document.querySelector('.schedule-grid');
      const hh = parseFloat(getComputedStyle(g).getPropertyValue('--hour-height')) || 36;
      g.scrollTop = Math.max(0, hour * hh - g.clientHeight / 3);
    }""", hour)


def grid_target(page, minute_of_day):
    grid = page.locator(".schedule-grid").bounding_box()
    state = page.evaluate("() => { const g = document.querySelector('.schedule-grid'); return { top: g.scrollTop, height: g.scrollHeight } }")
    x = grid["x"] + grid["width"] * 0.62
    y = grid["y"] + state["height"] * minute_of_day / 1440 - state["top"]
    return x, y, grid, state


def touch_resize(page, context, title, edge, minute_of_day, live_text=None, cancel=False, outside=False):
    block = page.locator(".schedule-block", has_text=title).first
    handle = block.locator(".schedule-resize-start" if edge == "start" else ".schedule-resize:not(.schedule-resize-start)")
    block.scroll_into_view_if_needed()
    box = handle.bounding_box()
    assert box and box["width"] > 0 and box["height"] > 0, (title, edge, box)
    sx, sy = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
    tx, ty, grid, state = grid_target(page, minute_of_day)
    if outside:
        tx = grid["x"] + grid["width"] + 80
    cdp = context.new_cdp_session(page)
    cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": sx, "y": sy}]})
    page.wait_for_timeout(340)  # P1-4.1: resize handles also require the long press
    cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": sx, "y": sy + (4 if ty > sy else -4)}]})
    page.wait_for_timeout(60)
    for step in range(1, 9):
        cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": sx + (tx - sx) * step / 8, "y": sy + (ty - sy) * step / 8}]})
        page.wait_for_timeout(35)
    if live_text:
        page.wait_for_timeout(80)
        ghost = page.locator(".schedule-drag-ghost")
        assert ghost.count() == 1, (title, edge)
        assert live_text in ghost.inner_text(), (title, edge, ghost.inner_text())
    if cancel:
        cdp.send("Input.dispatchTouchEvent", {"type": "touchCancel", "touchPoints": []})
    else:
        cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    page.wait_for_timeout(650)


def schedule_setup():
    project = valid_project("r4-sched", "日程调整项目", "日程任务 A")
    stage = project["stages"][0]
    base = stage["tasks"][0]
    tasks = []
    for index, title in enumerate(("日程任务 A", "日程任务 B", "日程任务 C")):
        task = copy.deepcopy(base)
        task["id"] = f"r4-sched-t{index}"
        task["title"] = title
        tasks.append(task)
    tasks[0]["plannedStart"] = f"{DATE}T09:00"
    tasks[0]["plannedEnd"] = f"{DATE}T10:00"
    tasks[1]["plannedStart"] = f"{DATE}T11:00"
    tasks[1]["plannedEnd"] = f"{DATE}T12:00"
    stage["tasks"] = tasks
    return project, [task["id"] for task in tasks]


def test_schedule_fill_and_resize(browser, url):
    errors_all = []
    for width, height, expect_panel in ((390, 844, 540), (320, 568, 240)):
        project, ids = schedule_setup()
        context, page, errors = mobile_context(browser, width, height)
        try:
            seed_local_projects(page, url, [project])
            page.goto(f"{url}/#schedule", wait_until="domcontentloaded")
            wait_app(page)
            page.locator('input[aria-label="计划日期"]').fill(DATE)
            page.wait_for_timeout(220)
            page.wait_for_selector(".schedule-block", timeout=5000)
            page.wait_for_timeout(250)
            geometry = page.evaluate("""() => {
              const layout = document.querySelector('.schedule-layout').getBoundingClientRect();
              const panel = document.querySelector('.schedule-panel').getBoundingClientRect();
              const board = document.querySelector('.unscheduled-panel').getBoundingClientRect();
              const grid = document.querySelector('.schedule-grid');
              return {
                innerHeight: window.innerHeight,
                layout: { top: layout.top, bottom: layout.bottom, height: layout.height },
                panel: { top: panel.top, bottom: panel.bottom, height: panel.height },
                board: { top: board.top, bottom: board.bottom, height: board.height },
                scrollHeight: document.documentElement.scrollHeight,
                grid: { scroll: grid.scrollHeight, client: grid.clientHeight },
              };
            }""")
            gap = geometry["innerHeight"] - geometry["layout"]["bottom"]
            assert geometry["panel"]["height"] > expect_panel, (width, geometry)
            assert 20 <= gap <= 30, (width, gap, geometry)
            assert abs(geometry["panel"]["top"] - geometry["board"]["top"]) <= 2, (width, geometry)
            assert geometry["grid"]["scroll"] > geometry["grid"]["client"], (width, geometry)
            assert geometry["scrollHeight"] <= geometry["innerHeight"] + 10, (width, geometry)
            if width == 390:
                assert geometry["panel"]["height"] >= 550, geometry

            touch_resize(page, context, "日程任务 A", "start", 8 * 60 + 37, live_text="开始 08:30")
            saved = stored_task(page, ids[0])
            assert saved["plannedStart"].endswith("T08:30"), saved
            assert saved["plannedEnd"].endswith("T10:00"), saved
            assert page.locator(".schedule-block", has_text="日程任务 A").count() == 1
            page.reload(wait_until="domcontentloaded")
            wait_app(page)
            page.locator('input[aria-label="计划日期"]').fill(DATE)
            page.wait_for_timeout(200)
            page.wait_for_selector(".schedule-block", timeout=5000)
            assert stored_task(page, ids[0])["plannedStart"].endswith("T08:30")

            # Conflict: extending into 11:00-12:00 is rejected and not persisted.
            touch_resize(page, context, "日程任务 A", "end", 11 * 60 + 30)
            saved = stored_task(page, ids[0])
            assert saved["plannedStart"].endswith("T08:30") and saved["plannedEnd"].endswith("T10:00"), saved
            warning = page.locator(".conflict-warning")
            assert warning.count() >= 1 and "冲突" in warning.first.inner_text(), warning.all_inner_texts()

            # 15-minute snapping: 10:43 rounds to 10:45 and saves.
            touch_resize(page, context, "日程任务 A", "end", 10 * 60 + 43, live_text="结束 10:45")
            saved = stored_task(page, ids[0])
            assert saved["plannedStart"].endswith("T08:30") and saved["plannedEnd"].endswith("T10:45"), saved

            # Touch cancel restores and writes nothing.
            touch_resize(page, context, "日程任务 A", "end", 12 * 60 + 30, live_text="结束 12:30", cancel=True)
            saved = stored_task(page, ids[0])
            assert saved["plannedEnd"].endswith("T10:45"), saved
            assert "取消" in page.locator(".conflict-warning").first.inner_text()

            # Releasing outside the timeline does not write and explains why.
            touch_resize(page, context, "日程任务 A", "end", 13 * 60, outside=True)
            saved = stored_task(page, ids[0])
            assert saved["plannedEnd"].endswith("T10:45"), saved
            assert "未保存" in page.locator(".conflict-warning").first.inner_text()
            assert overflow(page) <= 1, (width, overflow(page))
            assert not errors, (width, errors)
        finally:
            context.close()
        errors_all.extend(errors)
    assert not errors_all, errors_all
    print("PASS timeline fills viewport at 390/320 and touch resize snaps, saves, conflicts, cancels and persists")


def main():
    port = free_port()
    proc = None
    try:
        proc = start_vite(port)
        url = f"http://localhost:{port}"
        with sync_playwright() as playwright:
            try:
                browser = playwright.chromium.launch(channel="chrome", headless=True)
            except Exception:
                browser = playwright.chromium.launch(headless=True)
            try:
                test_desktop_select_popover_and_form(browser, url)
                test_desktop_long_select_uses_modal(browser, url)
                test_mobile_select_modal(browser, url)
                test_mobile_select_320(browser, url)
                test_pomodoro_number_inputs(browser, url)
                test_calendar_layout(browser, url)
                test_schedule_geometry_all_widths(browser, url)
                test_schedule_fill_and_resize(browser, url)
            finally:
                browser.close()
        print("ALL PHASE 13 ROUND-4 TESTS PASSED")
    finally:
        if proc:
            stop_process(proc)


if __name__ == "__main__":
    main()
