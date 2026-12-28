import type { Project, Task } from '../../../types'
import { minutesOfDay } from '../../../date'
import { getPlanMeta } from '../../meta'
import { inboxId, inboxStage } from '../../inbox'
import { checkinLimitReached, countRecords, isCheckinActive } from '../../checkin'
import { taskSlots } from '../../plan'
import type { PlanningIntent } from './compoundPlan'

export type PlanningRef = {kind:'task';projectId:string;stageId:string;taskId:string}
  | {kind:'checkin';checkinId:string}
type Candidate = {
  ref:PlanningRef
  title:string
  label:string
  blocked?:string
  checkinId?:string
  minutes?:number
  source?:string
}
export interface PlanningMatch {
  kind:'matched'|'choose'|'blocked'|'missing'|'temporary'|'stale'|'duplicate'
  selected?:Candidate
  choices:Candidate[]
  minutes:number|null
  source?:string
  reason?:string
  canProposeNew?:boolean
  target?:{projectId:string;stageId:string}
}

function key(ref:PlanningRef){
  return ref.kind==='checkin'?JSON.stringify(['checkin',ref.checkinId]):JSON.stringify([ref.projectId,ref.stageId,ref.taskId])
}
const clean=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/[\s「」《》【】]/g,'')
const core=(s:string)=>clean(s).replace(/^(?:重新)?(?:填写|完成|处理|进行|做)/,'').replace(/投递简历/g,'投简历').replace(/打卡$/,'')

function estimate(task:Task,date?:string){
  // Moving a reservation does not count as completed work.
  if(task.estimatedHours>0){
    const minutes=Math.ceil((task.estimatedHours-(task.actualHours||0))*60-1e-8)
    return minutes>0?{minutes,source:'剩余估时'}:{}
  }
  const slots=taskSlots(task).filter(s=>!date||s.start.startsWith(date+'T'))
  const minutes=slots.reduce((n,s)=>n+minutesOfDay(s.end)-minutesOfDay(s.start),0)
  return minutes>0?{minutes,source:'原排程'}:{}
}

function catalog(projects:Project[],date?:string){
  const meta=getPlanMeta(projects)
  const checks=new Map(meta.checkinTasks.map(c=>[c.id,c]))
  const linked=new Set<string>()
  const entries:{candidate:Candidate;names:string[];context:string[]}[]=[]
  function unavailable(id:string){
    const c=checks.get(id)
    if(!c) return '关联打卡已失效'
    if(!date) return '请先指定打卡日期'
    if(!isCheckinActive(c,date)) return '当天不在打卡周期内'
    if(checkinLimitReached(c,countRecords(meta.checkinRecords,id,date,date))) return '当天已打卡'
  }
  for(const p of projects){
    if(p.isTemplate || (p.isSystem&&p.id!==inboxId) || p.status==='archived') continue
    for(const stage of p.stages) for(const task of stage.tasks){
      const id=task.checkinId
      const names=[task.title]
      if(id){
        linked.add(id)
        const check=checks.get(id)
        if(check) names.push(check.title)
      }
      const blocked=task.status==='done'?'任务已完成':id?unavailable(id):undefined
      entries.push({names,context:[p.title,stage.title].filter(Boolean),candidate:{
        ref:{kind:'task',projectId:p.id,stageId:stage.id,taskId:task.id},
        title:task.title,label:p.id===inboxId?'临时任务 · 收集箱':[p.title,stage.title].filter(Boolean).join(' · '),
        checkinId:id,blocked,...estimate(task,date)
      }})
    }
  }
  for(const c of checks.values()){
    if(linked.has(c.id)) continue
    entries.push({names:[c.title],context:[],candidate:{ref:{kind:'checkin',checkinId:c.id},
      title:c.title,label:'打卡事项',checkinId:c.id,blocked:unavailable(c.id)}})
  }
  return entries
}

function rank(query:string,names:string[],context:string[]){
  const q=clean(query)
  let score=0
  for(const name of names){
    const t=clean(name)
    if(q===t) return 4
    if(context.some(s=>[clean(s)+t,clean(s)+'的'+t].includes(q))) return 4
    const a=core(query),b=core(name)
    if(Math.min(a.length,b.length)<2) continue
    if(a===b) score=Math.max(score,3)
    else if(a.includes(b)||b.includes(a)) score=Math.max(score,1)
  }
  return score
}

export function matchPlanningItems(plan:PlanningIntent,projects:Project[]):PlanningMatch[]{
  if(!plan.items.length) return []
  const entries=catalog(projects,plan.scope.date)
  const seen=new Set<string>()
  return plan.items.map((item):PlanningMatch=>{
    const base={minutes:item.minutes,source:item.minutes===null?undefined:'已指定'}
    const ranked=entries.map(e=>({candidate:e.candidate,score:rank(item.title,e.names,e.context)})).filter(e=>e.score)
    const best=ranked.reduce((n,e)=>Math.max(n,e.score),0)
    const choices=ranked.filter(e=>e.score===best).map(e=>e.candidate)
    const ref=item.ref
    const selected=ref?entries.find(e=>key(e.candidate.ref)===key(ref))?.candidate:
      best>=3&&choices.length===1?choices[0]:undefined
    if(!selected){
      if(ref) return {...base,kind:'stale',choices,reason:'原关联已失效，请重新核对'}
      const canProposeNew=best===1 && plan.mode!=='adjust'
      if(choices.length && !(canProposeNew && item.preferTemporary)){
        return {...base,kind:'choose',choices,canProposeNew,reason:'请确认匹配项'}
      }
      if(plan.mode==='adjust') return {...base,kind:'missing',choices,reason:'未找到要调整的任务'}
      const token='new:'+(core(item.title)||clean(item.title))
      if(seen.has(token)) return {...base,kind:'duplicate',choices,reason:'清单内有重复事项'}
      seen.add(token)
      return {...base,kind:'temporary',choices,target:{projectId:inboxId,stageId:inboxStage}}
    }
    const result={...base,selected,choices}
    if(selected.blocked) return {...result,kind:'blocked',reason:selected.blocked}
    const token=selected.checkinId?'checkin:'+selected.checkinId:key(selected.ref)
    if(seen.has(token)) return {...result,kind:'duplicate',reason:'已在清单中关联'}
    seen.add(token)
    return {...result,kind:'matched',minutes:item.minutes??selected.minutes??null,source:base.source??selected.source}
  })
}

// Only pin identities; estimates and eligibility are always read from the latest document.
export function bindPlanningItems(plan:PlanningIntent,matches:PlanningMatch[]):PlanningIntent{
  return {...plan,items:plan.items.map((item,i)=>matches[i].selected&&!item.ref?
    {...item,ref:matches[i].selected!.ref}:item)}
}
