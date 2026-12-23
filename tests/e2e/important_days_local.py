"""Run against a local dist build. All external requests are blocked."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from playwright.sync_api import sync_playwright


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


root = Path(__file__).resolve().parents[2]
with ThreadingHTTPServer(('127.0.0.1', 0), partial(Handler, directory=str(root / 'dist'))) as server, sync_playwright() as pw:
    Thread(target=server.serve_forever, daemon=True).start()
    origin = f'http://127.0.0.1:{server.server_port}'
    browser = pw.chromium.launch(channel='msedge')
    for width in (320, 360, 390, 430, 1366):
        page = browser.new_page(viewport={'width': width, 'height': 820}, service_workers='block')
        page.route('**/*', lambda route: route.continue_() if route.request.url.startswith(origin + '/') else route.abort())
        page.set_default_timeout(4000)
        page.clock.set_fixed_time('2026-12-22T09:40:00')
        print(width, 'start',flush=True)
        def visit(path):
            page.goto(origin + '/#' + path)
            page.locator('.app-shell').wait_for()
            page.reload()
            page.locator('.app-shell').wait_for()
        def pick(label, option):
            trigger = page.locator(f'.select-trigger[aria-label="{label}"]')
            trigger.click()
            popup = page.locator('.select-modal,.select-popover')
            popup.wait_for()
            box = popup.bounding_box()
            assert box['x'] >= 0 and box['x'] + box['width'] <= width + 0.5, (label, box)
            assert box['y'] >= 0 and box['y'] + box['height'] <= 820.5, (label, box)
            page.locator('.select-option').get_by_text(option, exact=True).click()
            assert option in trigger.inner_text()
        visit('important-days')
        pick('重要日排序','由近到远')
        pick('分类筛选','全部分类')
        for i in range(3):
            page.locator('.id-page .primary-btn').click()
            if i==0:
                page.locator('[aria-label="选择图标"]').click()
                page.locator('.id-icons').get_by_text('🎓',exact=True).click()
                assert page.input_value('[name=icon]')=='🎓'
                pick('计时方式','倒计时')
                pick('重复','每年')
                pick('分类','自定义分类')
                page.fill('[name=category]', '很长的自定义分类' * 3)
                page.locator('.id-form summary').click()
                pick('关联项目','无')
                assert page.locator('.id-form').evaluate('e=>e.scrollWidth<=e.clientWidth+1')
            page.fill('[name=title]', '考试' + str(i) + '长名称' * 10)
            page.fill('[name=date]', '2026-12-25')
            assert not page.is_checked('[name=showOnHome]')
            page.check('[name=pinned]')
            page.check('[name=showOnCalendar]')
            page.fill('[name=reminderDays]', '3')
            page.locator('.id-actions .primary-btn').click()
            page.locator('.id-item').nth(i).wait_for()
        if width < 768:
            assert page.locator('.id-item').first.bounding_box()['height'] <= 52
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
        visit('home')
        page.locator('.home-metrics').wait_for(state='attached')
        assert not page.locator('.id-strip').count()
        visit('important-days')
        for i in range(3):
            page.locator('.id-item>button:last-child').nth(i).click()
            page.get_by_text('在首页展示',exact=True).click()
        visit('home')
        strip = page.locator('.id-strip')
        strip.wait_for()
        assert strip.locator('strong').count()==3 and '3' in strip.inner_text()
        assert strip.bounding_box()['height']<=36
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
        def check_readonly():
            page.locator('.id-summary').wait_for()
            assert not page.locator('.id-form').get_by_text('编辑',exact=True).count()
            assert not page.locator('.id-form input').count()
            page.locator('[data-modal-close]').first.click()
        strip.locator('div button').first.click()
        check_readonly()
        page.get_by_label('查看全部重要日').click()
        for i in range(3):
            page.locator('.id-main').nth(i).click()
            page.locator('.id-form').get_by_text('编辑',exact=True).wait_for()
            page.locator('.id-form [type=checkbox]').first.uncheck()
            page.locator('[data-modal-close]').first.click()
        visit('home')
        assert not strip.count()
        page.locator('.bell-btn').click()
        assert page.locator('.notification-item').filter(has_text='考试').count()==3
        page.locator('.notification-item').filter(has_text='考试').first.click()
        check_readonly()
        page.locator('.global-search input').fill('考试')
        page.locator('.search-results button').filter(has_text='重要日').first.click()
        check_readonly()
        visit('calendar')
        if width<768:
            cell=page.locator('.calendar-cell[data-date="2026-12-25"]')
            marker=cell.locator('.month-day-marker')
            assert marker.inner_text()=='🎓'
            date=cell.locator('.calendar-day').bounding_box()
            icon=marker.bounding_box()
            assert abs(date['y']+date['height']/2-icon['y']-icon['height']/2)<1 and icon['x']>=date['x']+date['width']-0.5
            assert marker.evaluate('e=>e.scrollWidth<=e.clientWidth+1'), (width,icon,marker.evaluate('e=>[e.scrollWidth,getComputedStyle(e).font]'))
            assert page.locator('.month-day-list .id-link').count()==0
            marker.click()
            assert page.locator('.month-day-list .id-link').count()==3
            assert '还有 3 天' in page.locator('.month-day-list').inner_text()
            marker.click()
            assert page.locator('.month-day-list .id-link').count()==0
            marker.click()
        else:
            page.locator('.calendar-cell[data-date="2026-12-25"] .calendar-day').click()
        page.locator('.id-link').first.wait_for()
        assert page.locator('.id-link').count()==3
        page.locator('.id-link').first.click()
        check_readonly()
        visit('important-days')
        page.locator('.id-item>button:last-child').first.click()
        page.locator('.id-menu').get_by_text('归档',exact=True).click()
        page.locator('.id-tabs button').last.click()
        assert page.locator('.id-item').count()==1
        page.locator('.id-item>button:last-child').click()
        page.locator('.id-menu').get_by_text('恢复',exact=True).click()
        page.locator('.id-tabs button').first.click()
        assert page.locator('.id-item').count()==3
        page.locator('.id-item>button:last-child').first.click()
        page.locator('.id-menu').get_by_text('删除',exact=True).click()
        page.locator('.modal-actions .danger-btn').click()
        page.reload()
        page.locator('.id-item').first.wait_for()
        assert page.locator('.id-item').count()==2
        if width<768:
            visit('calendar')
            dot=page.locator('.calendar-cell[data-date="2026-12-25"] .month-day-marker i')
            assert dot.bounding_box()['width']>=9
            visit('important-days')
            page.locator('.id-item>button:last-child').first.click()
            page.locator('.id-menu').get_by_text('归档',exact=True).click()
            visit('calendar')
            cell=page.locator('.calendar-cell[data-date="2026-12-25"]')
            cell.locator('.calendar-day').click()
            assert not page.locator('.month-day-list .id-link').count()
            cell.locator('.month-day-marker').click()
            page.locator('.id-summary').wait_for()
            assert '还有 3 天' in page.locator('.id-summary').inner_text()
            assert not page.locator('.month-day-list .id-link').count()
            page.locator('.id-card-actions button').first.click()
            page.locator('.id-full').wait_for()
            assert page.locator('.id-full').bounding_box()['width']>=width-1
            page.locator('.id-full button').click()
            page.locator('.id-summary').wait_for()
            page.evaluate("Object.defineProperty(navigator,'canShare',{value:()=>false})")
            with page.expect_download() as download:
                page.locator('.id-card-actions button').last.click()
            assert download.value.suggested_filename.endswith('.png')
            assert download.value.path().read_bytes()[:4]==bytes([137,80,78,71])
        page.close()
        print(width, 'OK')
    browser.close()
    server.shutdown()
