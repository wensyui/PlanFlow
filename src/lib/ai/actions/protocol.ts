import type { Priority, ProjectStatus, Status } from '../../../types'
import { dateToDayNumber, isDateString, isDateTimeLocal } from '../../../date'

export const AI_ACTION_TYPES = [
  'task.create',
  'task.update',
  'task.delete',
  'task.transfer',
  'important_day.create', 'important_day.update', 'important_day.delete',
  'checkin_task.create',
  'checkin_task.update',
  'checkin_task.delete',
  'project.create',
  'project.update',
  'plan.create',
  'schedule.plan',
] as const

export type AiActionType = typeof AI_ACTION_TYPES[number]

export interface AiActionTarget {
  taskId?: string
  taskTitle?: string
  projectId?: string
  projectTitle?: string
  stageId?: string
  stageTitle?: string
  dayTitle?: string
  checkinTaskId?: string
  checkinTaskTitle?: string
}

export interface AiScheduleWindow {
  start: string
  end: string
}

export interface AiPlanSubtaskInput {
  title: string
  subtasks?: AiPlanSubtaskInput[]
}

export interface AiPlanTaskInput {
  title: string
  dueDate?: string
  priority?: Priority
  estimatedHours?: number
  subtasks?: AiPlanSubtaskInput[]
}

export interface AiPlanStageInput {
  title: string
  tasks: AiPlanTaskInput[]
}

/** Normalized plan.create input; dates are always YYYY-MM-DD or empty. */
export interface AiPlanFields {
  title: string
  startDate: string
  endDate: string
  stages: AiPlanStageInput[]
}

export const AI_PLAN_MAX_STAGES = 8
export const AI_PLAN_MAX_TASKS = 60
export const AI_PLAN_MAX_TASKS_PER_STAGE = 30
export const AI_PLAN_MAX_SUBTASKS = 120
export const AI_PLAN_MAX_SUBTASK_DEPTH = 3
export const AI_PLAN_MAX_SUBTASK_CHILDREN = 20
export const AI_PLAN_MAX_HOURS = 1_000

export interface AiScheduleBlock {
  projectId: string
  stageId: string
  taskId: string
  start: string
  end: string
}

export interface AiActionChanges {
  title?: string
  description?: string
  category?: string
  color?: string
  startDate?: string
  mode?: 'auto'|'countdown'|'countup'
  repeat?: 'none'|'weekly'|'monthly'|'yearly'|'lunar'
  showOnHome?: boolean
  showOnCalendar?: boolean
  reminderEnabled?: boolean
  reminderTime?: string
  endDate?: string
  dueDate?: string
  priority?: Priority
  status?: Status | ProjectStatus
  date?: string
  week?: true
  append?: true
  windows?: AiScheduleWindow[]
  availableStart?: string
  availableEnd?: string
  blocks?: AiScheduleBlock[]
  stages?: AiPlanStageInput[]
}

export interface AiActionProposal {
  type: AiActionType
  target: AiActionTarget
  changes: AiActionChanges
}

export type AiActionFailure = { ok: false; code: string; error: string }
export type AiActionResult<T> = { ok: true; value: T } | AiActionFailure

const TARGET_KEYS = new Set([
  'taskId', 'taskTitle', 'projectId', 'projectTitle', 'stageId', 'stageTitle',
  'dayTitle', 'checkinTaskId', 'checkinTaskTitle',
])
const CHANGE_KEYS = new Set([
  'reminderTime', 'reminderEnabled',
  'title', 'description', 'category', 'color', 'startDate', 'endDate',
  'dueDate', 'priority', 'status',
  'date', 'windows', 'availableStart', 'availableEnd', 'blocks',
])
const PRIORITIES: readonly Priority[] = ['high', 'medium', 'low']
const TASK_STATUSES: readonly Status[] = ['todo', 'doing', 'done', 'paused']
const PROJECT_STATUSES: readonly ProjectStatus[] = ['todo', 'active', 'paused', 'done', 'archived']
const SCHEDULE_MAX_BLOCKS = 20
export const AI_SCHEDULE_MAX_BLOCKS = SCHEDULE_MAX_BLOCKS

