import type { Project } from '../../../types'
import { AI_WRITE_OPERATION_TTL_MS } from '../writeProtocol'
import { fingerprintProjects } from '../writeOperations'
import { getPlanMeta } from '../../meta'
import { matchPlanningItems } from './planningMatch'
import { captureTask, inboxId, inboxStage } from '../../inbox'
import { taskSlots, uid } from '../../plan'
import { buildSchedulePlan, type ScheduleBlockInput } from '../../schedulePlan'
import type { PlanningIntent } from './compoundPlan'
import type { PlanningPreferences } from './preferences'
import { simulateRelease, slotKey } from './releaseSimulation'
import { scheduleDay, clockLabel, itemKey } from './scheduleDay'

type Change={title:string; start:string; end:string; kind:'新增临时任务'|'新增关联打卡任务'|'已有任务'|'复用固定休息';key:string}
const fail=(error:string)=>({ok:false as const,error})

// The UI keeps only the preview. Rebuild from the live document before applying.
function build(plan:PlanningIntent,projects:Project[],prefs:PlanningPreferences|undefined,now:string,idFactory:()=>string){
  if(plan.simulate) return fail('模拟请求不能执行')
  const simulation=simulateRelease(plan,projects,prefs,now)
  if(!simulation.ok) return simulation
  const day=scheduleDay(plan,simulation,prefs,now)
  if(!day.complete) return fail('仍有未安排事项，请调整后再确认')
  if(plan.operation==='overwrite'&&(day.rows.length!==1||day.rows[0].meal||
    clockLabel(day.rows[0].start)!==plan.scope.start||clockLabel(day.rows[0].end)!==plan.scope.end))
    return fail('新安排没有完整覆盖指定时间，请重新核对范围。')
  const date=simulation.range.start.slice(0,10)
  const today=now.slice(0,10)
  const blocks:ScheduleBlockInput[]=[]
  const changes:Change[]=[]
  const added=new Map<string,string>()
  let next=simulation.projects
  const meta=getPlanMeta(projects)
  const tasks=projects.flatMap(p=>p.stages.flatMap(s=>s.tasks))
  const ids=new Set(tasks.map(t=>t.id))
  const assigned=new Set<string>()
  for(const row of day.rows){
    const {item}=row
    const key=itemKey(item)
    const start=date+'T'+clockLabel(row.start),end=date+'T'+clockLabel(row.end)
    if(start<now||start>=end) return fail('排程时间已失效，请重新核对')
    if(row.meal){
      changes.push({title:item.title,key,start,end,kind:'复用固定休息'})
      continue
    }
    if(simulation.breaks.some(b=>start<b.end&&end>b.start)) return fail('新排程与固定休息冲突')
    const ref=item.ref
    if(ref?.kind==='task'){
      const task=tasks.find(t=>t.id===ref.taskId)
      if(!task||task.timeLocked||tasks.filter(t=>t.id===ref.taskId).length!==1) return fail('任务已锁定、失效或 ID 重复')
      if(task.id===meta.activeTimer?.taskId||task.id===meta.activePomodoro?.taskId) return fail('计时或专注中的任务不能调整')
      if(task.checkinId){
        const match=matchPlanningItems({...plan,items:[item]},projects)[0]
        if(match.kind!=='matched') return fail(match.reason??'请重新核对打卡状态')
        const kept=simulation.projects.find(p=>p.id===ref.projectId)?.stages.find(s=>s.id===ref.stageId)?.tasks.find(t=>t.id===ref.taskId)
        if(!kept||taskSlots(kept).some(s=>s.start.startsWith(date))) return fail('该打卡当天已有安排')
      }
      assigned.add(task.id)
      changes.push({key,start,end,title:task.title,kind:'已有任务'})
      blocks.push({projectId:ref.projectId,stageId:ref.stageId,taskId:task.id,start,end})
      continue
    }
    const title=item.title.trim()
    if(!title||title.length>100) return fail('新增临时任务标题须为 1–100 个字符')
    const checkinId=ref?.checkinId
    if(checkinId && tasks.some(t=>t.checkinId===checkinId)) return fail('该打卡已有任务关联，请重新核对')
    let taskId=added.get(key)
    if(!taskId){
      taskId=idFactory()
      if(!taskId||ids.has(taskId)) return fail('临时任务 ID 冲突，请重新核对')
      ids.add(taskId)
      added.set(key,taskId)
      const minutes=day.rows.filter(r=>!r.meal&&itemKey(r.item)===key).reduce((sum,r)=>sum+r.end-r.start,0)
      next=captureTask(next,{id:taskId,title,description:'',status:'todo',priority:'medium',
        startDate:'',dueDate:'',capturedOn:today,estimatedHours:minutes/60,completionCriteria:'',
        steps:[],cautions:[],subtasks:[],notes:[],resources:[],...(checkinId?{checkinId}:{})})
    }
    blocks.push({projectId:inboxId,stageId:inboxStage,taskId,start,end})
    changes.push({key,start,end,title,kind:checkinId?'新增关联打卡任务':'新增临时任务'})
  }
  const {released,kept}=simulation
  for(const slot of released){
    if(plan.replaceSlots?.includes(slotKey(slot))&&!blocks.some(b=>b.start<slot.end&&slot.start<b.end))
      return fail('新安排已不占用所选时段，请重新核对覆盖范围。')
    if(plan.mode==='append'&&!plan.replaceSlots?.includes(slotKey(slot))&&!assigned.has(slot.ref.taskId))
      return fail('原任务没有新的安排，请重新核对。')
  }
  if(!blocks.length && !released.length) return fail('没有需要写入的变更')
  if(!blocks.length && plan.removeFromSchedule.length===0) return fail('没有新排程，请明确指定要移出的任务')
  if(blocks.length){
    const result=buildSchedulePlan(next,{date,append:true,blocks,windows:[{start:'00:00',end:'23:59'}]},today)
    if(!result.ok) return fail(result.error)
    next=result.projects
  }
  const removed=[...new Map(released.filter(b=>!assigned.has(b.ref.taskId)).map(b=>[b.ref.taskId,b])).values()].map(b=>{
    const task=next.find(p=>p.id===b.ref.projectId)?.stages.find(s=>s.id===b.ref.stageId)?.tasks.find(t=>t.id===b.ref.taskId)
    return {title:b.title,hasOtherSlots:!!task&&taskSlots(task).length>0}
  })
  const summary={date,changes,released,kept,removed,newCount:added.size,existingCount:assigned.size,
    warnings:day.warnings,deferred:day.deferred.map(i=>i.title)}
  return {ok:true as const,next,summary}
}

