import type { PlannedSlot, Project } from '../../../types'
import { isDateString, localDateTimeString, minutesOfDay } from '../../../date'
import { getPlanMeta } from '../../meta'
import { taskSlots, withTaskSlots } from '../../plan'
import { schedulableProjects } from '../../schedulePlan'
import type { PlanningIntent } from './compoundPlan'
import { matchPlanningItems, type PlanningRef } from './planningMatch'
import { dailyBreaks, type PlanningPreferences } from './preferences'

type TaskRef=Extract<PlanningRef,{kind:'task'}>
type Block=PlannedSlot & {title:string;ref:TaskRef;reason:string}
type Window={start:string;end:string}
const periods={morning:['00:00','12:00'],afternoon:['12:00','18:00'],evening:['18:00','24:00'],day:['00:00','24:00']}
const max=(a:string,b:string)=>a>b?a:b
const min=(a:string,b:string)=>a<b?a:b
const overlaps=(a:Window,b:Window)=>a.start<b.end && b.start<a.end
const identity=(ref:TaskRef)=>JSON.stringify([ref.projectId,ref.stageId,ref.taskId])
const lengthOf=(slot:Window)=>minutesOfDay(slot.end)-minutesOfDay(slot.start)

function availability(window:Window,busy:Window[]){
  const gaps:Window[]=[]
  let cursor=window.start
  for(const slot of busy.filter(s=>overlaps(s,window)).sort((a,b)=>a.start.localeCompare(b.start))){
    if(slot.start>cursor) gaps.push({start:cursor,end:slot.start})
    cursor=max(cursor,slot.end)
  }
  if(cursor<window.end) gaps.push({start:cursor,end:window.end})
  return {gaps,minutes:gaps.reduce((sum,g)=>sum+lengthOf(g),0)}
}