function fail(error: string, code = 'invalid_proposal'): AiActionFailure {
  return { ok: false, code, error }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function readText(record: Record<string, unknown>, key: string, max = 200): string | undefined {
  const value = record[key]
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') throw new Error(`${key} 格式无效`)
  const text = value.trim()
  if (text.length > max) throw new Error(`${key} 不能超过 ${max} 字符`)
  return text
}

function normalizeDate(value: unknown, today: string): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') throw new Error('日期格式无效')
  const text = value.trim()
  if (!text) return ''
  if (isDateString(text)) return text
  const slash = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/.exec(text)
  if (slash) {
    const candidate = `${slash[1]}-${slash[2].padStart(2, '0')}-${slash[3].padStart(2, '0')}`
    if (isDateString(candidate)) return candidate
  }
  const monthDay = /^(\d{1,2})[/月](\d{1,2})日?$/.exec(text)
  if (monthDay) {
    const year = today.slice(0, 4)
    const candidate = `${year}-${monthDay[1].padStart(2, '0')}-${monthDay[2].padStart(2, '0')}`
    if (isDateString(candidate)) return candidate
  }
  throw new Error(`日期「${String(text).slice(0, 20)}」不明确或格式无效，请使用 YYYY-MM-DD`)
}

function readTarget(value: unknown, allowed: readonly string[]): AiActionTarget {
  if (value === undefined || value === null) return {}
  if (!isPlainObject(value)) throw new Error('target 必须是对象')
  for (const key of Object.keys(value)) {
    if (!TARGET_KEYS.has(key)) throw new Error(`target 包含不允许的字段：${key.slice(0, 30)}`)
    if (!allowed.includes(key)) throw new Error(`target.${key} 不适用于该操作`)
  }
  const target: AiActionTarget = {}
  for (const key of allowed) {
    if (!TARGET_KEYS.has(key)) continue
    const text = readText(value, key, 200)
    if (text) (target as Record<string, string>)[key] = text
  }
  return target
}

