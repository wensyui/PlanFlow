import { inboxId } from './inbox'
import type { PlannedSlot, Priority, Project, ProjectStatus, QuadrantLevel, Stage, Status, Task } from '../types'
import { dateToDayNumber, formatMonthDay, localDateString } from '../date'
import { valuesEqual } from '../stableJson'

export const uid = () => Math.random().toString(36).slice(2, 10)
export const fmt = formatMonthDay

export const statusLabel: Record<Status, string> = { todo: '待开始', doing: '进行中', done: '已完成', paused: '已暂停' }
export const priorityLabel: Record<Priority, string> = { high: '高优先级', medium: '中优先级', low: '低优先级' }
export const projectStatusLabel: Record<ProjectStatus, string> = { todo: '未开始', active: '进行中', paused: '已暂停', done: '已完成', archived: '已归档' }

export const allTasks = (project: Project) => project.stages.flatMap(stage => stage.tasks)
export const doneCount = (project: Project) => allTasks(project).filter(task => task.status === 'done').length
export const progress = (project: Project) => allTasks(project).length ? Math.round(doneCount(project) / allTasks(project).length * 100) : 0
export const stageProgress = (stage: Stage) => stage.tasks.length ? Math.round(stage.tasks.filter(task => task.status === 'done').length / stage.tasks.length * 100) : 0

export function taskSlots(task: Pick<Task, 'plannedStart' | 'plannedEnd' | 'plannedSlots'>): PlannedSlot[] {
  if (task.plannedSlots?.length) return task.plannedSlots
  return task.plannedStart && task.plannedEnd ? [{ start: task.plannedStart, end: task.plannedEnd }] : []
}

export function samePlannedSlot(a: PlannedSlot, b: PlannedSlot): boolean {
  return a.start === b.start && a.end === b.end
}

/**
 * plannedSlots is the authoritative schedule. plannedStart/plannedEnd stay as
 * a legacy projection of the first slot so older readers and the task time
 * validator keep working.
 */
export function withTaskSlots(task: Task, slots: PlannedSlot[]): Task {
  const next = { ...task }
  const normalized = slots.map(slot => ({ start: slot.start, end: slot.end }))
  if (!normalized.length) {
    delete next.plannedStart
    delete next.plannedEnd
    delete next.plannedSlots
    return next
  }
  next.plannedStart = normalized[0].start
  next.plannedEnd = normalized[0].end
  if (normalized.length > 1) next.plannedSlots = normalized
  else delete next.plannedSlots
  return next
}

export function addTaskSlot(task: Task, start: string, end: string): Task {
  return withTaskSlots(task, [...taskSlots(task), { start, end }])
}

export function replaceTaskSlot(task: Task, slot: PlannedSlot, start: string, end: string): Task {
  let found = false
  const slots = taskSlots(task).map(item => {
    if (found || !samePlannedSlot(item, slot)) return item
    found = true
    return { start, end }
  })
  return found ? withTaskSlots(task, slots) : task
}

export function removeTaskSlot(task: Task, slot: PlannedSlot): Task {
  let found = false
  const slots = taskSlots(task).filter(item => {
    if (found || !samePlannedSlot(item, slot)) return true
    found = true
    return false
  })
  return found ? withTaskSlots(task, slots) : task
}

export interface TodayFocusEntry {
  project: Project
  stage: Stage
  task: Task
  slot: PlannedSlot
}

function clockKey(today: string, minutes: number): string {
  const value = Math.max(0, Math.min(1439, Math.round(minutes)))
  return `${today}T${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`
}

