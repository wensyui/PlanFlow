import type { Priority, Project, Stage, Subtask, Task } from '../../types'
import { isDateString } from '../../date'
import { emptyTask, taskTimeError, uid } from '../plan'
import { stageDateError } from '../validation'
import { validateProjectFields, type ProjectFields } from './projectWrites'
import {
  AI_PLAN_MAX_HOURS,
  AI_PLAN_MAX_STAGES,
  AI_PLAN_MAX_SUBTASKS,
  AI_PLAN_MAX_SUBTASK_CHILDREN,
  AI_PLAN_MAX_SUBTASK_DEPTH,
  AI_PLAN_MAX_TASKS,
  AI_PLAN_MAX_TASKS_PER_STAGE,
  type AiPlanFields,
  type AiPlanSubtaskInput,
  type AiPlanTaskInput,
} from './actions/protocol'

export interface AiPlanSummary {
  stages: number
  tasks: number
  subtasks: number
}

export interface PlanBuildOptions {
  idFactory?: () => string
  existingIds?: ReadonlySet<string>
}

export type PlanBuildResult =
  | { ok: true; project: Project; summary: AiPlanSummary }
  | { ok: false; error: string }

const PRIORITIES: readonly Priority[] = ['high', 'medium', 'low']
const MAX_TITLE = 200

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function titleIssue(value: unknown, label: string): string | null {
  if (typeof value !== 'string' || !value.trim()) return `${label}不能为空`
  if (value.trim().length > MAX_TITLE) return `${label}不能超过 ${MAX_TITLE} 字符`
  return null
}

function subtaskIssue(nodes: readonly AiPlanSubtaskInput[], depth: number, counter: { total: number }): string | null {
  if (depth > AI_PLAN_MAX_SUBTASK_DEPTH) return `子任务最多 ${AI_PLAN_MAX_SUBTASK_DEPTH} 层`
  if (!Array.isArray(nodes)) return '子任务列表格式无效'
  if (nodes.length > AI_PLAN_MAX_SUBTASK_CHILDREN) {
    return `每个子任务最多包含 ${AI_PLAN_MAX_SUBTASK_CHILDREN} 个下级子任务`
  }
  for (const node of nodes) {
    if (!isPlainObject(node)) return '子任务格式无效'
    const issue = titleIssue(node.title, '子任务标题')
    if (issue) return issue
    counter.total += 1
    if (counter.total > AI_PLAN_MAX_SUBTASKS) return `一次最多创建 ${AI_PLAN_MAX_SUBTASKS} 个子任务`
    if (node.subtasks !== undefined) {
      if (!Array.isArray(node.subtasks)) return '子任务列表格式无效'
      const childIssue = subtaskIssue(node.subtasks, depth + 1, counter)
      if (childIssue) return childIssue
    }
  }
  return null
}

function taskIssue(
  task: AiPlanTaskInput,
  plan: AiPlanFields,
  counter: { total: number },
  subtaskCounter: { total: number },
): string | null {
  if (!isPlainObject(task)) return '任务格式无效'
  const issue = titleIssue(task.title, '任务标题')
  if (issue) return issue
  if (task.dueDate) {
    if (!isDateString(task.dueDate)) return `任务「${task.title}」的截止日期格式无效`
    if (task.dueDate < plan.startDate) return `任务「${task.title}」的截止日期不能早于项目开始日期`
    if (plan.endDate && task.dueDate > plan.endDate) return `任务「${task.title}」的截止日期不能晚于项目结束日期`
  }
  if (task.priority !== undefined && !PRIORITIES.includes(task.priority)) return '优先级无效'
  if (task.estimatedHours !== undefined) {
    if (typeof task.estimatedHours !== 'number' || !Number.isFinite(task.estimatedHours)) return '预计耗时必须是数字'
    if (task.estimatedHours < 0 || task.estimatedHours > AI_PLAN_MAX_HOURS) {
      return `预计耗时必须在 0-${AI_PLAN_MAX_HOURS} 小时之间`
    }
  }
  counter.total += 1
  if (counter.total > AI_PLAN_MAX_TASKS) return `一次最多创建 ${AI_PLAN_MAX_TASKS} 个任务`
  if (task.subtasks !== undefined) {
    const childIssue = subtaskIssue(task.subtasks, 1, subtaskCounter)
    if (childIssue) return childIssue
  }
  return null
}