function readScheduleChanges(value: unknown): AiActionChanges {
  if (!isPlainObject(value)) throw new Error('changes 必须是对象')
  for (const key of Object.keys(value)) {
    if (!['week', 'append', 'date', 'windows', 'availableStart', 'availableEnd', 'blocks'].includes(key)) {
      throw new Error(`changes 包含不允许的字段：${key.slice(0, 30)}`)
    }
  }
  const date = readText(value, 'date', 10)
  if (!date || !isDateString(date)) throw new Error('计划日期格式无效')
  const clock = /^([01]\d|2[0-3]):[0-5]\d$/
  let windows: { start: string; end: string }[] = []
  if (value.windows !== undefined) {
    if (!Array.isArray(value.windows) || value.windows.length === 0) throw new Error('可用时间窗口不能为空')
    if (value.windows.length > 8) throw new Error('一次最多提供 8 个可用时间窗口')
    for (const rawWindow of value.windows) {
      if (!isPlainObject(rawWindow)) throw new Error('可用时间窗口格式无效')
      for (const key of Object.keys(rawWindow)) {
        if (!['start', 'end'].includes(key)) throw new Error(`可用时间窗口包含不允许的字段：${key.slice(0, 30)}`)
      }
      const start = readText(rawWindow, 'start', 5)
      const end = readText(rawWindow, 'end', 5)
      if (!start || !clock.test(start) || !end || !clock.test(end)) throw new Error('可用时间格式无效，请使用 HH:mm')
      if (start >= end) throw new Error('可用窗口结束时间必须晚于开始时间')
      windows.push({ start, end })
    }
  } else {
    const availableStart = readText(value, 'availableStart', 5)
    const availableEnd = readText(value, 'availableEnd', 5)
    if (!availableStart || !clock.test(availableStart) || !availableEnd || !clock.test(availableEnd)) {
      throw new Error('可用时间格式无效，请使用 HH:mm')
    }
    if (availableStart >= availableEnd) throw new Error('可用结束时间必须晚于开始时间')
    windows = [{ start: availableStart, end: availableEnd }]
  }
  const rawBlocks = value.blocks
  if (!Array.isArray(rawBlocks) || rawBlocks.length === 0) throw new Error('排期任务不能为空')
  const limit = value.week === true ? 84 : SCHEDULE_MAX_BLOCKS
  if (rawBlocks.length > limit) throw new Error(`一次最多排期 ${limit} 个时间块`)
  const blocks: AiScheduleBlock[] = []
  for (const raw of rawBlocks) {
    if (!isPlainObject(raw)) throw new Error('排期时间块格式无效')
    for (const key of Object.keys(raw)) {
      if (!['projectId', 'stageId', 'taskId', 'start', 'end'].includes(key)) {
        throw new Error(`排期时间块包含不允许的字段：${key.slice(0, 30)}`)
      }
    }
    const projectId = readText(raw, 'projectId', 80)
    const stageId = readText(raw, 'stageId', 80)
    const taskId = readText(raw, 'taskId', 80)
    const start = readText(raw, 'start', 16)
    const end = readText(raw, 'end', 16)
    if (!projectId || !stageId || !taskId) throw new Error('排期任务缺少项目、阶段或任务 ID')
    if (!start || !end || !isDateTimeLocal(start) || !isDateTimeLocal(end)) {
      throw new Error('排期开始或结束时间格式无效')
    }
    if (start >= end) throw new Error('结束时间必须晚于开始时间')
    const delta = dateToDayNumber(start.slice(0,10))! - dateToDayNumber(date)!
    if (delta < 0 || delta > (value.week === true ? 6 : 0) || end.slice(0,10) !== start.slice(0,10)) {
      throw new Error('排期时间必须位于计划日期')
    }
    blocks.push({ projectId, stageId, taskId, start, end })
  }
  if (value.append !== undefined && value.append !== true) throw new Error('追加排程标记无效')
  if (value.week !== undefined && value.week !== true) throw new Error('周排程标记无效')
  return { date, windows, blocks, ...(value.week ? {week:true as const} : {}), ...(value.append ? { append: true as const } : {}) }
}

interface PlanCounters {
  tasks: number
  subtasks: number
}

function readPlanSubtask(
  value: unknown,
  depth: number,
  counters: PlanCounters,
): AiPlanSubtaskInput {
  if (depth > AI_PLAN_MAX_SUBTASK_DEPTH) {
    throw new Error(`子任务最多 ${AI_PLAN_MAX_SUBTASK_DEPTH} 层`)
  }
  if (!isPlainObject(value)) throw new Error('子任务格式无效')
  for (const key of Object.keys(value)) {
    if (!['title', 'subtasks'].includes(key)) throw new Error(`子任务包含不允许的字段：${key.slice(0, 30)}`)
  }
  const title = readText(value, 'title')
  if (!title) throw new Error('子任务标题不能为空')
  counters.subtasks += 1
  if (counters.subtasks > AI_PLAN_MAX_SUBTASKS) {
    throw new Error(`一次最多创建 ${AI_PLAN_MAX_SUBTASKS} 个子任务`)
  }
  const subtasks: AiPlanSubtaskInput[] = []
  if (value.subtasks !== undefined) {
    if (!Array.isArray(value.subtasks)) throw new Error('子任务列表格式无效')
    if (value.subtasks.length > AI_PLAN_MAX_SUBTASK_CHILDREN) {
      throw new Error(`每个子任务最多包含 ${AI_PLAN_MAX_SUBTASK_CHILDREN} 个下级子任务`)
    }
    for (const raw of value.subtasks) subtasks.push(readPlanSubtask(raw, depth + 1, counters))
  }
  return { title, ...(subtasks.length ? { subtasks } : {}) }
}

