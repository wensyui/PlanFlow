import { remainingMinutes, taskOrder } from './taskOrder'
import { isCheckinActive } from './checkin'
import { getPlanMeta } from './meta'
import { captureTask, inboxStage, inboxId } from './inbox'
import type { PlannedSlot, Project, Task } from '../types'
import { minutesOfDay, dateToDayNumber, isDateString, isDateTimeLocal } from '../date'
import { samePlannedSlot, taskSlots, withTaskSlots } from './plan'
import type { AiScheduleWindow } from './ai/actions/protocol'
import { AI_SCHEDULE_MAX_BLOCKS } from './ai/actions/protocol'

export interface ScheduleBlockInput {
  projectId: string
  stageId: string
  taskId: string
  start: string
  end: string
}

export interface SchedulePlanInput {
  week?: true
  append?: true
  date: string
  windows: AiScheduleWindow[]
  blocks: ScheduleBlockInput[]
}

export interface ScheduleBlockView extends ScheduleBlockInput {
  deadline?: string
  projectColor?: string
  projectTitle: string
  stageTitle: string
  taskTitle: string
  estimatedHours: number
}

export type SchedulePlanFailure = { ok: false; error: string }
export type SchedulePlanResult =
  | { ok: true; projects: Project[]; blocks: ScheduleBlockView[] }
  | SchedulePlanFailure

interface TaskRef {
  project: Project
  stage: Project['stages'][number]
  task: Task
}

/** Same project scope as SchedulePage: no system, template or archived project. */
export function schedulableProjects(projects: readonly Project[]): Project[] {
  return projects.filter(project => Boolean(project)
    && (!project.isSystem || project.id === inboxId)
    && !project.isTemplate
    && project.status !== 'archived')
}

function findTaskRef(projects: readonly Project[], block: ScheduleBlockInput): TaskRef | null {
  const project = projects.find(item => item.id === block.projectId)
  const stage = project?.stages.find(item => item.id === block.stageId)
  const task = stage?.tasks.find(item => item.id === block.taskId)
  return project && stage && task ? { project, stage, task } : null
}

function overlaps(a: { start: string; end: string }, b: { start: string; end: string }): boolean {
  return a.start < b.end && b.start < a.end
}

/**
 * Manual and AI scheduling only reserve slots visible on the timeline
 * for unfinished tasks, including other slots of the target task. A manual move
 * may ignore only the slot being moved.
 */
export function findScheduleConflict(
  projects: readonly Project[],
  target: { id: string },
  start: string,
  end: string,
  ignoreSlot?: PlannedSlot,
): string | null {
  for (const project of projects) {
    for (const stage of project.stages) {
      for (const task of stage.tasks) {
        if (task.status === 'done') continue
        const isTarget = task.id === target.id
        for (const slot of taskSlots(task)) {
          if (isTarget && ignoreSlot && samePlannedSlot(slot, ignoreSlot)) continue
          if (overlaps(slot, { start, end })) {
            return `与「${task.title}」时间冲突（${slot.start.replace('T', ' ')} – ${slot.end.replace('T', ' ')}）`
          }
        }
      }
    }
  }
  return null
}

function clockValid(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
}

function replaceTaskPlan(projects: Project[], ref: TaskRef, start: string, end: string): Project[] {
  const slots = [...taskSlots(ref.task), { start, end }]
  return projects.map(project => project.id !== ref.project.id
    ? project
    : {
        ...project,
        stages: project.stages.map(stage => stage.id !== ref.stage.id
          ? stage
          : {
              ...stage,
              tasks: stage.tasks.map(task => {
                if (task.id !== ref.task.id) return task
                return withTaskSlots(task, slots)
              }),
            }),
      })
}

/**
 * Validates the whole batch against the current document and returns one new
 * document. It never mutates the input and never writes partial results.
 */
