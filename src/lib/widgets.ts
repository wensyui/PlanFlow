import type { PlanMeta, Project } from '../types'
import { todayWidgetSnapshot, taskSlots } from './plan'
import { getPlanMeta } from './meta'
import { inboxId } from './inbox'
import { isCheckinActive } from './checkin'
import { addTombstones } from './tombstones'
import { timing, rank } from './importantDays'
import { shiftDay } from './reminders'

export interface Stamp {
  id:string; habit:string; date:string; checkedAt:string; offset:number
  multiple:boolean; cancel?:string
}

export function applyStamps(meta:PlanMeta, operations:Stamp[]) {
  let result=meta
  for(const op of operations){
    const habit=result.checkinTasks.find(t=>t.id===op.habit)
    if(!habit || !!habit.allowMultiplePerDay!==op.multiple || !isCheckinActive(habit,op.date))continue
    const records=result.checkinRecords
    if(op.cancel){
      if(op.multiple || !records.some(r=>r.id===op.cancel && r.taskId===op.habit && r.date===op.date))continue
      result=addTombstones({...result,checkinRecords:records.filter(r=>r.id!==op.cancel)},[{id:op.cancel,kind:'checkinRecord'}])
    }else{
      if(result.tombstones?.some(t=>t.kind==='checkinRecord' && t.id===op.id) ||
        records.some(r=>r.id===op.id || (!op.multiple && r.taskId===op.habit && r.date===op.date)))continue
      result={...result,checkinRecords:[{id:op.id,taskId:op.habit,date:op.date,checkedAt:op.checkedAt,timezoneOffsetMinutes:op.offset},...records]}
    }
  }
  return result
}

export function widgetData(projects:Project[],day:string) {
  const meta=getPlanMeta(projects)
  const dates=Array.from({length:7},(_,i)=>shiftDay(day,i))
  const days=(meta.importantDays??[]).filter(d=>!d.archived).sort((a,b)=>a.sortOrder-b.sortOrder||Number(b.pinned)-Number(a.pinned)||rank(a,day)-rank(b,day))
  const calendar=dates.map(date=>({
    date,
    slots:todayWidgetSnapshot(projects,date,true).slots,
    timeline:projects.flatMap(p=>p.isTemplate || p.status==='archived' || (p.isSystem && p.id!==inboxId)?[]:
      p.stages.flatMap(s=>s.tasks.flatMap(t=>taskSlots(t).filter(v=>v.start<date+'T24:00' && v.end>date+'T00:00' && v.end>v.start).map(v=>({
        ...v,title:t.title.slice(0,100),task:t.id,done:t.status==='done',
        minutes:Math.round((Date.parse(v.end)-Date.parse(v.start))/60000)
      }))))).sort((a,b)=>a.start.localeCompare(b.start)),
    days:days.map(d=>{
      const value=timing(d,date)
      return {id:d.id,title:d.title.slice(0,80),date:value.date,label:value.label,home:d.showOnHome}
    }),
    habits:meta.checkinTasks.filter(t=>isCheckinActive(t,date)).map(t=>({
      id:t.id,title:t.title.slice(0,80),multiple:!!t.allowMultiplePerDay,
      records:meta.checkinRecords.filter(r=>r.date===date && r.taskId===t.id)
        .sort((a,b)=>b.checkedAt.localeCompare(a.checkedAt)).map(r=>r.id)
    })),
  }))
  return {...calendar[0],day,calendar,focusMinutes:meta.pomodoroSettings?.focusMinutes ?? 25}
}