function readPlanTask(value: unknown, counters: PlanCounters, today: string): AiPlanTaskInput {
  if (!isPlainObject(value)) throw new Error('任务格式无效')
  for (const key of Object.keys(value)) {
    if (!['title', 'dueDate', 'priority', 'estimatedHours', 'subtasks'].includes(key)) {
      throw new Error(`计划任务包含不允许的字段：${key.slice(0, 30)}`)
    }
  }
  const title = readText(value, 'title')
  if (!title) throw new Error('任务标题不能为空')
  const dueDate = value.dueDate !== undefined ? (normalizeDate(value.dueDate, today) ?? '') : ''
  const priorityRaw = readText(value, 'priority', 10)
  if (priorityRaw !== undefined && !PRIORITIES.includes(priorityRaw as Priority)) throw new Error('优先级无效')
  let estimatedHours: number | undefined
  if (value.estimatedHours !== undefined && value.estimatedHours !== null) {
    if (typeof value.estimatedHours !== 'number' || !Number.isFinite(value.estimatedHours)) {
      throw new Error('预计耗时必须是数字')
    }
    if (value.estimatedHours < 0 || value.estimatedHours > AI_PLAN_MAX_HOURS) {
      throw new Error(`预计耗时必须在 0-${AI_PLAN_MAX_HOURS} 小时之间`)
    }
    estimatedHours = value.estimatedHours
  }
  const subtasks: AiPlanSubtaskInput[] = []
  if (value.subtasks !== undefined) {
    if (!Array.isArray(value.subtasks)) throw new Error('子任务列表格式无效')
    if (value.subtasks.length > AI_PLAN_MAX_SUBTASK_CHILDREN) {
      throw new Error(`每个任务最多包含 ${AI_PLAN_MAX_SUBTASK_CHILDREN} 个一级子任务`)
    }
    for (const raw of value.subtasks) subtasks.push(readPlanSubtask(raw, 1, counters))
  }
  return {
    title,
    ...(dueDate ? { dueDate } : {}),
    ...(priorityRaw ? { priority: priorityRaw as Priority } : {}),
    ...(estimatedHours !== undefined ? { estimatedHours } : {}),
    ...(subtasks.length ? { subtasks } : {}),
  }
}

function readPlanChanges(value: unknown, today: string): AiActionChanges {
  if (!isPlainObject(value)) throw new Error('changes 必须是对象')
  for (const key of Object.keys(value)) {
    if (!['title', 'startDate', 'endDate', 'stages'].includes(key)) {
      throw new Error(`changes 包含不允许的字段：${key.slice(0, 30)}`)
    }
  }
  const title = readText(value, 'title')
  if (!title) throw new Error('项目标题不能为空')
  const startDate = normalizeDate(value.startDate, today)
  if (!startDate) throw new Error('项目开始日期不能为空')
  const endDate = value.endDate !== undefined ? (normalizeDate(value.endDate, today) ?? '') : ''
  if (endDate && endDate < startDate) throw new Error('项目结束日期不能早于开始日期')
  if (!Array.isArray(value.stages) || value.stages.length === 0) {
    throw new Error('计划至少需要一个阶段')
  }
  if (value.stages.length > AI_PLAN_MAX_STAGES) {
    throw new Error(`一次最多创建 ${AI_PLAN_MAX_STAGES} 个阶段`)
  }
  const counters: PlanCounters = { tasks: 0, subtasks: 0 }
  const stages: AiPlanStageInput[] = []
  for (const rawStage of value.stages) {
    if (!isPlainObject(rawStage)) throw new Error('阶段格式无效')
    for (const key of Object.keys(rawStage)) {
      if (!['title', 'tasks'].includes(key)) throw new Error(`阶段包含不允许的字段：${key.slice(0, 30)}`)
    }
    const stageTitle = readText(rawStage, 'title')
    if (!stageTitle) throw new Error('阶段标题不能为空')
    if (!Array.isArray(rawStage.tasks) || rawStage.tasks.length === 0) {
      throw new Error(`阶段「${stageTitle}」至少需要一个任务`)
    }
    if (rawStage.tasks.length > AI_PLAN_MAX_TASKS_PER_STAGE) {
      throw new Error(`每个阶段最多 ${AI_PLAN_MAX_TASKS_PER_STAGE} 个任务`)
    }
    counters.tasks += rawStage.tasks.length
    if (counters.tasks > AI_PLAN_MAX_TASKS) {
      throw new Error(`一次最多创建 ${AI_PLAN_MAX_TASKS} 个任务`)
    }
    const tasks: AiPlanTaskInput[] = []
    for (const rawTask of rawStage.tasks) {
      const task = readPlanTask(rawTask, counters, today)
      if (task.dueDate) {
        if (task.dueDate < startDate) throw new Error(`任务「${task.title}」的截止日期不能早于项目开始日期`)
        if (endDate && task.dueDate > endDate) throw new Error(`任务「${task.title}」的截止日期不能晚于项目结束日期`)
      }
      tasks.push(task)
    }
    stages.push({ title: stageTitle, tasks })
  }
  return { title, startDate, endDate, stages }
}

