"""Local-only Android bridge tests. No Android OS or cloud access."""
from playwright.sync_api import sync_playwright
from phase1_fixes import free_port, start_vite, stop_process, wait_app
from phase39_p1_4_2_fixes import schedule_fixture

BRIDGE = """
window.androidBridge={}
const callbacks={}
window.sent=[]
window.pendingQueries=0
window.fire=(name,event)=>Object.values(callbacks).forEach(c=>{if(c.name===name)c.cb(event)})
window.Capacitor={
 PluginHeaders:['LocalNotifications','FocusClock','PlanAlarms','WidgetBridge'].map(name=>({name,methods:[
  {name:'addListener',rtype:'callback'},...['pending','configure','publish','inspect','pin','removeListener','sync','getDeliveredNotifications','getPending','schedule','checkPermissions','registerActionTypes','checkExactNotificationSetting'].map(name=>({name,rtype:'promise'}))
 ]})),
 nativeCallback(p,m,o,cb){const id=crypto.randomUUID();callbacks[id]={name:o.eventName,cb};return id},
 async nativePromise(p,m,o){
  if(m==='removeListener')delete callbacks[o.callbackId]
  if(m==='pending')return {ops:window.queue||[]}
  if(m==='publish') {
    window.widgetData=JSON.parse(o.snapshot||'null')
    window.queue=(window.queue||[]).filter(op=>!o.ack.includes(op.id))
  }
  if(m==='configure')window.config=o.config
  if(m==='inspect')return {registered:true,supported:false,count:1,instances:[{id:9,kind:o.kind,config:{theme:"auto",size:15,pin:"",radius:18,opacity:100,private:false,art:true,single:false}}]}
  if(m==='pin'){window.pinRequested=true;return {requested:true}}
  if(m==='getPending')window.pendingQueries++
  if(m==='sync'&&p==='FocusClock')window.clock=o
  if(m==='sync'&&p==='PlanAlarms'){window.sent=o.rows;window.owner=o.token;return {count:o.rows.length,exact:true}}
  if(m==='schedule')sent.push(...o.notifications)
  return {display:'granted',exact_alarm:'granted',notifications:[]}
 }
}
window.doc=()=>JSON.parse(localStorage.getItem('planflow-v1-projects'))
window.meta=()=>doc().find(p=>p.isSystem).planflowMeta
"""


