import { registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { LocalNotifications } from '@capacitor/local-notifications'
import { useEffect, useState } from 'react'
import type { ActivePomodoro, Project } from '../types'
import { androidMessage, labels, currentSlot, type AndroidReminder, type AndroidSlot } from '../lib/androidPlan'
import { phaseLabel } from '../lib/pomodoro'
import { findTaskRef } from '../lib/meta'
import { Modal } from './common'
import { key, nativeAlarms, type AlarmEvent, tokenKey } from './androidNotifications'

type Command = { version:string; command:string }
const clock = registerPlugin<{
  sync(options:{version:string; end:number; label:string; detail:string; background:boolean}):Promise<void>
  addListener(name:'command', fn:(command:Command)=>void):Promise<PluginListenerHandle>
}>('FocusClock')

type Props = {
  owner:string|null; drawer:boolean; ready:boolean; blocked:boolean; projects:Project[]
  timer:ActivePomodoro|null|undefined
  permission:(p:NotificationPermission)=>void
  notify:(msg:string)=>void
  act:(reminder:AndroidReminder,action:'open'|'check'|'focus')=>void
  control:(command:string)=>void
}

export async function requestClockPermission() {
  return (await LocalNotifications.requestPermissions()).display === 'granted' ? 'granted' : 'denied'
}

export function AndroidActions({owner,drawer,ready,blocked,projects,timer,permission,notify,act,control}:Props) {
  const [events,setEvents]=useState<(Command|AlarmEvent)[]>([])
  const [choice,setChoice]=useState<{slot:AndroidSlot;token:string}|null>(null)
  const [revision,refresh]=useState(0)
  const version=timer && owner ? JSON.stringify([owner,timer.sessionId,timer.startedAt,timer.endsAt,timer.remainingSeconds]) : ''
  const end=timer?.endsAt ? Date.parse(timer.endsAt) : 0
  const remaining=timer?.remainingSeconds ?? 0
  const ref=timer?.taskId ? findTaskRef(projects,timer.taskId) : null
  const minutes=timer?.minutes ?? 0
  const finish=end ? new Date(end).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false}) : ''
  const phase=timer ? phaseLabel(timer.mode)+(end?'中':`已暂停 · ${Math.floor(remaining/60)}:${String(remaining%60).padStart(2,'0')}`) : ''

  const label=ref?.task.title || (timer ? '自由'+phaseLabel(timer.mode) : '')
  const detail=[phase,minutes ? minutes+' 分钟' : '',finish ? finish+' 结束' : '',ref?.project.title].filter(Boolean).join(' · ')

  useEffect(()=>{
    const receive=(event:Command|AlarmEvent)=>setEvents(list=>[...list,event])
    const handles=[clock.addListener('command',receive),nativeAlarms.addListener('reminder',receive)]
    const resume=()=>{if(!document.hidden) refresh(n=>n+1)}
    document.addEventListener('visibilitychange',resume)
    return ()=>{
      document.removeEventListener('visibilitychange',resume)
      handles.forEach(handle=>void handle.then(h=>h.remove()))
    }
  },[])

  useEffect(()=>{
    if(!ready || !owner)return
    let stale=false
    void LocalNotifications.checkPermissions().then(result=>{
      if(stale)return
      permission(result.display==='granted'?'granted':result.display==='denied'?'denied':'default')
      return clock.sync({version,end,label,detail,background:document.hidden})
    }).catch(()=>notify('无法更新番茄钟通知，请检查系统权限'))
    return ()=>{stale=true}
  },[owner,ready,version,end,label,detail,revision])

  function valid(id:number,token:string,signature:string) {
    if(!token || owner!==localStorage.getItem(key) || token!==localStorage.getItem(tokenKey))return
    return currentSlot(projects,id,signature)
  }

  useEffect(()=>{setChoice(null)},[owner])
  useEffect(()=>{
    if(!events.length || !ready || !owner)return
    const event=events[0]
    setEvents(list=>list.slice(1))
    if(blocked){notify('请先处理数据冲突，再操作提醒');return}
    if('command' in event){
      if(event.command==='start' && !timer)control('start')
      else if(event.command==='open')control('open')
      else if(version && event.version===version && (!end || end>Date.now()))control(event.command)
      else notify('番茄钟阶段已变化')
      return
    }
    const {id,token,signature,action}=event
    if(id===1)return
    if(action==='expired'){notify('今天的提醒无法延后到明天');return}
    const slot=valid(id,token,signature)
    if(!slot){notify('提醒已失效或内容已变化');return}
    setChoice(null)
    const first=slot.reminders[0]
    if(action==='later')notify('已安排稍后提醒')
    else if(slot.reminders.length>1 && 'projectId' in first && first.kind!=='slot-start')setChoice({slot,token})
    else if(slot.reminders.length>1 && first.kind==='slot-start')act({kind:'daily-plan',taskId:'daily-plan',target:{page:'schedule'},body:'',dedupeKey:''},'open')
    else act(first,action==='check'&&slot.actionTypeId==='habit'?'check':action==='focus'&&first.kind==='slot-start'?'focus':'open')
  },[events,owner,ready,blocked,projects,version])

  if(!choice || drawer || !ready || blocked || owner!==localStorage.getItem(key) || choice.token!==localStorage.getItem(tokenKey))return null
  const visible=choice.slot.reminders.filter(item=>{
    const ref=findTaskRef(projects,item.taskId)
    return ref && ref.task.status!=='done' && ref.project.status!=='archived' && ref.task.reminderEnabled!==false &&
      ('taskTitle' in item && item.dueDate===(ref.task.dueDate?.slice(0,10)??''))
  })
  return <Modal title={labels[choice.slot.reminders[0].kind]+' · '+visible.length+' 项'} onClose={()=>setChoice(null)}>
    <div className="form-stack">{!visible.length?<p>这些提醒已处理或已变更。</p>:visible.map(item=>
      <button type="button" className="secondary-btn" key={item.dedupeKey} onClick={()=>{
        act(item,'open')
      }}>{androidMessage(item).body} ›</button>
    )}</div>
  </Modal>
}