function readChanges(
  value: unknown,
  type: AiActionType,
  today: string,
): AiActionChanges {
  if (type === 'schedule.plan') return readScheduleChanges(value)
  if (!isPlainObject(value)) throw new Error('changes 必须是对象')
  for (const key of Object.keys(value)) {
    if (!CHANGE_KEYS.has(key)) throw new Error(`changes 包含不允许的字段：${key.slice(0, 30)}`)
  }
  const changes: AiActionChanges = {}
  if (value.reminderEnabled !== undefined) {
    if (typeof value.reminderEnabled !== 'boolean') throw new Error('提醒开关必须为布尔值')
    changes.reminderEnabled = value.reminderEnabled
  }
  if (value.reminderTime !== undefined) {
    if (typeof value.reminderTime !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value.reminderTime)) throw new Error('提醒时间须为 HH:mm')
    changes.reminderTime = value.reminderTime
    changes.reminderEnabled ??= true
  }
  const title = readText(value, 'title')
  if (title !== undefined) {
    if (!title) throw new Error('标题不能为空')
    changes.title = title
  }
  const description = readText(value, 'description', 5_000)
  if (description !== undefined) changes.description = description
  const category = readText(value, 'category', 80)
  if (category !== undefined) changes.category = category
  const color = readText(value, 'color', 20)
  if (color !== undefined) changes.color = color

  for (const key of ['startDate', 'endDate', 'dueDate'] as const) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) continue
    const date = normalizeDate(value[key], today)
    if (date !== undefined) changes[key] = date
  }
  const priority = readText(value, 'priority', 10)
  if (priority !== undefined) {
    if (!PRIORITIES.includes(priority as Priority)) throw new Error('优先级无效')
    changes.priority = priority as Priority
  }
  const status = readText(value, 'status', 20)
  if (status !== undefined) {
    const allowed = type.startsWith('project.') ? PROJECT_STATUSES : TASK_STATUSES
    if (!(allowed as readonly string[]).includes(status)) throw new Error('状态无效')
    changes.status = status as Status | ProjectStatus
  }
  return changes
}

/**
 * Shape-only validation shared by the Chat Gateway and the browser. Dates are
 * normalized against the server-provided local date; real target existence and
 * business rules are rechecked against the user's document on the client.
 */
