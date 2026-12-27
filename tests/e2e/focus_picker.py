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
    for width in (1440,390,320):
        page=browser.new_page(viewport={'width':width,'height':850},has_touch=width<768,service_workers='block')
        page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
        page.set_default_timeout(5000)
        page.clock.set_fixed_time('2026-12-22T09:40:00')
        page.add_init_script("""(()=>{
          const data=['课程','实验'].map((title,i)=>({
            id:'p'+i,title,status:'active',color:'#5566aa',priority:'medium',category:'学习',description:'',startDate:'',endDate:'',
            stages:[{id:'s'+i,title:'阶段'+i,description:'',startDate:'',endDate:'',
              tasks:Array.from({length:16},(_,j)=>({id:'t'+i+'-'+j,title:'任务 '+j,status:j===15?'done':j===3?'doing':'todo',
              priority:'medium',startDate:'',dueDate:'',description:'',estimatedHours:1,steps:[],cautions:[],subtasks:[],notes:[],resources:[],
              ...(i===0&&j===2?{plannedStart:'2026-12-22T09:30',plannedEnd:'2026-12-22T10:00'}:{})}))}]
          }))
          const timeEntries=[1,1,2,3,4].map((j,i)=>({id:'e'+i,projectId:'p1',stageId:'s1',taskId:'t1-'+j,seconds:60,
            startedAt:'2026-12-21T09:0'+i+':00',endedAt:'2026-12-21T09:0'+(i+1)+':00'}))
          data.push({...data[0],id:'__planflow_meta__',isSystem:true,stages:[],planflowMeta:{schemaVersion:1,timeEntries}})
          localStorage.setItem('planflow-v1-projects',JSON.stringify(data))
        })()""")
        page.goto(origin)
        page.get_by_label('打开计时与专注').click()
        trigger=page.locator('.focus-choice')
        trigger.click()
        panel=page.locator('.focus-options')
        assert panel.get_by_text('当前计划',exact=True).is_visible()
        assert panel.locator('section',has_text='最近使用').locator('button').count()==3
        assert panel.locator('.focus-project[aria-expanded=true]').inner_text().startswith('实验')
        assert panel.locator('section>div button').first.inner_text().startswith('任务 3')
        assert panel.evaluate("e=>e.scrollWidth<=e.clientWidth && e.getBoundingClientRect().bottom<=innerHeight+1")
        search=panel.get_by_role('searchbox')
        for term,count in [('阶段0',15),('实验',15),('任务 15',0),('任务 13',2)]:
            search.fill(term)
            assert panel.locator('button[aria-pressed]').count()==count
        search.press('Enter')
        assert trigger.get_attribute('data-task-id')=='t0-13'
        assert not panel.count()
        page.locator('.focus-tabs').get_by_text('番茄钟',exact=True).click()
        trigger.click()
        panel.get_by_text('不关联任务',exact=True).click()
        assert trigger.get_attribute('data-task-id')==''
        trigger.click()
        page.keyboard.press('Escape')
        assert trigger.is_visible() and not panel.count()
        page.locator('.focus-tabs').get_by_text('任务计时').click()
        trigger.click()
        panel.locator('section',has_text='当前计划').locator('button').click()
        page.locator('.focus-start').get_by_role('button',name='开始计时').click()
        page.locator('.active-timer-card').wait_for()
        print('PASS',width)
        page.close()
    browser.close()
    server.shutdown()
