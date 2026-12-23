import type { Project } from '../types'
import { inboxId, inboxStage } from './inbox'
import { getPlanMeta } from './meta'
import { taskTimeError } from './plan'

export function transferInboxTask(list:Project[],id:string,projectId:string,stageId:string){
  const task=list.find(p=>p.id===inboxId)?.stages.find(s=>s.id===inboxStage)?.tasks.find(t=>t.id===id)
  const project=list.find(p=>p.id===projectId&&!p.isSystem&&!p.isTemplate&&p.status!=='archived'&&p.status!=='done')
  const stage=project?.stages.find(s=>s.id===stageId)
  if(!task||!project||!stage)return {error:'任务或目标阶段已变化，请重新选择'}
  const meta=getPlanMeta(list)
  if(meta.activeTimer?.taskId===id||meta.activePomodoro?.taskId===id)return {error:'请先结束该任务的计时或番茄钟'}
  if(list.flatMap(p=>p.stages).flatMap(s=>s.tasks).filter(t=>t.id===id).length!==1)return {error:'任务 ID 重复，无法转入'}
  const error=taskTimeError(task,{projectStart:project.startDate,projectEnd:project.endDate,stageStart:stage.startDate,stageEnd:stage.endDate})
  if(error)return {error}
  return {projects:list.map(p=>p.id!==inboxId&&p!==project?p:{...p,stages:p.stages.map(s=>{
    if(p.id===inboxId&&s.id===inboxStage)return {...s,tasks:s.tasks.filter(t=>t.id!==id)}
    return s===stage?{...s,tasks:[...s.tasks,task]}:s
  })})}
}
