import type { Priority, ProjectStatus, Status } from '../../../types'
import { isDateString, isDateTimeLocal } from '../../../date'

export const AI_ACTION_TYPES = [
  'task.create',
  'task.update',
  'task.delete',
  'checkin_task.create',
  'checkin_task.update',
  'checkin_task.delete',
  'project.create',
  'project.update',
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
  checkinTaskId?: string
  checkinTaskTitle?: string
}

export interface AiScheduleWindow {
  start: string
  end: string
}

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
  endDate?: string
  dueDate?: string
  priority?: Priority
  status?: Status | ProjectStatus
  date?: string
  windows?: AiScheduleWindow[]
  availableStart?: string
  availableEnd?: string
  blocks?: AiScheduleBlock[]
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
  'checkinTaskId', 'checkinTaskTitle',
])
const CHANGE_KEYS = new Set([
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
    if (!['date', 'windows', 'availableStart', 'availableEnd', 'blocks'].includes(key)) {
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
  if (rawBlocks.length > SCHEDULE_MAX_BLOCKS) throw new Error(`一次最多排期 ${SCHEDULE_MAX_BLOCKS} 个时间块`)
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
    if (start.slice(0, 10) !== date || end.slice(0, 10) !== date) {
      throw new Error('排期时间必须位于计划日期')
    }
    blocks.push({ projectId, stageId, taskId, start, end })
  }
  return { date, windows, blocks }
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
      'task.delete': ['taskId', 'taskTitle', 'projectId', 'projectTitle', 'stageId', 'stageTitle'],
      'checkin_task.create': [],
      'checkin_task.update': ['checkinTaskId', 'checkinTaskTitle'],
      'checkin_task.delete': ['checkinTaskId', 'checkinTaskTitle'],
      'project.create': [],
      'project.update': ['projectId', 'projectTitle'],
      'schedule.plan': [],
    }
    const changeAllowed: Record<AiActionType, readonly string[]> = {
      'task.create': ['title', 'startDate', 'dueDate', 'priority', 'status'],
      'task.update': ['title', 'startDate', 'dueDate', 'priority', 'status'],
      'task.delete': [],
      'checkin_task.create': ['title', 'description', 'startDate', 'endDate'],
      'checkin_task.update': ['title', 'description', 'startDate', 'endDate'],
      'checkin_task.delete': [],
      'project.create': ['title', 'description', 'category', 'color', 'priority', 'status', 'startDate', 'endDate'],
      'project.update': ['title', 'description', 'category', 'color', 'priority', 'status', 'startDate', 'endDate'],
      'schedule.plan': ['date', 'windows', 'availableStart', 'availableEnd', 'blocks'],
    }
    const target = readTarget(value.target, targetAllowed[type])
    if (['task.update', 'task.delete'].includes(type) && !target.taskId && !target.taskTitle) {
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