// Pure preview. A released slot can become a planning input, never a task deletion.
export function simulateRelease(plan:PlanningIntent,projects:Project[],prefs?:PlanningPreferences,now=localDateTimeString()){
  const {scope}=plan
  const date=scope.date
  const stop=(error:string)=>({ok:false as const,error})
  if(!date || !isDateString(date)) return stop('请先指定规划日期')
  if(plan.missing.length) return stop(plan.missing.join('；'))
  if(date<now.slice(0,10)) return stop('该日期已过去，原排程保持不变')
  const [from,to]=periods[scope.period??'day']
  const stamp=(t:string)=>date+'T'+t
  // In an adjustment the requested time is the destination, not the original slot.
  const range=plan.mode==='adjust'?{start:stamp(from),end:stamp(to)}:
    {start:stamp(max(from,scope.start??from)),end:stamp(min(to,scope.end??to))}
  if(range.start>=range.end) return stop('指定的起止时间与时段不一致')
  const limit=prefs?.end??'24:00'
  const endLimit=plan.timing?.extendTo && /^([01]\d|2[0-3]):[0-5]\d$/.test(plan.timing.extendTo)?max(limit,plan.timing.extendTo):limit
  const window={start:max(now,max(range.start,stamp(prefs?.start??'00:00'))),end:min(range.end,stamp(endLimit))}
  if(window.start>=window.end) return stop('该时段已结束或不在可用时间偏好内，原排程保持不变')

  const meta=getPlanMeta(projects)
  const active=new Set(schedulableProjects(projects))
  const scoped=(plan.preserve.length||plan.removeFromSchedule.length)?projects.filter(p=>active.has(p)).map(p=>({...p,stages:p.stages.map(s=>({...s,
    tasks:s.tasks.filter(t=>taskSlots(t).some(slot=>overlaps(slot,range)))
  }))})):[]
  const preserve=new Set<string>(),remove=new Set<string>(),requested=new Set<string>()
  for(const [titles,dest] of [[plan.preserve,preserve],[plan.removeFromSchedule,remove]] as const){
    if(!titles.length) continue
    const matches=matchPlanningItems({...plan,items:titles.map(title=>({title,minutes:null}))},scoped)
    for(const [i,m] of matches.entries()){
      const candidate=m.selected??(m.choices.length===1?m.choices[0]:undefined)
      if(candidate?.ref.kind!=='task') return stop('请核对「'+titles[i]+'」，范围内没有唯一匹配的排程')
      dest.add(identity(candidate.ref))
    }
  }
  const matches=matchPlanningItems(plan,projects)
  for(const m of matches){
    if(m.kind==='stale'||m.kind==='choose'||m.kind==='duplicate'||m.kind==='missing'||m.kind==='blocked') return stop(m.reason??'请先核对清单')
    if(m.selected?.ref.kind==='task') requested.add(identity(m.selected.ref))
  }
  for(const id of remove) if(preserve.has(id)||requested.has(id)) return stop('同一任务要求移出又保留或安排，请核对')
  if(plan.constraints.some(c=>/^(?:除了|不影响|不要动|不要改|不改|不动)/.test(c.trim()))) return stop('请用“保留 + 任务名”明确需要保护的安排')
  const preserveOthers=plan.constraints.some(c=>/^(其他|其余)(安排|任务|排程)?(不变|保持不变|不动|照旧)/.test(c.trim()))
  const released:Block[]=[],kept:Block[]=[]
  const requeueIds=new Set<string>()
  const simulated=projects.map(p=>!active.has(p)?p:{...p,stages:p.stages.map(s=>({...s,tasks:s.tasks.map(t=>{
    const slots=taskSlots(t)
    if(!slots.length) return t
    const ref:TaskRef={kind:'task',projectId:p.id,stageId:s.id,taskId:t.id}
    const id=identity(ref)
    const remaining=slots.filter(slot=>{
      if(!overlaps(slot,range)) return true
      const reason=plan.mode==='append'?'增量保留':
        slot.start<range.start||slot.end>range.end?'跨越范围边界':
        slot.end<=now?'已过去':slot.start<=now?'时间块进行中':
        t.status==='done'?'已完成':t.timeLocked?'时间已锁定':
        t.id===meta.activeTimer?.taskId||t.id===meta.activePomodoro?.taskId?'计时或专注中':
        preserve.has(id)||preserveOthers&&!requested.has(id)&&!remove.has(id)?'指定保留':
        plan.mode==='adjust'&&!requested.has(id)&&!remove.has(id)?'未指定调整':''
      if(reason){
        kept.push({...slot,ref,title:t.title,reason})
        return true
      }
      const requeue=!remove.has(id)&&(plan.taskSource!=='specified'||requested.has(id))
      if(requeue) requeueIds.add(id)
      released.push({...slot,ref,title:t.title,reason:requeue?'重新安排':'移出本时段'})
      return false
    })
    return remaining.length===slots.length?t:withTaskSlots(t,remaining)
  })}))})
  released.sort((a,b)=>a.start.localeCompare(b.start))
  kept.sort((a,b)=>a.start.localeCompare(b.start))
  const breaks=dailyBreaks(date,prefs?.breaks).filter(s=>overlaps(s,range))
  const reserved=[...breaks,...kept]
  const before=availability(window,[...reserved,...released])
  const after=availability(window,reserved)
  const queue:PlanningIntent['items']=[]
  const byId=new Map<string,number>()
  for(const block of released){
    const id=identity(block.ref)
    if(!requeueIds.has(id)||requested.has(id)) continue
    const index=byId.get(id)
    if(index===undefined){
      byId.set(id,queue.length)
      queue.push({title:block.title,ref:block.ref,minutes:lengthOf(block)})
    }else queue[index].minutes=(queue[index].minutes??0)+lengthOf(block)
  }
  const protectedIds=new Set(kept.map(b=>identity(b.ref)))
  for(const [i,item] of plan.items.entries()){
    const ref=matches[i].selected?.ref
    if(ref?.kind==='task'){
      const id=identity(ref)
      if(preserve.has(id)||protectedIds.has(id)&&!requeueIds.has(id)) continue
    }
    const match=matches[i]
    let minutes=match.minutes
    if(ref?.kind==='task' && match.source==='原排程' && requeueIds.has(identity(ref))){
      // Exclude protected slots of the same task from the fallback duration.
      minutes=released.filter(b=>identity(b.ref)===identity(ref)).reduce((sum,b)=>sum+lengthOf(b),0)
    }
    queue.push({...item,ref:ref??item.ref,minutes})
  }
  return {ok:true as const,range,window,projects:simulated,released,kept,breaks,before,after,queue}
}