def run(browser, url):
    page=browser.new_page(timezone_id="Asia/Shanghai")
    page.set_default_timeout(8000)
    page.clock.install(time="2026-12-30T04:00:00Z")
    page.add_init_script(BRIDGE)
    page.goto(url)
    wait_app(page)
    page.evaluate("""async data=>{
      const {upsertPlanMeta,defaultPlanMeta}=await import('/src/lib/meta.ts')
      const {localDateString}=await import('/src/date.ts')
      const today=localDateString()
      const t=data[0].stages[0].tasks[0]
      t.dueDate=today;t.status='todo';t.plannedStart=today+'T13:15';t.plannedEnd=today+'T14:45'
      data[0].stages[0].tasks=[t,...['alpha','beta'].map(id=>({...t,id,title:id,dueDate:'2026-12-20',plannedStart:undefined,plannedEnd:undefined,subtasks:[]}))]
      const meta=defaultPlanMeta()
      meta.reminderSettings={dailyPlanEnabled:false,dailyPlanTime:'08:00',taskAdvanceDays:0,taskReminderTime:'00:00',overdueEnabled:true}
      meta.checkinTasks=[{id:'habit',title:'Read',description:'',startDate:today,endDate:'',createdAt:new Date().toISOString(),reminderEnabled:true,reminderTime:'00:01'}]
      meta.activePomodoro={mode:'focus',taskId:t.id,minutes:25,startedAt:new Date(Date.now()-60000).toISOString(),endsAt:new Date(Date.now()+1440000).toISOString(),remainingSeconds:null,sessionId:'abc',deviceId:'test'}
      localStorage.setItem('planflow-v1-projects',JSON.stringify(upsertPlanMeta(data,meta)))
      localStorage.setItem('planflow-android-reminder-owner','local')
    }""",schedule_fixture())
    page.reload()
    wait_app(page)
    page.wait_for_function("window.clock?.end && sent.length")
    page.wait_for_function("window.widgetData?.slots.length===1")
    assert page.evaluate("widgetData.slots[0].range==='13:15–14:45' && widgetData.slots[0].title===doc()[0].stages[0].tasks[0].title")
    assert page.evaluate("clock.label===doc()[0].stages[0].tasks[0].title && clock.detail.includes('25 分钟')")
    assert page.evaluate("sent.some(n=>n.kind==='slot-start' && n.wall==='2026-12-30T13:15' && n.button==='focus' && n.later===10)")
    assert page.evaluate("sent.some(n=>n.body.includes('13:15–14:45 · 1 小时 30 分钟'))")
    page.evaluate("""async ()=>{
      window.action=(kind,action,token=window.owner)=>{
        const {id,signature}=sent.find(n=>n.kind===kind)
        fire('reminder',{id,signature,token,action})
      }
    }""")
    page.evaluate("action('due-today','finish','other');action('due-today','later')")
    assert page.evaluate("doc()[0].stages[0].tasks[0].status")=="todo"
    page.evaluate("action('due-today','finish')")
    page.locator('.task-drawer').wait_for()
    assert page.evaluate("doc()[0].stages[0].tasks[0].status")=="todo"
    page.locator('[aria-label="关闭任务详情"]').first.click()
    page.locator('.task-drawer').wait_for(state='hidden')
    page.evaluate("action('overdue','tap')")
    page.locator('.modal button',has_text="alpha").click()
    page.locator('.task-drawer').wait_for()
    assert page.evaluate("doc()[0].stages[0].tasks.find(t=>t.id==='alpha').status")=="todo"
    page.locator('[aria-label="关闭任务详情"]').first.click()
    page.locator('.modal button',has_text="beta").wait_for()
    page.locator('.modal .icon-btn').first.click()
    page.evaluate("action('checkin','check');action('checkin','check')")
    page.wait_for_function("meta().checkinRecords.length===1")
    page.evaluate("window.old=clock.version;fire('command',{command:'pause',version:old})")
    page.wait_for_function("!clock.end && meta().activePomodoro.remainingSeconds>0")
    page.evaluate("fire('command',{command:'end',version:old});fire('command',{command:'resume',version:clock.version})")
    page.wait_for_function("clock.end && meta().activePomodoro.mode==='focus'")
    page.evaluate("fire('command',{command:'end',version:clock.version})")
    page.wait_for_function("meta().activePomodoro.mode==='short' && meta().focusSessions.length===1")
    page.goto(url+"/#checkin")
    card=page.locator(".checkin-card",has_text="Read")
    record=page.evaluate("meta().checkinRecords[0].id")
    card.get_by_role("button",name="取消打卡").click()
    assert page.evaluate("id=>!meta().checkinRecords.length && meta().tombstones.some(t=>t.id===id && t.kind==='checkinRecord')",record)
    card.get_by_role("button",name="打卡",exact=True).click()
    assert page.evaluate("meta().checkinRecords.length===1")
    card.locator(".checkin-menu-btn").click()
    card.get_by_role("button",name="编辑",exact=True).click()
    page.locator('input[name="allowMultiplePerDay"]').check()
    page.locator('.modal button[type="submit"]').click()
    card.get_by_role("button",name="再打卡").click()
    card.get_by_role("button",name="再打卡").click()
    page.reload()
    page.wait_for_function("meta().checkinRecords.length===3")
    for route,panel in [('settings','.alarm-settings'),('widgets','.widget-settings')]:
        page.goto(url+'/#'+route)
        page.locator(panel).wait_for()
        if route=='settings':
            assert not page.locator('.alarm-settings button',has_text='测试').count()
        else:
            page.get_by_text('快捷添加：不支持',exact=False).wait_for()
        for width in [320,390,768]:
            page.set_viewport_size({"width":width,"height":840})
            page.wait_for_timeout(750)
            assert page.locator(panel).evaluate("e=>e.scrollWidth<=e.clientWidth+1"),(route,width)
    page.set_viewport_size({"width":1280,"height":800})
    page.get_by_role('button',name='添加到桌面',exact=True).click()
    page.wait_for_function('window.pinRequested')
    page.locator('.widget-tabs button').nth(3).click()
    page.locator('.widget-controls select').first.select_option('ink')
    page.get_by_role('button',name='保存到桌面').click()
    page.wait_for_function("window.config?.theme==='ink'")
    page.evaluate('''()=>{
      const op={habit:'habit',multiple:true,date:widgetData.day,checkedAt:new Date().toISOString(),offset:480}
      window.queue=[{...op,id:'first'},{...op,id:'first'},{...op,id:'second'}]
      window.dispatchEvent(new Event('focus'))
    }''')
    page.wait_for_function('meta().checkinRecords.length===5 && queue.length===0')
    assert page.evaluate('widgetData.calendar[0].habits[0].records.length')==5
    print("PASS widget snapshot, launcher request, instance config and deduplicated offline queue")
    print("PASS single cancel, deletion marker, repeat stamps and reload")
    print("PASS Android actions, snooze event, stale protection, timer controls and single credit")


if __name__=='__main__':
    port=free_port()
    server=start_vite(port)
    try:
        with sync_playwright() as pw:
            run(pw.chromium.launch(channel='chrome'),f'http://localhost:{port}')
    finally:
        stop_process(server)
