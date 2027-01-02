import { BellRing, Cloud, SlidersHorizontal, Settings2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { LocalNotifications as alarms } from '@capacitor/local-notifications'
import { taskSlots } from '../lib/plan'
import { inboxId } from '../lib/inbox'
import type { Project } from '../types'
import { androidPlan, alarmPayload, preferences, quietAt, type AndroidSlot } from '../lib/androidPlan'

export const isAndroidApp = Capacitor.getPlatform() === 'android'
export const key = 'planflow-android-reminder-owner'
export const tokenKey = key + '-token'
type Diagnostics={widgets:boolean;remoteVersion:number;updated:number;scheduled:boolean;remote:boolean;remoteStatus:string;last:number;expires:number;starts:number;nextStart:number;armed:number;count:number;next:number;log:string;exact:boolean;battery:boolean;restricted:boolean;backup:boolean;blocked:string}
export type AlarmEvent={id:number;action:string;token:string;signature:string}
export const nativeAlarms=registerPlugin<{
  pauseRemote(data:{token:string}):Promise<void>
  remote(data:{widgets:boolean;action:string;user:string;token:string;access?:string}):Promise<Diagnostics>
  sync(data:{token:string;rows:object[];user:string;version:number;safe:boolean;options:string}):Promise<Diagnostics>
  diagnose():Promise<Diagnostics>
  settings():Promise<void>
  addListener(name:'reminder',fn:(e:AlarmEvent)=>void):Promise<PluginListenerHandle>
}>('PlanAlarms')

function skippedStarts(projects:Project[],options:ReturnType<typeof preferences>,now:number){
  const notes:string[]=[]
  for(const p of projects){
    if(p.status==='archived'||p.isTemplate||(p.isSystem&&p.id!==inboxId))continue
    for(const stage of p.stages)for(const t of stage.tasks){
      if(t.status==='done')continue
      for(const slot of taskSlots(t)){
        const at=Date.parse(slot.start)
        if(!(at>now&&at<now+86400000))continue
        const reason=t.reminderEnabled===false?'任务提醒已关闭':options.lead<0?'计划开始提醒已关闭':
          at-options.lead*60000<=now?'提前提醒时间已过':quietAt(at-options.lead*60000,options)?'处于免打扰时段':null
        if(reason)notes.push(slot.start.slice(11,16)+' '+t.title+' · '+reason)
      }
    }
  }
  return notes
}

let queue = Promise.resolve()

export function useAndroidNotifications(projects: Project[], owner: string | null, ready: boolean, version:number, safe:boolean, getAccess:()=>Promise<string|null>) {
  const [enabled, setEnabled] = useState(() => isAndroidApp ? localStorage.getItem(key) : null)
  const [preview,setPreview]=useState<AndroidSlot[]>([])
  const [skips,setSkips]=useState<string[]>([])
  const [busy,setBusy]=useState(false)
  const [repair,setRepair]=useState(0)
  const [status, setStatus] = useState('')
  const [revision, refresh] = useState(0)
  const [diagnostics,diagnose]=useState<Diagnostics>()
  const [options,configure]=useState(preferences)
  function change(patch:Partial<typeof options>){
    const updated={...options,...patch}
    localStorage.setItem('planflow-alarm-options',JSON.stringify(updated))
    configure(updated)
  }
  const active = !!owner && enabled === owner
  useEffect(() => {
    if (!isAndroidApp) return
    const resume = () => { if (!document.hidden) refresh(n => n+1) }
    document.addEventListener('visibilitychange', resume)
    const timer = setInterval(resume, 3600000)
    return () => { document.removeEventListener('visibilitychange', resume); clearInterval(timer) }
  }, [])

  useEffect(() => {
    if (!isAndroidApp || !owner) return
    let stale = false
    queue = queue.then(async () => {
      if (stale) return
      const switched = !!enabled && !active
      if (active && !ready) {
        await nativeAlarms.pauseRemote({token:localStorage.getItem(tokenKey)??''})
        return
      }
      let token = localStorage.getItem(tokenKey)
      if (active && !token) {
        token = crypto.randomUUID()
        localStorage.setItem(tokenKey,token)
      }
      const start=new Date()
      start.setHours(0,0,0,-1)
      const plan=active?androidPlan(projects,start,91,options):[]
      const result=await nativeAlarms.sync({user:owner==='local'?'':owner,version,safe,options:JSON.stringify(options),token:active?token!:'',rows:plan.map(slot=>alarmPayload(slot,options))})
      // Remove schedules from the previous Capacitor implementation only after migration.
      if(!localStorage.getItem('planflow-native-migrated')){
        const {notifications}=await alarms.getPending()
        if(notifications.length)await alarms.cancel({notifications})
        const delivered=(await alarms.getDeliveredNotifications()).notifications.filter(n=>Math.abs(n.id)>1000000&&Math.abs(n.id)<100000000)
        if(delivered.length)await alarms.removeDeliveredNotifications({notifications:delivered})
        localStorage.setItem('planflow-native-migrated','1')
      }
      if(stale)return
      diagnose(result)
      if(active && (await alarms.checkPermissions()).display!=='granted'){setStatus('系统通知权限已关闭，已保留本机排程。');return}
      if (switched && !stale) {
        setSkips([])
        localStorage.removeItem(tokenKey)
        localStorage.removeItem(key)
        setEnabled(null)
      }
      if (!active) {
        setPreview([])
        setStatus('本机提醒已关闭')
        return
      }
      setSkips(skippedStarts(projects,options,Date.now()))
      setPreview(plan.filter(s=>s.schedule.at.getTime()>Date.now() && s.reminders[0].kind!=='checkin').slice(0,3))
      setStatus('已安排 '+result.count+' 条提醒。精确闹钟'+(result.exact?'已允许':'未允许，可能延迟'))
    }).catch(() => {setPreview([]);setStatus('系统提醒更新失败，旧提醒可能仍有效，请重试。')})
    return () => { stale = true }
  }, [projects, owner, ready, active, enabled, revision, repair, options, version, safe])

  async function remote(action:'enable'|'off'|'check',widgets=!!diagnostics?.widgets){
    const token=localStorage.getItem(tokenKey)
    if(!owner||!active||!token||busy)return
    setBusy(true)
    try{
      const access=action==='enable'?await getAccess():undefined
      if(action==='enable'&&!access)throw Error()
      if(localStorage.getItem(tokenKey)!==token)return
      const info=await nativeAlarms.remote({widgets,action,user:owner,token,access:access??undefined})
      if(localStorage.getItem(tokenKey)===token){
        diagnose(info)
        setStatus(action==='off'?'已关闭跨设备提醒':info.remoteStatus)
        if(action==='off')refresh(n=>n+1)
      }
    }catch{setStatus('跨设备提醒服务暂不可用，请检查登录状态和服务端配置。本机提醒保留。')}
    finally{setBusy(false)}
  }

  async function toggle() {
    if (!owner || !ready) return
    try {
      if (!active && (await alarms.requestPermissions()).display !== 'granted') {
        setStatus('请在系统设置中允许 PlanFlow 发送通知。')
        return
      }
      localStorage.removeItem(tokenKey)
      if (active) localStorage.removeItem(key)
      else localStorage.setItem(key, owner)
      setEnabled(active ? null : owner)
      refresh(n=>n+1)
    } catch { setStatus('无法更改通知设置') }
  }
  return <section className="panel device-panel alarm-settings">
    <div className="device-heading"><h3><BellRing size={19}/>本机提醒</h3>
      <button className={active?'secondary-btn small':'primary-btn small'} disabled={!ready||!owner} onClick={toggle}>{active?'关闭':'开启'}本机提醒</button>
    </div>
    <small>按手机时间预排 90 天，离线也能提醒。免打扰时段内跳过提醒。</small>
    <p role="status">{!ready?'正在确认账号或加载数据，已排的本机提醒会保留。':status}</p>
    {active && ready && diagnostics && <p className="next-alarm">下次开工提醒<strong>{diagnostics.nextStart?new Date(diagnostics.nextStart).toLocaleString('zh-CN'):'暂无'}</strong><small>本机待发 {diagnostics.starts??0} 个开工时段，已向系统单独登记 {diagnostics.armed??0} 个。</small></p>}
    {active && ready && skips.length>0 && <details><summary>24 小时内未排程的原因</summary>{skips.map((line,i)=><p key={i}>{line}</p>)}</details>}
    {active && ready && preview.length>0 && <details className="alarm-list" open>
      <summary>近期提醒</summary>
      {preview.map(n=><p key={n.id}><b>{n.schedule.at.toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false})} · {n.title}</b><br/>{n.body}</p>)}
    </details>}
    {active && <>
      {owner!=='local'&&ready&&<div className="form-stack">
        <h4><Cloud size={17}/>跨设备提醒</h4>
        <small>约每 15 分钟检查一次，系统可能延迟。只读授权有效期 7 天。开启组件更新后还会获取七天的任务、重要日和打卡展示数据。</small>
        {!safe&&<small>等待本机数据同步完成</small>}
        {diagnostics?.remoteStatus&&<small>{diagnostics.remoteStatus}</small>}
        {diagnostics?.remote&&<small>上次检查 {diagnostics.last?new Date(diagnostics.last).toLocaleString():'暂无'} · 授权至 {new Date(diagnostics.expires).toLocaleDateString()}</small>}
        {diagnostics?.remote&&<small>后台任务{diagnostics.scheduled?'已登记':'未登记'} · 提醒版本 {diagnostics.remoteVersion} · 组件更新{diagnostics.widgets?'已开启':'已关闭'}<br/>上次应用云端排程 {diagnostics.updated?new Date(diagnostics.updated).toLocaleString():'暂无'}
          {diagnostics.expires<Date.now()?' · 授权已过期':diagnostics.expires-Date.now()<86400000?' · 授权不足一天，请续期':''}
          {Date.now()-(diagnostics.last||diagnostics.expires-7*86400000)>3600000?' · 检查延迟，请查看后台权限':''}</small>}
        <button className="secondary-btn small" disabled={busy||!safe} onClick={()=>remote('enable',!diagnostics?.widgets)}>{diagnostics?.widgets?'改为仅更新提醒':'授权更新提醒和桌面组件'}</button>
        <button className="secondary-btn small" disabled={busy||!safe} onClick={()=>remote('enable')}>{diagnostics?.remote?'续期 7 天':'开启跨设备提醒'}</button>
        {diagnostics?.remote&&<><button className="secondary-btn small" disabled={busy||!safe} onClick={()=>remote('check')}>立即检查提醒</button>
        <button className="secondary-btn small" disabled={busy} onClick={()=>remote('off')}>关闭跨设备提醒</button></>}
      </div>}
      <div className="form-stack alarm-options">
        <h4><SlidersHorizontal size={17}/>提醒偏好</h4>
        <label>计划开始提醒<select value={options.lead} onChange={e=>change({lead:Number(e.target.value)})}>{[-1,0,5,10,15,30].map(n=><option key={n} value={n}>{n<0?'关闭':n===0?'准时':'提前 '+n+' 分钟'}</option>)}</select></label>
        <label>稍后提醒<select value={options.later} onChange={e=>change({later:Number(e.target.value)})}>{[5,10,15,30].map(n=><option key={n} value={n}>{n} 分钟</option>)}</select></label>
        {([['empty','有待办但未排计划时提醒'],['due','今日到期提醒'],['important','无截止日期的高优先级提醒'],['private','锁屏隐藏提醒'],['quiet','免打扰时段']] as const).map(([field,label])=><label key={field} className="reminder-check"><input type="checkbox" checked={options[field]} onChange={e=>change({[field]:e.target.checked})}/>{label}</label>)}
        {options.quiet&&(['from','to'] as const).map(field=><label key={field}>{field==='from'?'开始':'结束'}<input type="time" required value={options[field]} onChange={e=>e.target.value&&change({[field]:e.target.value})}/></label>)}
      </div>
      <details><summary>系统权限与诊断</summary>
      <button className="secondary-btn small" onClick={() => alarms.changeExactNotificationSetting().catch(() => setStatus('请在系统设置中检查闹钟权限'))}>精确闹钟权限</button>
      {diagnostics?.restricted&&<p role="alert">系统已限制后台运行，请在应用信息中检查电池和后台活动权限。</p>}
      <button className="secondary-btn small" onClick={()=>nativeAlarms.settings().catch(()=>setStatus('请从系统设置打开 PlanFlow 应用信息'))}>查看系统后台与电池设置</button>
      <h4><Settings2 size={17}/>通知诊断</h4>
        {diagnostics&&<><p>电池优化{diagnostics.battery?'已豁免':'未豁免'} · 已关闭渠道 {diagnostics.blocked||'无'}</p>
        <p>系统后台限制 {diagnostics.restricted?'已开启':'未检测到'} · 备用任务 {diagnostics.backup?'已登记':'未登记'}</p>
        <p>下次系统闹钟 {diagnostics.next?new Date(diagnostics.next).toLocaleString():'暂无'}</p>
        <pre style={{whiteSpace:'pre-wrap'}}>{diagnostics.log||'暂无触发记录'}</pre></>}
        <button className="secondary-btn small" onClick={()=>nativeAlarms.diagnose().then(diagnose).catch(()=>setStatus('读取诊断失败'))}>刷新记录</button>
      </details>
    </>}
    <button className="text-btn" disabled={!ready} onClick={() => active ? setRepair(n=>n+1) : refresh(n=>n+1)}>{active ? '重新排程' : '重新检查'}</button>
  </section>
}