/** Current slot spans are matched against now; next only considers today's later slots. */
export function pickTodayFocus(
  projects: readonly Project[],
  today: string,
  nowMinutes: number,
): { current: TodayFocusEntry | null; next: TodayFocusEntry | null } {
  const now = clockKey(today, nowMinutes)
  const current: TodayFocusEntry[] = []
  const next: TodayFocusEntry[] = []
  for (const project of projects) {
    if (!project || (project.isSystem && project.id !== inboxId) || project.isTemplate || project.status === 'archived') continue
    for (const stage of project.stages) {
      for (const task of stage.tasks) {
        if (task.status === 'done') continue
        for (const slot of taskSlots(task)) {
          if (!slot.start || !slot.end) continue
          if (slot.start <= now && now < slot.end) current.push({ project, stage, task, slot })
          else if (slot.start.slice(0, 10) === today && slot.start > now) next.push({ project, stage, task, slot })
        }
      }
    }
  }
  const rank = (a: TodayFocusEntry, b: TodayFocusEntry) => a.slot.start.localeCompare(b.slot.start)
    || a.slot.end.localeCompare(b.slot.end)
    || a.project.title.localeCompare(b.project.title)
    || a.task.title.localeCompare(b.task.title)
  current.sort(rank)
  next.sort(rank)
  return { current: current[0] ?? null, next: next[0] ?? null }
}

export function todayWidgetSnapshot(projects: readonly Project[], day: string, linkTasks = false) {
  const slots = projects.flatMap(p => {
    if ((p.isSystem && p.id !== inboxId) || p.isTemplate || p.status === 'archived') return []
    return p.stages.flatMap(s => s.tasks.flatMap(t => t.status === 'done' ? [] :
      taskSlots(t).filter(({start,end})=>start < day+'T24:00' && end > day+'T00:00' && end > start)
        .map(({start,end})=>({start,end,project:p.title,title:t.title,task:t.id}))))
  })
  slots.sort((a,b)=>a.start.localeCompare(b.start) || a.end.localeCompare(b.end)
    || a.project.localeCompare(b.project) || a.title.localeCompare(b.title))
  const time = (v:string) => (v.slice(0,10)===day?'':v.slice(5,10)+' ')+v.slice(11,16)
  return {day,slots:slots.map(({start,end,title,task})=>({
    ...(linkTasks?{task}:{}),
    start,end,title:title.slice(0,100),range:time(start)+'–'+time(end),
  }))}
}

export const emptyTask = (): Task => ({
  id: uid(), title: '', description: '', status: 'todo', priority: 'medium',
  startDate: localDateString(), dueDate: '', estimatedHours: 2, completionCriteria: '',
  steps: [], cautions: [], subtasks: [], notes: [], resources: [],
})

export function projectStats(list: Project[]) {
  const visible = list.filter(project => !project.isSystem)
  return {
    projects: visible.length,
    stages: visible.reduce((count, project) => count + project.stages.length, 0),
    tasks: visible.reduce((count, project) => count + project.stages.reduce((sum, stage) => sum + stage.tasks.length, 0), 0),
  }
}

export function greetingForHour(hour: number): string {
  if (hour < 5) return '夜深了'
  if (hour < 12) return '早上好'
  if (hour < 18) return '下午好'
  return '晚上好'
}

/** Only explicit web/mail links are clickable; local paths stay as plain text. */
export function safeResourceHref(url: string): string | null {
  const value = url.trim()
  return /^(https?:\/\/|mailto:)/i.test(value) ? value : null
}

function withoutEntityIds(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutEntityIds)
  if (value && typeof value === 'object') {
    const result: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (key === 'id' || key === 'isDemo' || key === 'isTemplate' || key === 'isSystem' || key === 'pinned') continue
      result[key] = withoutEntityIds(item)
    }
    return result
  }
  return value
}

export function templateContentEqual(a: Project, b: Project): boolean {
  return valuesEqual(withoutEntityIds(a), withoutEntityIds(b))
}


export interface DateBounds { projectStart?: string; projectEnd?: string; stageStart?: string; stageEnd?: string }

function outsideRange(value: string, min: string | undefined, max: string | undefined, label: string): string | null {
  if (min && value < min) return `${label}不得早于范围开始日期 ${min}`
  if (max && value > max) return `${label}不得晚于范围结束日期 ${max}`
  return null
}

