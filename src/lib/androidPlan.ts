import type { Project } from '../types'
import { localDateTimeString } from '../date'
import { getPlanMeta } from './meta'
import { shiftDay } from './reminders'
import { inboxId } from './inbox'
import { taskSlots } from './plan'
import { buildPushMessage, collectPushReminders, type PushReminder, type PushTaskTarget } from './webPush'

type StartReminder = PushTaskTarget & {
  kind:'slot-start'; target:PushTaskTarget; dedupeKey:string; title:string; body:string
}
export type AndroidReminder = PushReminder | StartReminder

export function androidMessage(item: AndroidReminder) {
  if (item.kind !== 'slot-start') return buildPushMessage(item)
  return {title:item.title, body:item.body, reminderKey:item.dedupeKey, data:item.target}
}

const kinds = ['daily-plan','slot-start','overdue','due-today','due-soon','important','important-day','checkin']
export const labels:Record<string,string>={'daily-plan':'每日计划','slot-start':'计划开始',overdue:'逾期任务','due-today':'今日到期','due-soon':'即将到期',important:'高优先级任务','important-day':'重要日',checkin:'打卡'}
export const defaults={lead:0,quiet:false,from:'23:00',to:'07:00',later:10,private:false,empty:false,due:true,important:true}
export function preferences(){
  try{return {...defaults,...JSON.parse(localStorage.getItem('planflow-alarm-options')||'{}')} as typeof defaults}
  catch{return defaults}
}
export function quietAt(at:number,options:typeof defaults){
  const time=localDateTimeString(new Date(at)).slice(11,16)
  return options.quiet && (options.from>options.to ? time>=options.from||time<options.to : time>=options.from&&time<options.to)
}
function short(text:string){return Array.from(text).length>12?Array.from(text).slice(0,12).join('')+'…':text}
function describe(list:AndroidReminder[],day:string){
  const first=list[0], n=list.length
  const kind=first.kind
  if(kind==='daily-plan')return {title:'该看看今天的计划了',body:first.body}
  if('taskTitle' in first){
    const tasks=list.filter(t=>'taskTitle' in t)
    const high=tasks.filter(t=>t.priority==='high').length
    const names=tasks.slice(0,2).map(t=>short(t.taskTitle)).join('、')
    const title=kind==='overdue'?(n===1?'任务已逾期 '+Math.round((Date.parse(day)-Date.parse(first.dueDate))/86400000)+' 天':
      '你有 '+n+' 项任务已逾期'+(high?'，其中 '+high+' 项为高优先级':'')):labels[kind]+' · '+n+' 项'
    return {title,body:n===1?first.taskTitle+' · '+first.projectTitle:names+(n>2?'等任务':'')+(kind==='overdue'?'已逾期，请及时处理':'，请及时查看')}
  }
  if(n===1)return androidMessage(first)
  return {title:labels[kind]+' · '+n+' 项',body:kind==='slot-start'?'多个计划同时开始，请查看今日安排':kind==='checkin'?'还有 '+n+' 项打卡待完成':'点击查看重要日'}
}

