"""Phase 30: P1-1 Web Push client and deep-link checks.

Runs against local-only Vite data; no real Supabase or push service is used.
The push subscription API and Service Worker push delivery require a separate
deployment authorization and are covered by unit/Mock contract tests.
"""

import sys
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))

from phase1_fixes import (  # noqa: E402
    MockHandler,
    QuietServer,
    STATE,
    free_port,
    login,
    new_page,
    reset_state,
    seed_local_projects,
    start_vite,
    stop_process,
    valid_project,
    wait_app,
)

PUSH_P256 = "BEK85iMwdQhc1Irph4rf83uVxeoIWcIaBM0YglNKdm3RxuED4QxlD3fdGeKvGdNPkx69A5gJKdcU2ZDDz6LnZjk"
PUSH_AUTH = "BwcHBwcHBwcHBwcHBwcHBw"


def fake_push_init_script():
    return f"""
      (() => {{
        let subscription = null
        class FakePushSubscription {{
          constructor() {{
            this.endpoint = 'https://push.example/sub'
            this.expirationTime = null
          }}
          toJSON() {{
            return {{
              endpoint: this.endpoint,
              expirationTime: this.expirationTime,
              keys: {{ p256dh: '{PUSH_P256}', auth: '{PUSH_AUTH}' }},
            }}
          }}
          async unsubscribe() {{ subscription = null; return true }}
        }}
        const registration = {{
          pushManager: {{
            async getSubscription() {{ return subscription }},
            async subscribe(options) {{
              if (!subscription) subscription = new FakePushSubscription()
              subscription.options = options
              return subscription
            }},
          }},
        }}
        Object.defineProperty(window, 'PushManager', {{ configurable: true, value: function PushManager() {{}} }})
        Object.defineProperty(navigator, 'serviceWorker', {{
          configurable: true,
          value: {{
            ready: Promise.resolve(registration),
            register: async () => registration,
            getRegistration: async () => registration,
            addEventListener: () => {{}},
            removeEventListener: () => {{}},
          }},
        }})
        Object.defineProperty(Notification, 'permission', {{ configurable: true, get: () => 'default' }})
        Notification.requestPermission = async () => 'granted'
      }})()
    """


def test_deep_link_opens_target_task(browser, url):
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    try:
        project = valid_project("push-target", "推送目标项目", "推送目标任务")
        seed_local_projects(page, url, [project])
        page.goto(
            f"{url}/?push=1&pushProject=push-target&pushStage=push-target-s1&pushTask=push-target-t1",
            wait_until="domcontentloaded",
        )
        wait_app(page)
        page.wait_for_selector(".task-drawer", timeout=10000)
        assert "推送目标任务" in page.locator(".task-drawer").inner_text()
        assert "pushProject" not in page.url
        assert "pushTask" not in page.url
        assert not errors, errors
        page.locator('.task-drawer [aria-label="编辑任务"]').click()
        toggle = page.locator('.task-form input[name="reminderEnabled"]')
        assert toggle.is_checked()
        toggle.uncheck()
        page.locator('.task-form button[type=submit]').click()
        page.wait_for_function('''() => JSON.parse(localStorage.getItem('planflow-v1-projects'))
            .find(p=>p.id==='push-target').stages[0].tasks[0].reminderEnabled === false''', timeout=5000)
        print("PASS task notification opt-out")
        print("PASS notification deep link opens the target task and clears query params")
    finally:
        context.close()


def test_unknown_deep_link_is_safe(browser, url):
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    try:
        project = valid_project("push-known", "已有项目", "已有任务")
        seed_local_projects(page, url, [project])
        page.goto(
            f"{url}/?push=1&pushProject=missing&pushStage=missing-s&pushTask=missing-t",
            wait_until="domcontentloaded",
        )
        wait_app(page)
        page.wait_for_selector(".toast:has-text('提醒任务不存在')", timeout=10000)
        assert page.locator(".task-drawer").count() == 0
        assert "pushProject" not in page.url
        assert not errors, errors
        print("PASS unknown notification target shows a safe message without opening data")
    finally:
        context.close()