export function buildSchedulePlan(projects: readonly Project[], plan: SchedulePlanInput, today=plan.date): SchedulePlanResult {
  if (!isDateString(plan.date)) return { ok: false, error: '计划日期格式无效' }
  if (!Array.isArray(plan.windows) || plan.windows.length === 0) return { ok: false, error: '请提供至少一个可用时间窗口' }
  if (plan.windows.length > 8) return { ok: false, error: '一次最多提供 8 个可用时间窗口' }
  const windows = plan.windows.map(window => {
    if (!clockValid(window.start) || !clockValid(window.end)) return null
    if (window.start >= window.end) return null
    return { start: `${plan.date}T${window.start}`, end: `${plan.date}T${window.end}` }
  })
  if (windows.some(window => window === null)) return { ok: false, error: '可用时间格式无效，请使用 HH:mm 且结束晚于开始' }
  if (!Array.isArray(plan.blocks) || plan.blocks.length === 0) return { ok: false, error: '没有可排期的任务' }
  const limit = plan.week ? 84 : AI_SCHEDULE_MAX_BLOCKS
  if (plan.blocks.length > limit) {
    return { ok: false, error: `一次最多排期 ${limit} 个任务块` }
  }

  const batchTaskIds = new Set<string>()
  let next = [...projects]
  const views: ScheduleBlockView[] = []

  for (const block of plan.blocks) {
    // A weekly check-in reservation creates one linked inbox task only in the proposed document.
    if (plan.week && block.taskId.startsWith('@habit:') && !projects.some(p=>p.stages.some(s=>s.tasks.some(t=>t.id===block.taskId)))) {
      const id = block.taskId.slice(7)
      const date = block.start.slice(0,10)
      const meta = getPlanMeta([...projects])
      const habit = meta.checkinTasks.find(h=>h.id===id)
      const linked = schedulableProjects(next).flatMap(p=>p.stages.flatMap(s=>s.tasks)).filter(t=>t.checkinId===id)
      if (!habit || block.projectId!==inboxId || block.stageId!==inboxStage || !isCheckinActive(habit,date) ||
        meta.checkinRecords.some(r=>r.taskId===id && r.date===date) ||
        linked.some(t=>taskSlots(t).some(s=>s.start.startsWith(date)))) return {ok:false,error:'打卡日期无效、已完成或已安排'}
      if(!batchTaskIds.has(block.taskId)){
        if(projects.some(p=>p.stages.some(s=>s.tasks.some(t=>t.checkinId===id))) ||
           next.some(p=>p.stages.some(s=>s.tasks.some(t=>t.id===block.taskId)))) return {ok:false,error:'请先检查已有的关联打卡任务'}
        next=captureTask(next,{id:block.taskId,title:'打卡 · '+habit.title,checkinId:id,status:'todo',priority:'medium',
          description:'',startDate:'',dueDate:'',estimatedHours:0,completionCriteria:'',steps:[],cautions:[],subtasks:[],notes:[],resources:[]})
      }
    }
    const currentLive = schedulableProjects(next)
    const ref = findTaskRef(currentLive, block)
    if (!ref) return { ok: false, error: '任务不存在或项目不可排期' }
    const { task } = ref
    if (task.status === 'done') return { ok: false, error: `任务「${task.title}」已完成，不能排期` }
    const alreadyPlanned = taskSlots(task).length > 0
    if(plan.week && task.checkinId){
      const date=block.start.slice(0,10)
      const meta=getPlanMeta([...projects])
      const habit=meta.checkinTasks.find(h=>h.id===task.checkinId)
      if(!habit || !isCheckinActive(habit,date) || task.startDate>date ||
         meta.checkinRecords.some(r=>r.taskId===habit.id&&r.date===date) ||
         taskSlots(task).some(s=>s.start.startsWith(date))) return {ok:false,error:'打卡日期不可用或已安排'}
    }
    if (!(plan.week && task.checkinId) && !plan.append && alreadyPlanned && !batchTaskIds.has(task.id)) {
      return { ok: false, error: `任务「${task.title}」已有排期，当前版本不覆盖已有计划` }
    }
    if (!isDateTimeLocal(block.start) || !isDateTimeLocal(block.end)) {
      return { ok: false, error: `任务「${task.title}」的开始或结束时间格式无效` }
    }
    if (block.start >= block.end) return { ok: false, error: `任务「${task.title}」的结束时间必须晚于开始时间` }
    const delta = dateToDayNumber(block.start.slice(0,10))! - dateToDayNumber(plan.date)!
    if (delta < 0 || delta > (plan.week ? 6 : 0) || block.end.slice(0,10) !== block.start.slice(0,10)) {
      return { ok: false, error: `任务「${task.title}」的时间必须位于计划日期 ${plan.date}` }
    }
    if (!windows.some(window => block.start.slice(11) >= window!.start.slice(11) && block.end.slice(11) <= window!.end.slice(11))) {
      return { ok: false, error: `任务「${task.title}」超出可用时间窗口` }
    }
    if (plan.week) {
      const date = block.start.slice(0, 10)
      if (ref.project.status === 'paused' || ref.project.status === 'done' || task.status === 'paused') {
        return { ok: false, error: '「'+task.title+'」或所属项目已暂停或结束，不能排期' }
      }
      const earliest = [today, ref.project.startDate, ref.stage.startDate, task.startDate].filter(Boolean).sort().pop()!
      if (date < earliest) return { ok: false, error: '「'+task.title+'」最早可安排在 '+earliest }
      // next includes earlier slices in this proposal as well as existing reservations.
      if (!task.checkinId && minutesOfDay(block.end)-minutesOfDay(block.start) > remainingMinutes(task,today)) {
        return { ok: false, error: '「'+task.title+'」超出剩余估时，请缩短安排或更新估时' }
      }
    }
    if (taskSlots(task).some(slot => overlaps(slot, block))) {
      return { ok: false, error: `任务「${task.title}」的多个时间块不能重叠` }
    }
    const conflict = findScheduleConflict(currentLive, ref.task, block.start, block.end)
    if (conflict) return { ok: false, error: conflict }

    batchTaskIds.add(task.id)
    next = replaceTaskPlan(next, ref, block.start, block.end)
    const deadline = [task.dueDate, ref.stage.endDate, ref.project.endDate].filter(Boolean).sort()[0]
    views.push({
      ...block,
      ...(plan.week && deadline ? {deadline} : {}),
      projectColor: ref.project.color,
      projectTitle: ref.project.title,
      stageTitle: ref.stage.title,
      taskTitle: task.title,
      estimatedHours: Number.isFinite(task.estimatedHours) ? Math.max(0, task.estimatedHours) : 0,
    })
  }

  // Check the complete candidate, including later slices of a predecessor moved by an edit.
  const order=taskOrder(next,today)
  for(const block of [...views].sort((a,b)=>a.start.localeCompare(b.start))){
    const prior=order.blocker(block.projectId,block.taskId,block.start)
    if(prior) return {ok:false,error:'「'+block.taskTitle+'」须在「'+prior.title+'」完成后安排。如可提前，请在任务中开启允许并行。'}
  }
  return { ok: true, projects: next, blocks: views }
}