export function parseAiActionProposal(
  value: unknown,
  options: { today?: string } = {},
): AiActionResult<AiActionProposal> {
  if (!isPlainObject(value)) return fail('action 必须是对象')
  for (const key of Object.keys(value)) {
    if (key !== 'type' && key !== 'target' && key !== 'changes') {
      return fail(`action 包含不允许的字段：${key.slice(0, 30)}`)
    }
  }
  if (typeof value.type !== 'string' || !(AI_ACTION_TYPES as readonly string[]).includes(value.type)) {
    return fail('action.type 无效')
  }
  const type = value.type as AiActionType
  const today = options.today && isDateString(options.today) ? options.today : new Date().toISOString().slice(0, 10)
  try {
    const targetAllowed: Record<AiActionType, readonly string[]> = {
      'task.create': ['projectId', 'projectTitle', 'stageId', 'stageTitle'],
      'task.update': ['taskId', 'taskTitle', 'projectId', 'projectTitle', 'stageId', 'stageTitle'],
      'task.transfer': ['taskId','taskTitle','projectId','projectTitle','stageId','stageTitle'],
      'task.delete': ['taskId', 'taskTitle', 'projectId', 'projectTitle', 'stageId', 'stageTitle'],
      'important_day.create': [],
      'important_day.update': ['dayTitle'],
      'important_day.delete': ['dayTitle'],
      'checkin_task.create': [],
      'checkin_task.update': ['checkinTaskId', 'checkinTaskTitle'],
      'checkin_task.delete': ['checkinTaskId', 'checkinTaskTitle'],
      'project.create': [],
      'project.update': ['projectId', 'projectTitle'],
      'plan.create': [],
      'schedule.plan': [],
    }
    const changeAllowed: Record<AiActionType, readonly string[]> = {
      'task.create': ['title', 'startDate', 'dueDate', 'priority', 'status'],
      'task.update': ['title', 'startDate', 'dueDate', 'priority', 'status'],
      'task.delete': [],
      'task.transfer': [],
      'checkin_task.create': ['title', 'description', 'startDate', 'endDate', 'reminderEnabled', 'reminderTime'],
      'checkin_task.update': ['title', 'description', 'startDate', 'endDate', 'reminderEnabled', 'reminderTime'],
      'important_day.create': ['title','date','mode','repeat','showOnHome','showOnCalendar'],
      'important_day.update': ['title','date','mode','repeat','showOnHome','showOnCalendar'],
      'important_day.delete': [],
      'checkin_task.delete': [],
      'project.create': ['title', 'description', 'category', 'color', 'priority', 'status', 'startDate', 'endDate'],
      'project.update': ['title', 'description', 'category', 'color', 'priority', 'status', 'startDate', 'endDate'],
      'plan.create': ['title', 'startDate', 'endDate', 'stages'],
      'schedule.plan': ['week', 'append', 'date', 'windows', 'availableStart', 'availableEnd', 'blocks'],
    }
    const target = readTarget(value.target, targetAllowed[type])
    if (type === 'task.transfer' && (!(target.projectId || target.projectTitle) || !(target.stageId || target.stageTitle))) {
      return fail('请指定转入的项目和阶段')
    }
    if (['task.update', 'task.delete', 'task.transfer'].includes(type) && !target.taskId && !target.taskTitle) {
      return fail('请指定要操作的任务')
    }
    if (['checkin_task.update', 'checkin_task.delete'].includes(type)
      && !target.checkinTaskId && !target.checkinTaskTitle) {
      return fail('请指定要操作的常驻打卡')
    }
    if (type === 'project.update' && !target.projectId && !target.projectTitle) {
      return fail('请指定要操作的项目')
    }
    if (type === 'schedule.plan') {
      const changes = readScheduleChanges(value.changes ?? {})
      return { ok: true, value: { type, target, changes } }
    }
    if (type === 'plan.create') {
      const changes = readPlanChanges(value.changes ?? {}, today)
      return { ok: true, value: { type, target, changes } }
    }
    if (type.startsWith('important_day.')) {
      const raw=value.changes??{}
      if (!isPlainObject(raw)||Object.keys(raw).some(k=>!changeAllowed[type].includes(k))) return fail('重要日字段无效')
      if (type!=='important_day.create'&&!target.dayTitle) return fail('请指定重要日名称')
      const changes:AiActionChanges={}
      if (raw.title!==undefined) {
        const title=readText(raw,'title',100)
        if (!title) return fail('重要日名称不能为空')
        changes.title=title
      }
      if (raw.date!==undefined) {
        if (!isDateString(raw.date)) return fail('重要日日期无效')
        changes.date=raw.date
      }
      if (raw.mode!==undefined) {
        if (raw.mode!=='auto'&&raw.mode!=='countup'&&raw.mode!=='countdown') return fail('计时方式无效')
        changes.mode=raw.mode
      }
      if (raw.repeat!==undefined) {
        if (raw.repeat!=='none'&&raw.repeat!=='weekly'&&raw.repeat!=='monthly'&&raw.repeat!=='yearly'&&raw.repeat!=='lunar') return fail('重复方式无效')
        changes.repeat=raw.repeat
      }
      for (const k of ['showOnHome','showOnCalendar'] as const) {
        if (raw[k]===undefined) continue
        if (typeof raw[k]!=='boolean') return fail('展示开关必须为布尔值')
        changes[k]=raw[k]
      }
      if (type==='important_day.create'&&(!changes.title||!changes.date)) return fail('新建重要日需要名称和日期')
      if (type==='important_day.update'&&!Object.keys(changes).length) return fail('请指定修改内容')
      return {ok:true,value:{type,target,changes}}
    }
    const changes = readChanges(value.changes ?? {}, type, today)
    for (const key of Object.keys(changes)) {
      if (!changeAllowed[type].includes(key)) return fail(`changes.${key} 不适用于该操作`)
    }
    if (type.endsWith('.delete') && Object.keys(changes).length > 0) {
      return fail('删除操作不能包含修改字段')
    }
    if (type === 'task.create' && !changes.title) return fail('创建任务必须包含 title')
    if (type === 'checkin_task.create' && !changes.title) return fail('创建常驻打卡必须包含 title')
    if (type === 'project.create' && !changes.title) return fail('创建项目必须包含 title')
    if (['task.update', 'checkin_task.update', 'project.update'].includes(type) && Object.keys(changes).length === 0) {
      return fail('修改操作必须包含至少一个字段')
    }
    return { ok: true, value: { type, target, changes } }
  } catch (error) {
    return fail(error instanceof Error ? error.message : 'action 参数无效')
  }
}