export interface DayCandidate {
  operationId:string
  expiresAt:number
  userId:string
  plan:PlanningIntent
  snapshot:string
  summary:Extract<ReturnType<typeof build>,{ok:true}>['summary']
}
export type ApplyDay=(candidate:DayCandidate)=>{ok:boolean;error?:string}
const snapshot=(projects:Project[],prefs?:PlanningPreferences)=>JSON.stringify([fingerprintProjects(projects),prefs?.start,prefs?.end,prefs?.weekdays,
  prefs?.breaks?.map(b=>[b.start,b.end,b.purpose])??[]])

export function prepareDay(userId:string,plan:PlanningIntent,projects:Project[],prefs:PlanningPreferences|undefined,now:string){
  const result=build(plan,projects,prefs,now,uid)
  if(!result.ok) return result
  const candidate:DayCandidate={expiresAt:Date.now()+AI_WRITE_OPERATION_TTL_MS,operationId:'day-'+uid()+'-'+uid(),userId,plan,snapshot:snapshot(projects,prefs),summary:result.summary}
  return {ok:true as const,candidate}
}

export function confirmDay(candidate:DayCandidate,projects:Project[],options:{
  userId:string; writeEnabled:boolean; now:string; preferences?:PlanningPreferences; idFactory:()=>string
  session:{hasApplied:(id:string)=>boolean;markApplied:(id:string)=>void}
  apply:(next:Project[])=>void
}){
  const {operationId,userId,plan,summary}=candidate
  if(!options.writeEnabled||!userId||userId!==options.userId) return fail('账号或写入权限已变化')
  if(!operationId||options.session.hasApplied(operationId)) return fail('该方案已执行')
  if(!Number.isFinite(candidate.expiresAt)||Date.now()>=candidate.expiresAt) return fail('候选已过期，请返回重新核对')
  if(candidate.snapshot!==snapshot(projects,options.preferences)) return fail('数据或规划偏好已变化，请返回重新核对')
  const current=build(plan,projects,options.preferences,options.now,options.idFactory)
  if(!current.ok) return current
  if(JSON.stringify(summary)!==JSON.stringify(current.summary)) return fail('排程已发生变化，请返回重新核对')
  options.apply(current.next)
  options.session.markApplied(operationId)
  return {ok:true as const}
}
