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
    for width in (1366, 320, 360, 390, 430):
        page = browser.new_page(has_touch=width<768, viewport={'width': width, 'height': 820}, service_workers='block')
        page.route('**/*', lambda route: route.continue_() if route.request.url.startswith(origin + '/') else route.abort())
        page.set_default_timeout(4000)
        page.clock.set_fixed_time('2026-12-22T09:40:00')
        page.add_init_script("""(() => {
          if(localStorage.getItem('planflow-v1-projects')) return
          const template = {description:'', startDate:'', endDate:''}
          const tasks = ['回复消息','取快递','整理资料','提交材料','五分钟速记','长任务完整名称测试'].map((title,i)=>{
            const time=m=>'2026-12-22T'+String(9+Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0')
            return {id:'test'+i,title,status:'todo',priority:'medium',startDate:'',dueDate:'',description:'',
              completionCriteria:'',estimatedHours:i===5?24:1,steps:[],cautions:[],subtasks:[],notes:[],resources:[],
              plannedStart:time(i*15),plannedEnd:time(i===4?65:i===5?150:i*15+15)}
          })
          localStorage.setItem('planflow-v1-projects',JSON.stringify([{...template,id:'p',title:'密集计划',category:'工作',
            status:'active',priority:'medium',color:'#5566aa',stages:[{...template,id:'s',title:'阶段',tasks}]}]))
        })()""")
        page.goto(origin+'/#schedule')
        blocks = page.locator('.schedule-block')
        blocks.nth(5).wait_for()
        if width < 768:
            bar = page.locator('.phone-plan-bar')
            date = page.locator('.phone-plan-date')
            assert date.inner_text().endswith('（今天）')
            page.get_by_label('前一天').click()
            assert date.inner_text().endswith('（昨天）')
            page.get_by_label('后一天').click()
            assert bar.bounding_box()['height'] == 40
            pill = page.locator('.plan-date-pill').bounding_box()
            assert abs(pill['x']+pill['width']/2-width/2)<1
            assert not page.locator('.schedule-tools').count()
            page.get_by_label('后一天').click()
            assert page.get_by_label('计划日期',exact=True).input_value()=='2026-12-23'
            assert date.inner_text().endswith('（明天）')
            page.mouse.move(width/2,pill['y']+16)
            page.mouse.down()
            page.mouse.move(width/2+55,pill['y']+16,steps=5)
            page.mouse.up()
            assert page.get_by_label('计划日期',exact=True).input_value()=='2026-12-22'
            session=page.context.new_cdp_session(page)
            def touch(kind,points):
                session.send('Input.dispatchTouchEvent',{'type':kind,'touchPoints':[{'x':x,'y':y,'id':i} for i,(x,y) in enumerate(points)]})
            def options():
                pos=page.locator('.phone-plan-date').bounding_box()
                touch('touchStart',[(width/2,pos['y']+16)])
                page.wait_for_timeout(600)
                assert page.locator('.phone-plan-options').is_visible(),page.evaluate('document.elementFromPoint(innerWidth/2,76)?.outerHTML.slice(0,180)')
                touch('touchEnd',[])
                page.locator('.phone-plan-options').wait_for()
            rail = page.locator('.plan-rail button')
            grid = page.locator('.schedule-grid')
            page.wait_for_timeout(100)
            before = grid.evaluate('el=>el.scrollTop')
            for expanded in (True,False,True):
                rail.click()
                page.wait_for_timeout(80)
                assert page.locator('.unscheduled-panel').is_visible() == expanded
                assert abs(before-grid.evaluate('el=>el.scrollTop'))<1
                box = rail.bounding_box()
                assert box['width']==24 and box['height']==48
                assert grid.bounding_box()['x']+grid.bounding_box()['width'] <= box['x']+0.1
                if expanded:
                    assert box['x']+24 <= page.locator('.unscheduled-panel').bounding_box()['x']+0.1
            print('toolbar and rail PASS',width,before,flush=True)

        def verify(height):
            report = blocks.evaluate_all("""nodes=>nodes.map(n=>{
              const r=n.getBoundingClientRect(), b=n.querySelector('b').getBoundingClientRect()
              return [r.top,r.bottom,b.top,b.bottom,b.width,n.dataset.density]
            })""")
            print(width,height,report[0],flush=True)
            assert len(report)==6
            for j,(top,bottom,a,b,w,kind) in enumerate(report[:4]):
                assert kind=='short' and abs(bottom-top-height/4)<1
                assert w>22 and top<=a<b<=bottom and abs(top+bottom-a-b)<2
                assert bottom<=report[j+1][0]+0.1
            assert report[4][-1]=='marker'
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')

        verify(112)
        if width<768:
            rect=grid.bounding_box()
            x=rect['x']+rect['width']*.7
            y=rect['y']+170
            touch('touchStart',[(x,y-50)])
            touch('touchStart',[(x,y-50),(x,y+50)])
            touch('touchMove',[(x,y-65),(x,y+65)])
            touch('touchEnd',[])
            page.wait_for_timeout(180)
            h=page.locator('.schedule-hour').first.bounding_box()['height']
            assert abs(h-146)<=1,h
            assert abs((grid.evaluate('el=>el.scrollTop')+169)/h-(before+169)/112)<.03
            assert not page.locator('.task-drawer,.schedule-drag-ghost').count()
            options()
            page.get_by_text('紧凑',exact=True).click()
            page.get_by_text('关闭面板',exact=True).click()
            verify(64)
            options()
            page.get_by_text('宽松',exact=True).click()
            page.get_by_text('关闭面板',exact=True).click()
            page.wait_for_timeout(160)
        else:
            page.get_by_label('缩小时间轴').click()
            verify(64)
            page.get_by_label('放大时间轴').click()
            page.get_by_label('放大时间轴').click()
        verify(160)
        page.reload()
        blocks.nth(5).wait_for()
        verify(160)
        blocks.nth(4).click()
        assert page.locator('.modal input[type=number]').input_value()=='5'
        page.locator('.modal').get_by_text('取消',exact=True).click()
        if width<768:
            options()
        page.get_by_text('时段清单',exact=False).click()
        assert page.locator('.schedule-agenda-row').count()==6
        if width<768:
            page.keyboard.press('Escape')
            page.set_viewport_size({'width':1366,'height':820})
            page.locator('.schedule-heading').wait_for()
            assert page.locator('.unscheduled-panel').is_visible()
            assert page.locator('.schedule-tools').is_visible()
            assert page.locator('.schedule-hour').first.bounding_box()['height']==112
            assert not page.locator('.plan-rail,.phone-plan-bar').count()
        if width==1366:
            page.reload()
            block = blocks.nth(5)
            block.scroll_into_view_if_needed()
            handle = block.locator('.schedule-resize').last.bounding_box()
            x = handle['x']+handle['width']/2
            y = block.bounding_box()['y']+80
            page.mouse.move(x,handle['y']+3)
            page.mouse.down()
            page.mouse.move(x,y,steps=12)
            page.mouse.move(x,y)
            assert block.locator('.slot-duration').inner_text()=='（30分钟）'
            page.mouse.up()
            page.reload()
            assert block.locator('.slot-duration').inner_text()=='（30分钟）'
            block.locator('.schedule-block-add').click()
            page.locator('.modal input[type=number]').fill('45')
            page.get_by_text('保存安排',exact=True).click()
            page.reload()
            blocks.nth(6).wait_for()
            assert page.locator('.slot-duration').all_text_contents()[-2:]==['（30分钟）','（45分钟）']
            assert page.evaluate("JSON.parse(localStorage['planflow-v1-projects']).find(p=>p.id==='p').stages[0].tasks[5].estimatedHours")==24
            block.locator('.schedule-block-edit').click()
            page.locator('.modal input[type=number]').fill('90')
            assert page.locator('.modal .conflict-warning').is_visible()
        page.close()
        print('PASS', width)
    browser.close()
    server.shutdown()
