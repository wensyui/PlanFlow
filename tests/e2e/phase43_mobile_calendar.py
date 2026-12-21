"""Local calendar and reminder layout regression."""
from datetime import date, timedelta
from phase37_p1_4_mobile import touch_drag, stored_task
from playwright.sync_api import sync_playwright
from phase1_fixes import start_vite, stop_process, free_port, seed_local_projects, valid_project
from phase14_desktop_restore import plan_meta


def run(browser, url):
    page = browser.new_page(viewport={"width": 390, "height": 840}, has_touch=True, is_mobile=True)
    page.set_default_timeout(6000)
    project = valid_project("p1", "日历测试", "检查一个很长的任务名称能否完整显示")
    stage = project["stages"][0]
    start = (date.today()-timedelta(days=10)).isoformat()
    project["startDate"] = stage["startDate"] = stage["tasks"][0]["startDate"] = start
    project["endDate"] = stage["endDate"] = (date.today()+timedelta(days=10)).isoformat()
    stage["tasks"] = [dict(stage["tasks"][0], id=f"t{i}", dueDate=date.today().isoformat(),
                           status="done" if i == 2 else "todo") for i in range(3)]
    meta = plan_meta()
    meta["planflowMeta"]["checkinTasks"][0].update(title="每天坚持阅读半小时", reminderEnabled=True, reminderTime="09:00")
    seed_local_projects(page, url, [project, meta])
    nav = lambda name: page.locator(f'.mobile-bottom-nav [data-page="{name}"]').click()
    tab = lambda name: page.locator(".calendar-heading-actions").get_by_role("button", name=name, exact=True).click()
    page.goto(url+"/?legacy#today")
    page.wait_for_selector(".welcome-row h1")
    nav("calendar")
    assert page.locator(".calendar-event-title").first.evaluate("""e => {
      const css = getComputedStyle(e)
      return e.clientHeight === 2 * parseFloat(css.lineHeight) && css.overflow === 'hidden'
        && css.paddingBottom === '0px' && e.parentElement.clientHeight === e.clientHeight + 2
    }""")
    page.locator(".calendar-cell.today .calendar-day").click()
    assert page.locator(".calendar-grid").is_visible()
    page.locator(".calendar-more").first.click()
    assert page.locator(".phone-task").count() == 3
    page.keyboard.press("Escape")
    page.locator(".phone-task").first.wait_for(state="hidden")
    tab("周")
    assert page.locator(".phone-date").count() == 7
    assert page.locator(".phone-date .phone-task").count() == 3
    page.locator(".phone-group:enabled").first.click()
    assert not page.locator(".phone-task").count()
    page.get_by_label("全部展开").click()
    assert page.locator(".phone-task").count() == 3
    for width in (320, 360, 390, 430):
        page.set_viewport_size({"width": width, "height": 810})
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"), width
        assert page.locator(".calendar-head").evaluate("e=>e.scrollWidth<=e.clientWidth"), width
    tab("日")
    assert page.locator(".phone-dates button").count() == 7
    assert page.locator(".phone-task").count() == 2
    page.locator(".phone-task .live-check").first.click()
    assert page.locator(".phone-task").count() == 1
    tab("周")
    page.set_viewport_size({"width": 390, "height": 1024})
    source = page.locator(".phone-task-name").first.bounding_box()
    dest = page.locator(".phone-date").nth((date.today().weekday()+1)%7)
    target = dest.bounding_box()
    touch_drag(page, page.context.new_cdp_session(page),
               (source["x"]+40, source["y"]+10), (target["x"]+40, target["y"]+15), hold_ms=340)
    assert stored_task(page, "t0")["dueDate"] == dest.get_attribute("data-calendar-date")
    nav("checkin")
    page.locator(".checkin-time").first.wait_for()
    for width in (320, 360, 390, 430):
        page.set_viewport_size({"width": width, "height": 810})
        assert page.locator(".checkin-time").first.evaluate("""e=>{
          const title=e.previousElementSibling
          return title.getBoundingClientRect().bottom<=e.getBoundingClientRect().top &&
            title.scrollHeight<=title.clientHeight+1 && document.documentElement.scrollWidth<=innerWidth
        }"""), width
    page.set_viewport_size({"width": 1280, "height": 900})
    page.goto(url+"/?desktop#calendar")
    tab("周")
    page.wait_for_selector(".week-grid")
    assert page.locator(".agenda-panel").is_visible()
    page.close()
    print("PASS phone calendar, check-in widths and desktop week")


if __name__ == "__main__":
    port = free_port()
    server = start_vite(port)
    try:
        with sync_playwright() as pw:
            try:
                browser = pw.chromium.launch(channel="chrome", headless=True)
            except Exception:
                browser = pw.chromium.launch(headless=True)
            run(browser, f"http://localhost:{port}")
            browser.close()
    finally:
        stop_process(server)