/** Structural and business validation shared by candidate preview and execution. */
export function validateAiPlan(plan: AiPlanFields): string | null {
  if (!isPlainObject(plan)) return '计划格式无效'
  const title = titleIssue(plan.title, '项目标题')
  if (title) return title
  if (!isDateString(plan.startDate)) return '项目开始日期格式无效'
  if (plan.endDate) {
    if (!isDateString(plan.endDate)) return '项目结束日期格式无效'
    if (plan.endDate < plan.startDate) return '项目结束日期不能早于开始日期'
  }
  if (!Array.isArray(plan.stages) || plan.stages.length === 0) return '计划至少需要一个阶段'
  if (plan.stages.length > AI_PLAN_MAX_STAGES) return `一次最多创建 ${AI_PLAN_MAX_STAGES} 个阶段`
  const taskCounter = { total: 0 }
  const subtaskCounter = { total: 0 }
  for (const stage of plan.stages) {
    if (!isPlainObject(stage)) return '阶段格式无效'
    const stageTitle = titleIssue(stage.title, '阶段标题')
    if (stageTitle) return stageTitle
    if (!Array.isArray(stage.tasks) || stage.tasks.length === 0) return `阶段「${stage.title}」至少需要一个任务`
    if (stage.tasks.length > AI_PLAN_MAX_TASKS_PER_STAGE) return `每个阶段最多 ${AI_PLAN_MAX_TASKS_PER_STAGE} 个任务`
    for (const task of stage.tasks) {
      const issue = taskIssue(task, plan, taskCounter, subtaskCounter)
      if (issue) return issue
    }
  }
  return null
}

export function summarizeAiPlan(plan: AiPlanFields): AiPlanSummary {
  const summary: AiPlanSummary = { stages: plan.stages.length, tasks: 0, subtasks: 0 }
  const countSubtasks = (nodes: AiPlanSubtaskInput[] | undefined) => {
    for (const node of nodes ?? []) {
      summary.subtasks += 1
      countSubtasks(node.subtasks)
    }
  }
  for (const stage of plan.stages) {
    summary.tasks += stage.tasks.length
    for (const task of stage.tasks) countSubtasks(task.subtasks)
  }
  return summary
}

/** All IDs already present in the document, including nested subtasks. */
export function collectProjectIds(projects: readonly Project[]): Set<string> {
  const ids = new Set<string>()
  const addSubtasks = (nodes: readonly Subtask[]) => {
    for (const node of nodes) {
      ids.add(node.id)
      addSubtasks(node.children ?? [])
    }
  }
  for (const project of projects) {
    ids.add(project.id)
    for (const stage of project.stages) {
      ids.add(stage.id)
      for (const task of stage.tasks) {
        ids.add(task.id)
        addSubtasks(task.subtasks)
      }
    }
  }
  return ids
}

function buildSubtasks(
  nodes: readonly AiPlanSubtaskInput[] | undefined,
  nextId: () => string,
): Subtask[] {
  return (nodes ?? []).map(node => {
    const children = buildSubtasks(node.subtasks, nextId)
    return {
      id: nextId(),
      title: node.title.trim(),
      done: false,
      ...(children.length ? { children } : {}),
    }
  })
}

/**
 * Builds one complete project tree with client-generated IDs. This function is
 * pure: it never mutates the plan or the existing document, and all business
 * validation runs before any ID is returned.
 */
export function buildPlanProject(plan: AiPlanFields, options: PlanBuildOptions = {}): PlanBuildResult {
  const issue = validateAiPlan(plan)
  if (issue) return { ok: false, error: issue }

  const used = new Set(options.existingIds ?? [])
  const factory = options.idFactory ?? uid
  let fallback = 0
  const nextId = (): string => {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const raw = factory()
      const id = typeof raw === 'string' && raw.trim()
        ? raw.trim()
        : `plan-${Date.now().toString(36)}-${fallback++}`
      if (!used.has(id)) {
        used.add(id)
        return id
      }
    }
    throw new Error('无法生成唯一 ID')
  }

  const stages: Stage[] = plan.stages.map(input => {
    const tasks: Task[] = input.tasks.map(taskInput => {
      const base = emptyTask()
      return {
        ...base,
        id: nextId(),
        title: taskInput.title.trim(),
        description: '',
        status: 'todo',
        priority: taskInput.priority ?? 'medium',
        startDate: plan.startDate,
        dueDate: taskInput.dueDate ?? '',
        estimatedHours: taskInput.estimatedHours ?? base.estimatedHours,
        subtasks: buildSubtasks(taskInput.subtasks, nextId),
      }
    })
    return {
      id: nextId(),
      title: input.title.trim(),
      description: 'AI 生成的项目阶段',
      startDate: plan.startDate,
      endDate: plan.endDate,
      tasks,
    }
  })

  const fields: ProjectFields = {
    title: plan.title.trim(),
    description: '',
    category: '个人项目',
    color: '#6d75df',
    priority: 'medium',
    status: 'active',
    startDate: plan.startDate,
    endDate: plan.endDate,
  }
  const fieldsIssue = validateProjectFields(fields)
  if (fieldsIssue) return { ok: false, error: fieldsIssue }

  for (const stage of stages) {
    const stageIssue = stageDateError(stage.startDate, stage.endDate, plan.startDate, plan.endDate)
    if (stageIssue) return { ok: false, error: stageIssue }
    for (const task of stage.tasks) {
      const taskIssue = taskTimeError(task, {
        projectStart: plan.startDate,
        projectEnd: plan.endDate,
        stageStart: stage.startDate,
        stageEnd: stage.endDate,
      })
      if (taskIssue) return { ok: false, error: taskIssue }
    }
  }

  const project: Project = {
    id: nextId(),
    ...fields,
    stages,
  }
  return { ok: true, project, summary: summarizeAiPlan(plan) }
}