export function androidPlan(projects: Project[], now = new Date(), days = 14, options=preferences()) {
  const today = localDateTimeString(now).slice(0,10)
  // The schedule includes inbox tasks, unlike system metadata and templates.
  const sources=projects.map(p=>p.id===inboxId?{...p,isSystem:false}:p)
  const { reminderSettings: settings, checkinTasks } = getPlanMeta(projects)
  const totals=new Map<string,Map<string,number>>()
  let pending=0
  const groups = new Map<number, AndroidReminder[]>()
  const until = Date.parse(shiftDay(today,days)+'T00:00')
  function add(at:number,item:AndroidReminder) {
    if (!(at > now.getTime() && at < until)) return
    if(item.kind==='important'&&!options.important || item.kind==='due-today'&&!options.due)return
    if(quietAt(at,options))return
    const wall=Date.parse(localDateTimeString(new Date(at)).slice(0,16)+'Z')
    const id=Math.floor(wall/60000)*10+kinds.indexOf(item.kind)
    const items = groups.get(id) ?? []
    if (!items.some(existing=>existing.dedupeKey===item.dedupeKey)) items.push(item)
    groups.set(id,items)
  }
  // Start alerts are independent of the daily digest. Overnight slots fire only on their start day.
  for (const project of sources) {
    if (project.isSystem || project.isTemplate || project.status==='archived') continue
    for (const stage of project.stages) for (const task of stage.tasks) {
      if (task.status==='done' || task.reminderEnabled===false) continue
      pending++
      const target={projectId:project.id,stageId:stage.id,taskId:task.id}
      for (const {start,end} of taskSlots(task)) {
        const at=Date.parse(start)
        const minutes=Math.round((Date.parse(end)-at)/60000)
        if (!(minutes>0)) continue
        const date=start.slice(0,10)
        const tasks=totals.get(date)??new Map<string,number>()
        tasks.set(task.id,(tasks.get(task.id)??0)+minutes)
        totals.set(date,tasks)
        if(options.lead<0)continue
        const duration=(minutes>=60?Math.floor(minutes/60)+' 小时':'')+(minutes%60?' '+minutes%60+' 分钟':'')
        const finish=(start.slice(0,10)===end.slice(0,10)?'':end.slice(5,10)+' ')+end.slice(11,16)
        add(at-options.lead*60000,{...target,target,kind:'slot-start',dedupeKey:JSON.stringify([task.id,start,end]),
          title:(options.lead?'即将开始 · ':'该开始了 · ')+task.title,
          body:`${start.slice(11,16)}–${finish} · ${duration.trim()} · ${project.title}`})
      }
    }
  }
  for (let i = 0; i < days; i++) {
    const day = shiftDay(today, i)
    const reminders=collectPushReminders(sources, day)
    if(options.empty && pending && settings?.dailyPlanEnabled && !reminders.some(r=>r.kind==='daily-plan')){
      reminders.push({kind:'daily-plan',taskId:'daily-plan',target:{page:'schedule'},dedupeKey:'empty:'+day,body:''})
    }
    for (const item of reminders) {
      if(item.kind==='daily-plan'){
        const tasks=totals.get(day)
        const minutes=Array.from(tasks?.values()??[]).reduce((a,b)=>a+b,0)
        item.body=tasks?'今天安排了 '+tasks.size+' 项任务，共 '+minutes+' 分钟。点击查看计划。':item.body?'点击查看今天的时间安排。':'今天还没有安排，点击制定计划。'
      }
      const time = item.kind === 'checkin' ? checkinTasks.find(t => t.id === item.taskId)?.reminderTime
        : item.kind === 'daily-plan' ? settings?.dailyPlanTime : settings?.taskReminderTime
      const at = Date.parse(day + 'T' + (time ?? '09:00'))
      add(at,item)
    }
  }
  return [...groups].sort(([a],[b]) => a-b).map(([id, reminders]) => {
    const wall=new Date(Math.floor(id/10)*60000).toISOString().slice(0,16)
    const at=Date.parse(wall)
    reminders.sort((a,b)=>'priority' in a && 'priority' in b ? Number(b.priority==='high')-Number(a.priority==='high')||a.dueDate.localeCompare(b.dueDate):0)
    const actionTypeId = reminders.length > 1 ? 'group' : reminders[0].kind === 'checkin' ? 'habit'
      : 'projectId' in reminders[0] ? 'task' : 'info'
    return {
      id, wall, actionTypeId, reminders,
      ...describe(reminders,wall.slice(0,10)),
      signature: JSON.stringify(reminders.map(r=>[r.dedupeKey,'taskTitle' in r?r.dueDate:''])),
      schedule: { at: new Date(at), allowWhileIdle: true },
    }
  })
}

export type AndroidSlot = ReturnType<typeof androidPlan>[number]

export function currentSlot(projects: Project[], id: number, signature: string, now = new Date()) {
  const midnight = new Date(now)
  midnight.setHours(0,0,0,0)
  if (!Number.isInteger(id) || id<=1 || id>2147483647) return
  return androidPlan(projects, new Date(midnight.getTime()-1), 2)
    .find(slot => slot.id === id && slot.schedule.at>=midnight && slot.schedule.at<=now && slot.signature === signature)
}

export function alarmPayload(slot:AndroidSlot,options:ReturnType<typeof preferences>){
  const {id,title,body,wall,signature,reminders}=slot
  const kind=reminders[0].kind
  const button=reminders.length===1&&kind==='checkin'?'check':reminders.length===1&&kind==='slot-start'?'focus':'tap'
  const view=kind==='daily-plan'||kind==='slot-start'?'查看计划':kind==='checkin'?'查看打卡':'查看详情'
  return {id,title,body,wall,signature,kind,label:labels[kind],button,view,later:options.later,private:options.private}
}