export interface TaskBatch {
  type: 'task.batch'
  actions: AiActionProposal[]
}

export function parseTaskBatch(value: unknown): TaskBatch | null {
  if (!isPlainObject(value) || value.type !== 'task.batch' || !Array.isArray(value.actions) ||
      value.actions.length < 1 || value.actions.length > 8 || Object.keys(value).length !== 2) return null
  const actions: AiActionProposal[] = []
  const ids = new Set<string>()
  for (const raw of value.actions) {
    const parsed = parseAiActionProposal(raw)
    if (!parsed.ok || parsed.value.type !== 'task.update') return null
    const { target, changes } = parsed.value
    if (!target.projectId || !target.stageId || !target.taskId || ids.has(target.taskId) ||
        Object.keys(target).length !== 3 || (!changes.dueDate && !changes.priority) ||
        Object.keys(changes).some(k => k !== 'dueDate' && k !== 'priority')) return null
    ids.add(target.taskId)
    actions.push(parsed.value)
  }
  return { type: 'task.batch', actions }
}

export interface StagePlan {
  type: 'stage.plan'
  projectId: string
  stageId: string
  tasks: { title: string; dueDate: string; priority: Priority; estimatedHours: number; reason: string }[]
}

export const MAX_STAGE_TASKS = 24

export function parseStagePlan(input: unknown): StagePlan | null {
  if (!isPlainObject(input) || input.type !== 'stage.plan' || Object.keys(input).length !== 4 ||
      typeof input.projectId !== 'string' || !input.projectId || typeof input.stageId !== 'string' || !input.stageId ||
      !Array.isArray(input.tasks) || !input.tasks.length || input.tasks.length > MAX_STAGE_TASKS) return null
  const tasks: StagePlan['tasks'] = []
  for (const row of input.tasks) {
    if (!isPlainObject(row) || Object.keys(row).length !== 5 ||
        typeof row.title !== 'string' || !row.title.trim() || row.title.length > 100 ||
        typeof row.reason !== 'string' || !row.reason.trim() || row.reason.length > 200 ||
        typeof row.dueDate !== 'string' || !isDateString(row.dueDate) ||
        typeof row.estimatedHours !== 'number' || !Number.isFinite(row.estimatedHours) || row.estimatedHours <= 0 || row.estimatedHours > 1000 ||
        (row.priority !== 'low' && row.priority !== 'medium' && row.priority !== 'high')) return null
    tasks.push({ title: row.title.trim(), dueDate: row.dueDate, priority: row.priority, estimatedHours: row.estimatedHours, reason: row.reason.trim() })
  }
  return { type: 'stage.plan', projectId: input.projectId, stageId: input.stageId, tasks }
}