/** Task date/time pairs must be coherent before saving. Date-only fields may share a day. */
export function taskTimeError(task: {
  startDate: string
  dueDate: string
  plannedStart?: string
  plannedEnd?: string
  plannedSlots?: PlannedSlot[]
}, bounds?: DateBounds): string | null {
  if (task.startDate && task.dueDate && task.startDate > task.dueDate) return '开始日期不能晚于截止日期'
  const slots = taskSlots(task)
  const hasStart = Boolean(task.plannedStart)
  const hasEnd = Boolean(task.plannedEnd)
  if (!slots.length && hasStart !== hasEnd) return '计划开始和计划结束必须同时填写，或同时留空'
  for (const slot of slots) {
    if (!slot.start || !slot.end) return '计划开始和计划结束必须同时填写，或同时留空'
    if (slot.start >= slot.end) return '计划结束时间必须晚于计划开始时间'
  }
  if (bounds) {
    for (const [value, label] of [[task.startDate, '任务开始日期'], [task.dueDate, '任务截止日期']] as const) {
      if (!value) continue
      const projectIssue = outsideRange(value, bounds.projectStart, bounds.projectEnd, `${label}（项目范围）`)
      if (projectIssue) return projectIssue
      const stageIssue = outsideRange(value, bounds.stageStart, bounds.stageEnd, `${label}（阶段范围）`)
      if (stageIssue) return stageIssue
    }
    for (const slot of slots) {
      const date = slot.start.slice(0, 10)
      const projectIssue = outsideRange(date, bounds.projectStart, bounds.projectEnd, '计划开始日期（项目范围）')
      if (projectIssue) return projectIssue
      const stageIssue = outsideRange(date, bounds.stageStart, bounds.stageEnd, '计划开始日期（阶段范围）')
      if (stageIssue) return stageIssue
      const endDate = slot.end.slice(0, 10)
      const endProjectIssue = outsideRange(endDate, bounds.projectStart, bounds.projectEnd, '计划结束日期（项目范围）')
      if (endProjectIssue) return endProjectIssue
      const endStageIssue = outsideRange(endDate, bounds.stageStart, bounds.stageEnd, '计划结束日期（阶段范围）')
      if (endStageIssue) return endStageIssue
    }
  }
  return null
}

export function dateRangeError(startDate: string, endDate: string): string | null {
  return startDate && endDate && endDate < startDate ? '结束日期不能早于开始日期' : null
}

export function intervalError(start: string, end: string): string | null {
  if (!start || !end) return '开始时间和结束时间都必须填写'
  return end <= start ? '结束时间必须晚于开始时间' : null
}

export type QuadrantKey = 'q1' | 'q2' | 'q3' | 'q4'

export const quadrantLabels: Record<QuadrantKey, { title: string; hint: string }> = {
  q1: { title: '重要且紧急', hint: '立即处理' },
  q2: { title: '重要不紧急', hint: '安排长期投入' },
  q3: { title: '紧急不重要', hint: '尽快处理或委托' },
  q4: { title: '不重要不紧急', hint: '有空再做' },
}

/**
 * Explicit importance/urgency wins. Otherwise: medium/high priority is important;
 * high priority or a deadline within 3 days is urgent. This is the single default
 * used by both the task form and the quadrant board.
 */
export function effectiveQuadrant(task: Task, today: string = localDateString()): QuadrantKey {
  const importance: QuadrantLevel = task.importance ?? (task.priority === 'low' ? 'low' : 'high')
  const todayDay = dateToDayNumber(today)
  const dueDay = task.dueDate ? dateToDayNumber(task.dueDate) : null
  const dueSoon = todayDay !== null && dueDay !== null && dueDay <= todayDay + 3
  const urgency: QuadrantLevel = task.urgency ?? (task.priority === 'high' || dueSoon ? 'high' : 'low')
  if (importance === 'high' && urgency === 'high') return 'q1'
  if (importance === 'high') return 'q2'
  if (urgency === 'high') return 'q3'
  return 'q4'
}
