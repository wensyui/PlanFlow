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
    for width in (1366, 360):
        page = browser.new_page(viewport={'width': width, 'height': 820}, service_workers='block')
        page.route('**/*', lambda route: route.continue_() if route.request.url.startswith(origin + '/') else route.abort())
        page.set_default_timeout(4000)
        page.clock.set_fixed_time('2026-12-22T09:40:00')
        page.goto(origin)
        count = page.locator('.home-metrics b').first.inner_text()

        fab = page.locator('.inbox-add')
        box = fab.bounding_box()
        page.mouse.move(box['x'] + 20, box['y'] + 20)
        page.mouse.down()
        page.mouse.move(90, 250, steps=8)
        page.mouse.up()
        assert not page.locator('.modal').count()
        assert abs(fab.bounding_box()['x'] - 70) < 2

        def add(title, mode):
            page.locator('.inbox-add').click()
            page.locator('.modal input[name=title]').fill(title)
            page.get_by_text(mode, exact=True).click()
            page.get_by_text('确认添加', exact=True).click()

        add('临时测试一', '稍后处理')
        assert page.locator('.home-metrics b').first.inner_text() == count
        page.goto(origin + '/#inbox')
        page.reload()
        page.get_by_text('临时测试一', exact=True).first.wait_for()
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        assert abs(fab.bounding_box()['x'] - 70) < 2
        add('临时测试二', '立即处理')
        page.get_by_text('确认插入', exact=True).click()
        page.locator('.task-drawer').wait_for()
        page.reload()
        add('临时测试三', '立即处理')
        page.get_by_text('与「临时测试二」时间冲突', exact=False).wait_for()
        page.get_by_text('确认插入', exact=True).click()
        page.get_by_label('关闭任务详情').click()
        page.get_by_text('前往每日计划', exact=False).click()
        if width < 768:
            page.locator('.phone-plan-date').click(delay=550)
        page.get_by_text('撤销紧急排程', exact=True).click()
        page.get_by_text('撤销紧急排程', exact=True).wait_for(state='hidden')
        add('临时测试四', '立即处理')
        page.get_by_text('今天安排', exact=True).click()
        page.get_by_text('确认添加', exact=True).click()
        if width < 768:
            page.locator('.plan-rail button').click()
        page.get_by_text('临时测试三', exact=True).first.wait_for()
        if width==1366:
            for w in (1440,1366,1280,1152,1024,820,768):
                page.set_viewport_size({'width':w,'height':820})
                page.wait_for_timeout(200)
                positions=page.locator('.schedule-tools').evaluate('''el=>[...el.querySelectorAll('.schedule-date-controls, summary, .schedule-scale, .schedule-scale + button, .flex-budget button')].map(n=>Math.round(n.getBoundingClientRect().top+n.offsetHeight/2))''')
                print('tools',w,positions)
                assert max(positions)-min(positions)<=2
            page.set_viewport_size({'width':1366,'height':820})
        page.goto(origin+'/#inbox')
        page.reload()
        row=page.locator('.task-line').filter(has_text='临时测试一').first
        row.get_by_text('转入项目').click()
        page.get_by_role('button', name='目标项目与阶段').click()
        page.locator('.select-option').nth(4).click()
        page.get_by_text('确认转入',exact=True).click()
        row.wait_for(state='hidden')
        page.goto(origin+'/#stats')
        page.reload()
        page.get_by_text('本周临时事务',exact=True).wait_for()
        page.get_by_text('新增 4 项',exact=False).first.wait_for()
        page.close()
        print('PASS', width)
    browser.close()
    server.shutdown()
