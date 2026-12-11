import type { Project, Task } from '../types'
import { isDateString, isDateTimeLocal } from '../date'
import { AI_SCHEDULE_MAX_BLOCKS } from './ai/actions/protocol'

export interface ScheduleBlockInput {
  projectId: string
  stageId: string
  taskId: string
  start: string
  end: string
}

export interface SchedulePlanInput {
  date: string
  availableStart: string
  availableEnd: string
  blocks: ScheduleBlockInput[]
}

export interface ScheduleBlockView extends ScheduleBlockInput {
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
    && !project.isSystem
    && !project.isTemplate
    && project.status !== 'archived')
}

function findTaskRef(projects: readonly Project[], block: ScheduleBlockInput): TaskRef | null {
  const project = projects.find(item => item.id === block.projectId)
  const stage = project?.stages.find(item => item.id === block.stageId)
  const task = stage?.tasks.find(item => item.id === block.taskId)
  return project && stage && task ? { project, stage, task } : null
}

/**
 * Shared conflict rule for manual scheduling and AI batch scheduling. The
 * target task itself is ignored; every other scheduled task is checked.
 */
export function findScheduleConflict(
  projects: readonly Project[],
  target: { id: string },
  start: string,
  end: string,
): string | null {
  const startMs = new Date(start).getTime()
  const endMs = new Date(end).getTime()
  for (const project of projects) {
    for (const stage of project.stages) {
      for (const task of stage.tasks) {
        if (task.id === target.id || !task.plannedStart || !task.plannedEnd) continue
        const otherStart = new Date(task.plannedStart).getTime()
        const otherEnd = new Date(task.plannedEnd).getTime()
        if (startMs < otherEnd && otherStart < endMs) {
          return `与「${task.title}」时间冲突（${task.plannedStart.replace('T', ' ')} – ${task.plannedEnd.replace('T', ' ')}）`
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
  return projects.map(project => project.id !== ref.project.id
    ? project
    : {
        ...project,
        stages: project.stages.map(stage => stage.id !== ref.stage.id
          ? stage
          : {
              ...stage,
              tasks: stage.tasks.map(task => task.id === ref.task.id
                ? { ...task, plannedStart: start, plannedEnd: end }
                : task),
            }),
      })
}

/**
 * Validates the whole batch against the current document and returns one new
 * document. It never mutates the input and never writes partial results.
 */
export function buildSchedulePlan(projects: readonly Project[], plan: SchedulePlanInput): SchedulePlanResult {
  if (!isDateString(plan.date)) return { ok: false, error: '计划日期格式无效' }
  if (!clockValid(plan.availableStart) || !clockValid(plan.availableEnd)) {
    return { ok: false, error: '可用时间格式无效，请使用 HH:mm' }
  }
  const availableStart = `${plan.date}T${plan.availableStart}`
  const availableEnd = `${plan.date}T${plan.availableEnd}`
  if (availableStart >= availableEnd) return { ok: false, error: '可用结束时间必须晚于开始时间' }
  if (!Array.isArray(plan.blocks) || plan.blocks.length === 0) return { ok: false, error: '没有可排期的任务' }
  if (plan.blocks.length > AI_SCHEDULE_MAX_BLOCKS) {
    return { ok: false, error: `一次最多排期 ${AI_SCHEDULE_MAX_BLOCKS} 个任务` }
  }

  const seen = new Set<string>()
  let next = [...projects]
  const views: ScheduleBlockView[] = []

  for (const block of plan.blocks) {
    const currentLive = schedulableProjects(next)
    const ref = findTaskRef(currentLive, block)
    if (!ref) return { ok: false, error: '任务不存在或项目不可排期' }
    const { task } = ref
    if (task.status === 'done') return { ok: false, error: `任务「${task.title}」已完成，不能排期` }
    if (task.plannedStart || task.plannedEnd) {
      return { ok: false, error: `任务「${task.title}」已有排期，当前版本不覆盖已有计划` }
    }
    if (seen.has(task.id)) return { ok: false, error: '同一任务在批量计划中重复出现' }
    if (!isDateTimeLocal(block.start) || !isDateTimeLocal(block.end)) {
      return { ok: false, error: `任务「${task.title}」的开始或结束时间格式无效` }
    }
    if (block.start >= block.end) return { ok: false, error: `任务「${task.title}」的结束时间必须晚于开始时间` }
    if (block.start.slice(0, 10) !== plan.date || block.end.slice(0, 10) !== plan.date) {
      return { ok: false, error: `任务「${task.title}」的时间必须位于计划日期 ${plan.date}` }
    }
    if (block.start < availableStart || block.end > availableEnd) {
      return { ok: false, error: `任务「${task.title}」超出可用时间 ${plan.availableStart}–${plan.availableEnd}` }
    }
    const conflict = findScheduleConflict(currentLive, ref.task, block.start, block.end)
    if (conflict) return { ok: false, error: conflict }

    seen.add(task.id)
    next = replaceTaskPlan(next, ref, block.start, block.end)
    views.push({
      ...block,
      projectTitle: ref.project.title,
      stageTitle: ref.stage.title,
      taskTitle: task.title,
      estimatedHours: Number.isFinite(task.estimatedHours) ? Math.max(0, task.estimatedHours) : 0,
    })
  }

  return { ok: true, projects: next, blocks: views }
}
