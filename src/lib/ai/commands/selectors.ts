import { inboxId } from '../../inbox'
import type { Priority, Project, Stage, Status, Task } from '../../../types'
import { isDateString } from '../../../date'
import { allTasks, doneCount, progress, stageProgress, taskSlots } from '../../plan'
import { countSubtasks } from '../../checklist'
import { AI_COMMAND_MAX_TAGS, AI_COMMAND_MAX_TAG_TEXT, AI_COMMAND_MAX_TEXT } from './types'

export interface ProjectTaskRef {
  project: Project
  stage: Stage
  task: Task
}

export interface TaskView {
  taskId: string
  title: string
  projectId: string
  projectTitle: string
  stageId: string
  stageTitle: string
  status: Status
  priority: Priority
  startDate: string
  dueDate: string
  estimatedHours: number
  actualHours: number
  tags: string[]
  subtaskTotal: number
  subtaskDone: number
}

export interface ProjectListView {
  projectId: string
  title: string
  status: Project['status']
  priority: Priority
  startDate: string
  endDate: string
  category: string
  progress: number
  totalTasks: number
  doneTasks: number
}

export interface StageView {
  stageId: string
  title: string
  startDate: string
  endDate: string
  progress: number
  totalTasks: number
  doneTasks: number
}

export interface ProjectDetailView extends ProjectListView {
  stages: StageView[]
}

export interface DailyPlanEntry extends TaskView {
  plannedStart: string
  plannedEnd: string
  durationMinutes: number
}

const PRIORITY_RANK: Record<Priority, number> = { high: 0, medium: 1, low: 2 }

/** Work projects only; system/meta and templates are never exposed to commands. */
export function readProjects(context: { projects: readonly Project[] }, includeArchived: boolean): Project[] {
  return context.projects.filter(project => Boolean(project)
    && !project.isSystem
    && !project.isTemplate
    && (includeArchived || project.status !== 'archived'))
}

// The inbox contributes work and busy intervals but is never a project in rankings.
export function taskSources(context: { projects: readonly Project[] }, includeArchived = false) {
  return [...readProjects(context, includeArchived), ...context.projects.filter(p =>
    p.id === inboxId && p.isSystem && !p.isTemplate && (includeArchived || p.status !== 'archived'))]
}

export function projectTaskRefs(projects: readonly Project[]): ProjectTaskRef[] {
  const refs: ProjectTaskRef[] = []
  for (const project of projects) {
    for (const stage of project.stages) {
      for (const task of stage.tasks) refs.push({ project, stage, task })
    }
  }
  return refs
}

/** User content is untrusted text: collapse whitespace and hard-truncate. */
export function clipText(value: unknown, max = AI_COMMAND_MAX_TEXT): string {
  if (typeof value !== 'string') return ''
  const text = value.replace(/\s+/g, ' ').trim()
  return text.length > max ? text.slice(0, max) : text
}

export function clipTags(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const tags: string[] = []
  for (const item of value) {
    const tag = clipText(item, AI_COMMAND_MAX_TAG_TEXT)
    if (tag && !tags.includes(tag)) tags.push(tag)
    if (tags.length >= AI_COMMAND_MAX_TAGS) break
  }
  return tags
}

function nonNegative(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.round(value * 1000) / 1000
    : 0
}

export function taskDate(value: unknown): string {
  if (typeof value !== 'string') return ''
  const date = value.slice(0, 10)
  return isDateString(date) ? date : ''
}

export function taskView(ref: ProjectTaskRef): TaskView {
  const subtasks = countSubtasks(ref.task.subtasks ?? [])
  return {
    taskId: clipText(ref.task.id, 80),
    title: clipText(ref.task.title),
    projectId: clipText(ref.project.id, 80),
    projectTitle: clipText(ref.project.title),
    stageId: clipText(ref.stage.id, 80),
    stageTitle: clipText(ref.stage.title),
    status: ref.task.status,
    priority: ref.task.priority,
    startDate: taskDate(ref.task.startDate),
    dueDate: taskDate(ref.task.dueDate),
    estimatedHours: nonNegative(ref.task.estimatedHours),
    actualHours: nonNegative(ref.task.actualHours),
    tags: clipTags(ref.task.tags),
    subtaskTotal: subtasks.total,
    subtaskDone: subtasks.done,
  }
}

export function projectListView(project: Project): ProjectListView {
  return {
    projectId: clipText(project.id, 80),
    title: clipText(project.title),
    status: project.status,
    priority: project.priority,
    startDate: taskDate(project.startDate),
    endDate: taskDate(project.endDate),
    category: clipText(project.category, 40),
    progress: progress(project),
    totalTasks: allTasks(project).length,
    doneTasks: doneCount(project),
  }
}

export function projectDetailView(project: Project): ProjectDetailView {
  return {
    ...projectListView(project),
    stages: project.stages.map(stage => ({
      stageId: clipText(stage.id, 80),
      title: clipText(stage.title),
      startDate: taskDate(stage.startDate),
      endDate: taskDate(stage.endDate),
      progress: stageProgress(stage),
      totalTasks: stage.tasks.length,
      doneTasks: stage.tasks.filter(task => task.status === 'done').length,
    })),
  }
}

export function compareTaskViews(a: TaskView, b: TaskView): number {
  const aDue = a.dueDate || '9999-12-31'
  const bDue = b.dueDate || '9999-12-31'
  return aDue.localeCompare(bDue)
    || PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]
    || a.title.localeCompare(b.title, 'zh-CN')
}

/**
 * Identical to SchedulePage's interval rule: local-date-time strings parsed by
 * the browser's local timezone; invalid or inverted ranges count as unplanned.
 */
export function taskIntervals(task: Task): { start: number; end: number }[] {
  const result: { start: number; end: number }[] = []
  for (const slot of taskSlots(task)) {
    const start = new Date(slot.start).getTime()
    const end = new Date(slot.end).getTime()
    if (Number.isFinite(start) && Number.isFinite(end) && end > start) result.push({ start, end })
  }
  return result
}

export function taskInterval(task: Task): { start: number; end: number } | null {
  return taskIntervals(task)[0] ?? null
}

/** Identical to SchedulePage's local-day bounds; never UTC date truncation. */
export function localDayBounds(date: string): { start: number; end: number } {
  const start = new Date(`${date}T00:00:00`).getTime()
  return { start, end: start + 86_400_000 }
}

export function dailyPlanEntry(ref: ProjectTaskRef, interval: { start: number; end: number }): DailyPlanEntry {
  return {
    ...taskView(ref),
    plannedStart: clipText(ref.task.plannedStart, 32),
    plannedEnd: clipText(ref.task.plannedEnd, 32),
    durationMinutes: Math.max(0, Math.round((interval.end - interval.start) / 60_000)),
  }
}

export function compareDailyPlanEntries(a: DailyPlanEntry, b: DailyPlanEntry): number {
  return a.plannedStart.localeCompare(b.plannedStart) || compareTaskViews(a, b)
}