def test_settings_explains_login_requirement(browser, url):
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    try:
        project = valid_project("push-settings", "设置项目", "时间轴测试")
        today = page.evaluate("new Date().toLocaleDateString('sv-SE')")
        project["stages"][0]["tasks"][0].update(dueDate="", plannedStart=today+"T09:00", plannedEnd=today+"T10:00")
        seed_local_projects(page, url, [project])
        page.goto(f"{url}/#settings", wait_until="domcontentloaded")
        wait_app(page)
        panel = page.locator('[data-settings="web-push"]')
        panel.wait_for(timeout=10000)
        assert panel.locator('[data-web-push-state="login"]').count() == 1
        assert "登录云端账号后可开启" in panel.inner_text()
        assert "站内提醒" in panel.inner_text()
        assert not errors, errors
        prefs = page.locator('.reminder-preferences')
        prefs.get_by_label("今日计划提醒", exact=True).check()
        prefs.get_by_label("今日计划提醒时间").fill("08:35")
        prefs.get_by_text("计划于 08:30 提醒，提前 5 分钟").wait_for()
        page.reload()
        wait_app(page)
        assert prefs.get_by_label("今日计划提醒时间").input_value() == "08:35"
        prefs.get_by_label("今日计划提醒时间").fill("00:00")
        page.locator(".reminder-preview").get_by_text("今日计划 · 已到 00:00", exact=False).wait_for(timeout=5000)
        page.get_by_role("button", name="查看提醒").click()
        page.locator(".notification-item").filter(has_text="09:00 时间轴测试").click(timeout=5000)
        page.wait_for_url("**/#schedule", timeout=5000)
        assert page.locator('input[aria-label="计划日期"]').input_value() == today
        print("PASS scheduled-only summary opens today's timeline")
        page.set_viewport_size({"width": 390, "height": 844})
        page.goto(f"{url}/#checkin", wait_until="domcontentloaded")
        page.locator(".page-actions").get_by_role("button", name="新建常驻任务").click()
        form = page.locator(".checkin-form")
        form.locator("input").first.fill("阅读")
        assert not form.get_by_label("每日提醒").is_checked()
        form.get_by_label("每日提醒").check()
        form.get_by_label("打卡提醒时间").fill("23:59")
        form.get_by_text("计划于 23:50 提醒，提前 9 分钟").wait_for()
        form.locator("button[type=submit]").click()
        page.locator(".checkin-card").get_by_text("提醒 23:50").wait_for(timeout=5000)
        page.reload()
        page.locator(".checkin-card").get_by_text("提醒 23:50").wait_for(timeout=5000)
        assert not errors, errors
        print("PASS mobile check-in time")
        print("PASS reminder preferences retain original minutes and show rounded time")
        print("PASS Web Push settings explains the cloud-login requirement")
    finally:
        context.close()


def test_push_subscription_flow(browser, cloud_url):
    reset_state()
    uid = "push-account"
    STATE["data"][uid] = [valid_project("push-account-project", "通知账号项目")]
    errors, console_errors = [], []
    context, page = new_page(browser, errors, console_errors)
    requests = []
    page.add_init_script(fake_push_init_script())

    def push_api(route, request):
        requests.append({
            "method": request.method,
            "body": request.post_data_json,
            "auth": request.headers.get("authorization"),
        })
        route.fulfill(status=204)

    context.route("**/api/push/subscriptions", push_api)
    try:
        page.goto(cloud_url, wait_until="domcontentloaded")
        wait_app(page)
        login(page, f"{uid}@test.com")
        page.wait_for_selector(".sync-status:has-text('已同步')", timeout=15000)
        page.locator('.sidebar .nav-item[data-nav="设置与数据"]').click()
        panel = page.locator('[data-settings="web-push"]')
        panel.wait_for(timeout=10000)
        page.wait_for_selector('[data-web-push-state="ready"]', timeout=10000)
        page.locator('[data-web-push-action="enable"]').click()
        page.wait_for_selector('[data-web-push-state="subscribed"]', timeout=10000)
        assert page.locator('[data-web-push-action="disable"]').count() == 1
        assert page.evaluate("localStorage.getItem('planflow-push-owner-v1')") == uid
        assert len(requests) == 1
        assert requests[0]["method"] == "POST"
        assert requests[0]["auth"] == f"Bearer token-{uid}"
        assert requests[0]["body"]["subscription"]["endpoint"] == "https://push.example/sub"
        assert requests[0]["body"]["vapidPublicKey"] == PUSH_P256
        assert requests[0]["body"]["timezone"]
        assert requests[0]["body"]["consentVersion"]

        page.locator('[data-web-push-action="disable"]').click()
        page.wait_for_selector('[data-web-push-state="ready"]', timeout=10000)
        assert len(requests) == 2
        assert requests[1]["method"] == "DELETE"
        assert requests[1]["body"]["endpoint"] == "https://push.example/sub"
        assert page.evaluate("localStorage.getItem('planflow-push-owner-v1')") is None
        assert not errors, errors
        print("PASS Web Push settings subscribes, sends the API payload and unsubscribes")
    finally:
        context.close()


def main():
    mock_port = free_port()
    server = QuietServer(("127.0.0.1", mock_port), MockHandler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    port = free_port()
    cloud_port = free_port()
    local_proc = None
    cloud_proc = None
    try:
        local_proc = start_vite(port)
        cloud_proc = start_vite(cloud_port, {
            "VITE_SUPABASE_URL": f"http://127.0.0.1:{mock_port}",
            "VITE_SUPABASE_ANON_KEY": "test-anon-key",
            "VITE_VAPID_PUBLIC_KEY": PUSH_P256,
        })
        url = f"http://localhost:{port}"
        cloud_url = f"http://localhost:{cloud_port}"
        with sync_playwright() as playwright:
            try:
                browser = playwright.chromium.launch(channel="chrome", headless=True)
            except Exception:
                browser = playwright.chromium.launch(headless=True)
            try:
                test_deep_link_opens_target_task(browser, url)
                test_unknown_deep_link_is_safe(browser, url)
                test_settings_explains_login_requirement(browser, url)
                test_push_subscription_flow(browser, cloud_url)
            finally:
                browser.close()
        print("ALL PHASE 30 WEB PUSH CLIENT TESTS PASSED")
    finally:
        if local_proc:
            stop_process(local_proc)
        if cloud_proc:
            stop_process(cloud_proc)
        server.shutdown()


if __name__ == "__main__":
    main()
