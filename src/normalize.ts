import { normalizeDays } from './lib/importantDays'
import { normalizeReminders, validTime } from './lib/reminders'
import type { ActivePomodoro, ActiveTimer, CheckinRecord, CheckinSummary, CheckinTask, FocusSession, HourlySummary, OverdueMark, PlanMeta, PomodoroSettings, Priority, Project, QuadrantLevel, Stage, Status, Subtask, Task, TimeEntry, Review, Tombstone } from './types'
import { isDateString, isDateTimeLocal, localDateString } from './date'
import { normalizePomodoroSettings as normalizePomodoroSettingsValue } from './lib/pomodoro'

export interface NormalizeReport {
  changed: boolean
  repaired: number
  dropped: number
  issues: string[]
}

export interface NormalizeResult {
  projects: Project[]
  report: NormalizeReport
}

type Obj = Record<string, unknown>

interface NoteItem {
  id: string
  date: string
  content: string
  updatedAt?: string
}

interface ResourceItem {
  id: string
  title: string
  url: string
}

interface Ctx {
  repaired: number
  dropped: number
  issues: string[]
  usedIds: Set<string>
}

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const PROJECT_KEYS = new Set(['id', 'title', 'description', 'category', 'color', 'priority', 'status', 'startDate', 'endDate', 'stages', 'isDemo', 'pinned', 'notes', 'isTemplate', 'isSystem', 'planflowMeta'])
const STAGE_KEYS = new Set(['id', 'title', 'description', 'startDate', 'endDate', 'tasks'])
const TASK_KEYS = new Set(['id', 'title', 'description', 'status', 'priority', 'startDate', 'dueDate', 'estimatedHours', 'completionCriteria', 'steps', 'cautions', 'subtasks', 'notes', 'resources', 'actualHours', 'manualActualHours', 'focusSeconds', 'tags', 'completedAt', 'importance', 'urgency', 'plannedStart', 'plannedEnd', 'plannedSlots', 'checkinId', 'allowParallel', 'reminderEnabled'])
const SUBTASK_KEYS = new Set(['id', 'title', 'done', 'description', 'children'])
const NOTE_KEYS = new Set(['id', 'date', 'content', 'updatedAt'])
const RESOURCE_KEYS = new Set(['id', 'title', 'url'])

const PRIORITIES: Priority[] = ['high', 'medium', 'low']
const QUADRANT_LEVELS: QuadrantLevel[] = ['high', 'low']
const TASK_STATUSES: Status[] = ['todo', 'doing', 'done', 'paused']
const PROJECT_STATUSES: Project['status'][] = ['todo', 'active', 'paused', 'done', 'archived']

function isPlainObject(value: unknown): value is Obj {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function isJsonSafe(value: unknown, depth = 0, stack: object[] = []): boolean {
  if (depth > 20) return false
  if (value === null) return true
  const type = typeof value
  if (type === 'string' || type === 'boolean') return true
  if (type === 'number') return Number.isFinite(value as number)
  if (type !== 'object') return false
  const object = value as object
  if (stack.includes(object)) return false
  const nextStack = [...stack, object]
  if (Array.isArray(object)) return object.every(item => isJsonSafe(item, depth + 1, nextStack))
  if (!isPlainObject(object)) return false
  return Object.keys(object).every(key => !DANGEROUS_KEYS.has(key) && isJsonSafe(object[key], depth + 1, nextStack))
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function extrasOf(raw: Obj, known: Set<string>): Obj {
  const extras: Obj = {}
  for (const key of Object.keys(raw)) {
    if (known.has(key) || DANGEROUS_KEYS.has(key)) continue
    const value = raw[key]
    if (isJsonSafe(value)) extras[key] = cloneJson(value)
  }
  return extras
}

function repair(ctx: Ctx, message: string): void {
  ctx.repaired += 1
  if (ctx.issues.length < 50) ctx.issues.push(message)
}

function asString(value: unknown, fallback: string, ctx: Ctx, label: string, key: string): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') {
    repair(ctx, `${label} 的 ${key} 已转为文本`)
    return String(value)
  }
  repair(ctx, `${label} 的 ${key} 缺失或非法，已使用默认值`)
  return fallback
}

function asEnum<T extends string>(value: unknown, allowed: T[], fallback: T, ctx: Ctx, label: string, key: string): T {
  if (typeof value === 'string' && (allowed as string[]).includes(value)) return value as T
  repair(ctx, `${label} 的 ${key} 非法，已使用默认值`)
  return fallback
}

function asNumber(value: unknown, ctx: Ctx, label: string, key: string): number {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    if (Number.isFinite(parsed) && parsed >= 0) {
      repair(ctx, `${label} 的 ${key} 已转为数字`)
      return parsed
    }
  }
  repair(ctx, `${label} 的 ${key} 非法，已使用 0`)
  return 0
}

function asDate(value: unknown, ctx: Ctx, label: string, key: string): string {
  if (value === '') return ''
  if (value === undefined || value === null) {
    repair(ctx, `${label} 的 ${key} 缺失，已留空`)
    return ''
  }
  if (isDateString(value)) return value
  repair(ctx, `${label} 的 ${key} 不是有效日期，已留空`)
  return ''
}

function asDateTime(value: unknown, ctx: Ctx, label: string, key: string): string {
  if (value === '' || value === undefined || value === null) return ''
  if (isDateTimeLocal(value)) return value
  repair(ctx, `${label} 的 ${key} 不是有效的本地日期时间，已留空`)
  return ''
}

function asOptionalDate(value: unknown, ctx: Ctx, label: string, key: string): string {
  if (value === '' || value === undefined || value === null) return ''
  if (isDateString(value)) return value
  repair(ctx, `${label} 的 ${key} 不是有效日期，已留空`)
  return ''
}

function asIsoText(value: unknown, fallback = ''): string {
  return typeof value === 'string' && !Number.isNaN(new Date(value).getTime()) ? value : fallback
}

function asCount(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback
}

function normalizeReview(raw: unknown, index: number, ctx: Ctx): Review | null {
  if (!isPlainObject(raw)) { repair(ctx, `复盘记录 ${index + 1} 不是对象，已忽略`); return null }
  const createdAt = asIsoText(raw.createdAt, '')
  return {
    id: uniqueId(raw.id, `auto-review-${index}`, ctx, `复盘记录 ${index + 1}`),
    weekStart: isDateString(raw.weekStart) ? raw.weekStart : '',
    done: typeof raw.done === 'string' ? raw.done : '',
    unfinished: typeof raw.unfinished === 'string' ? raw.unfinished : '',
    reasons: typeof raw.reasons === 'string' ? raw.reasons : '',
    next: typeof raw.next === 'string' ? raw.next : '',
    createdAt: createdAt || new Date(0).toISOString(),
    ...(typeof raw.updatedAt === 'string' ? { updatedAt: raw.updatedAt } : {}),
    ...(typeof raw.copiedFrom === 'string' ? { copiedFrom: raw.copiedFrom } : {}),
    ...(typeof raw.projectId === 'string' ? { projectId: raw.projectId } : {}),
    ...(typeof raw.projectTitle === 'string' ? { projectTitle: raw.projectTitle } : {}),
  }
}

function normalizeTimeEntry(raw: unknown, index: number, ctx: Ctx): TimeEntry | null {
  if (!isPlainObject(raw)) { repair(ctx, `计时记录 ${index + 1} 不是对象，已忽略`); return null }
  if (typeof raw.taskId !== 'string' || typeof raw.projectId !== 'string' || typeof raw.stageId !== 'string') { repair(ctx, `计时记录 ${index + 1} 缺少任务引用，已忽略`); return null }
  return {
    id: uniqueId(raw.id, `auto-time-${index}`, ctx, `计时记录 ${index + 1}`),
    taskId: raw.taskId, projectId: raw.projectId, stageId: raw.stageId,
    startedAt: asIsoText(raw.startedAt, new Date(0).toISOString()),
    endedAt: asIsoText(raw.endedAt, new Date(0).toISOString()),
    seconds: asCount(raw.seconds),
    ...(typeof raw.copiedFrom === 'string' ? { copiedFrom: raw.copiedFrom } : {}),
    ...(typeof raw.taskTitle === 'string' ? { taskTitle: raw.taskTitle } : {}),
    ...(typeof raw.projectTitle === 'string' ? { projectTitle: raw.projectTitle } : {}),
    ...(typeof raw.stageTitle === 'string' ? { stageTitle: raw.stageTitle } : {}),
    ...(raw.source === 'manual' ? { source: 'manual' as const, durationOnly: raw.durationOnly === true, note: typeof raw.note === 'string' ? raw.note : '' } : {}),
    ...(raw.source === 'timer-conflict' ? { source: 'timer-conflict' as const } : {}),
    ...(typeof raw.actualHoursApplied === 'boolean' ? { actualHoursApplied: raw.actualHoursApplied } : {}),
  }
}

function normalizeFocusSession(raw: unknown, index: number, ctx: Ctx): FocusSession | null {
  if (!isPlainObject(raw)) { repair(ctx, `专注记录 ${index + 1} 不是对象，已忽略`); return null }
  const mode = raw.mode === 'focus' || raw.mode === 'short' || raw.mode === 'long' ? raw.mode : 'focus'
  return {
    id: uniqueId(raw.id, `auto-focus-${index}`, ctx, `专注记录 ${index + 1}`),
    mode,
    startedAt: asIsoText(raw.startedAt, new Date(0).toISOString()),
    endedAt: asIsoText(raw.endedAt, new Date(0).toISOString()),
    minutes: asCount(raw.minutes),
    completed: raw.completed === true,
    ...(raw.seconds !== undefined ? { seconds: asCount(raw.seconds) } : {}),
    ...(raw.creditedSeconds !== undefined ? { creditedSeconds: asCount(raw.creditedSeconds) } : {}),
    ...(typeof raw.taskId === 'string' ? { taskId: raw.taskId } : {}),
    ...(typeof raw.taskTitle === 'string' ? { taskTitle: raw.taskTitle } : {}),
    ...(typeof raw.projectTitle === 'string' ? { projectTitle: raw.projectTitle } : {}),
    ...(typeof raw.stageTitle === 'string' ? { stageTitle: raw.stageTitle } : {}),
    ...(typeof raw.projectId === 'string' ? { projectId: raw.projectId } : {}),
    ...(typeof raw.stageId === 'string' ? { stageId: raw.stageId } : {}),
    ...(typeof raw.copiedFrom === 'string' ? { copiedFrom: raw.copiedFrom } : {}),
  }
}

function normalizeActiveTimer(raw: unknown): ActiveTimer | null {
  if (!isPlainObject(raw)) return null
  if (typeof raw.taskId !== 'string' || typeof raw.projectId !== 'string' || typeof raw.stageId !== 'string' || typeof raw.startedAt !== 'string') return null
  return {
    taskId: raw.taskId, projectId: raw.projectId, stageId: raw.stageId, startedAt: raw.startedAt,
    accumulatedSeconds: asCount(raw.accumulatedSeconds), runningSince: typeof raw.runningSince === 'string' ? raw.runningSince : null,
    deviceId: typeof raw.deviceId === 'string' ? raw.deviceId : '',
  }
}

function normalizeActivePomodoro(raw: unknown): ActivePomodoro | null {
  if (!isPlainObject(raw)) return null
  const mode = raw.mode === 'focus' || raw.mode === 'short' || raw.mode === 'long' ? raw.mode : 'focus'
  if (typeof raw.startedAt !== 'string') return null
  return {
    mode, startedAt: raw.startedAt,
    endsAt: typeof raw.endsAt === 'string' ? raw.endsAt : null,
    remainingSeconds: typeof raw.remainingSeconds === 'number' && Number.isFinite(raw.remainingSeconds) ? raw.remainingSeconds : null,
    deviceId: typeof raw.deviceId === 'string' ? raw.deviceId : '',
    ...(typeof raw.cycleFocusCount === 'number' && Number.isFinite(raw.cycleFocusCount) ? { cycleFocusCount: Math.max(0, Math.round(raw.cycleFocusCount)) } : {}),
    ...(typeof raw.minutes === 'number' && Number.isFinite(raw.minutes) && raw.minutes > 0 ? { minutes: Math.min(180, Math.max(1, Math.round(raw.minutes))) } : {}),
    ...(typeof raw.sessionId === 'string' && raw.sessionId ? { sessionId: raw.sessionId } : {}),
    ...(typeof raw.taskId === 'string' ? { taskId: raw.taskId } : {}),
  }
}

function normalizePomodoroSettings(raw: unknown): PomodoroSettings {
  const source = isPlainObject(raw) ? raw : {}
  return normalizePomodoroSettingsValue({
    focusMinutes: source.focusMinutes as number,
    shortBreakMinutes: source.shortBreakMinutes as number,
    longBreakMinutes: source.longBreakMinutes as number,
    longBreakEvery: source.longBreakEvery as number,
  })
}

function normalizeCheckinTask(raw: unknown, index: number, ctx: Ctx): CheckinTask | null {
  if (!isPlainObject(raw)) { repair(ctx, `常驻任务 ${index + 1} 不是对象，已忽略`); return null }
  const label = `常驻任务 ${index + 1}`
  const startDate = asOptionalDate(raw.startDate, ctx, label, 'startDate')
  const endDate = asOptionalDate(raw.endDate, ctx, label, 'endDate')
  if (startDate && endDate && endDate < startDate) repair(ctx, `${label} 的结束日期早于开始日期，已保留原值等待修正`)
  return {
    ...(typeof raw.reminderEnabled === 'boolean' ? { reminderEnabled: raw.reminderEnabled } : {}),
    ...(isDateTimeLocal(raw.reminderRescheduledAt) ? { reminderRescheduledAt: raw.reminderRescheduledAt } : {}),
    ...(validTime(raw.reminderTime) ? { reminderTime: raw.reminderTime } : {}),
    ...(raw.weekdaysOnly === true ? { weekdaysOnly: true } : {}),
    ...(typeof raw.allowMultiplePerDay === 'boolean' ? { allowMultiplePerDay: raw.allowMultiplePerDay } : {}),
    id: uniqueId(raw.id, `auto-checkin-${index}`, ctx, label),
    title: asString(raw.title, `常驻任务 ${index + 1}`, ctx, label, 'title'),
    description: asString(raw.description, '', ctx, label, 'description'),
    startDate,
    endDate,
    createdAt: asIsoText(raw.createdAt, new Date(0).toISOString()),
    ...(typeof raw.updatedAt === 'string' ? { updatedAt: raw.updatedAt } : {}),
    ...(typeof raw.copiedFrom === 'string' ? { copiedFrom: raw.copiedFrom } : {}),
  }
}

function normalizeCheckinRecord(raw: unknown, index: number, ctx: Ctx): CheckinRecord | null {
  if (!isPlainObject(raw)) { repair(ctx, `打卡记录 ${index + 1} 不是对象，已忽略`); return null }
  const label = `打卡记录 ${index + 1}`
  if (typeof raw.taskId !== 'string') { repair(ctx, `${label} 缺少常驻任务引用，已忽略`); return null }
  const date = asOptionalDate(raw.date, ctx, label, 'date')
  const checkedAt = asIsoText(raw.checkedAt, '')
  if (!date || !checkedAt) { repair(ctx, `${label} 缺少有效日期或时间，已忽略`); return null }
  return {
    id: uniqueId(raw.id, `auto-checkin-record-${index}`, ctx, label),
    taskId: raw.taskId,
    date,
    checkedAt,
    ...(typeof raw.copiedFrom === 'string' ? { copiedFrom: raw.copiedFrom } : {}),
    ...(typeof raw.timezoneOffsetMinutes === 'number' && Number.isFinite(raw.timezoneOffsetMinutes) ? { timezoneOffsetMinutes: raw.timezoneOffsetMinutes } : {}),
    ...(typeof raw.timeZone === 'string' ? { timeZone: raw.timeZone } : {}),
  }
}

function normalizeTombstone(raw: unknown, index: number, ctx: Ctx): Tombstone | null {
  if (!isPlainObject(raw)) { repair(ctx, `删除标记 ${index + 1} 不是对象，已忽略`); return null }
  const kinds = ['importantDay', 'project', 'timeEntry', 'focusSession', 'checkinRecord', 'checkinTask', 'review'] as const
  const kind = typeof raw.kind === 'string' && (kinds as readonly string[]).includes(raw.kind) ? raw.kind as Tombstone['kind'] : null
  const id = typeof raw.id === 'string' && raw.id ? raw.id : ''
  const deletedAt = asIsoText(raw.deletedAt, '')
  if (!kind || !id || !deletedAt) { repair(ctx, `删除标记 ${index + 1} 缺少有效类型、ID 或时间，已忽略`); return null }
  return { id, kind, deletedAt }
}

function normalizeHourlySummary(raw: unknown, index: number, ctx: Ctx): HourlySummary | null {
  if (!isPlainObject(raw)) { repair(ctx, `工时汇总 ${index + 1} 不是对象，已忽略`); return null }
  const id = typeof raw.id === 'string' && raw.id ? raw.id : ''
  const month = typeof raw.month === 'string' && /^\d{4}-\d{2}$/.test(raw.month) ? raw.month : ''
  const projectId = typeof raw.projectId === 'string' ? raw.projectId : ''
  const stageId = typeof raw.stageId === 'string' ? raw.stageId : ''
  const taskId = typeof raw.taskId === 'string' ? raw.taskId : ''
  if (!id || !month || (!projectId && !taskId)) { repair(ctx, `工时汇总 ${index + 1} 缺少核心字段，已忽略`); return null }
  const entryIds = Array.isArray(raw.entryIds) ? [...new Set(raw.entryIds.filter((item): item is string => typeof item === 'string' && Boolean(item)))] : []
  const rawEntrySeconds = isPlainObject(raw.entrySeconds) ? raw.entrySeconds : {}
  const entrySeconds: Record<string, number> = {}
  for (const entryId of entryIds) {
    const seconds = rawEntrySeconds[entryId]
    entrySeconds[entryId] = typeof seconds === 'number' && Number.isFinite(seconds) && seconds >= 0 ? seconds : 0
  }
  return {
    id,
    month,
    projectId,
    stageId,
    taskId,
    projectTitle: typeof raw.projectTitle === 'string' ? raw.projectTitle : '已删除项目',
    stageTitle: typeof raw.stageTitle === 'string' ? raw.stageTitle : '已删除阶段',
    taskTitle: typeof raw.taskTitle === 'string' ? raw.taskTitle : '已删除任务',
    seconds: asCount(raw.seconds),
    entryCount: entryIds.length,
    entryIds,
    entrySeconds,
    absorbedIntoTask: raw.absorbedIntoTask === true,
    firstStartedAt: asIsoText(raw.firstStartedAt, ''),
    lastEndedAt: asIsoText(raw.lastEndedAt, ''),
    generatedAt: asIsoText(raw.generatedAt, new Date(0).toISOString()),
  }
}

function normalizeCheckinSummary(raw: unknown, index: number, ctx: Ctx): CheckinSummary | null {
  if (!isPlainObject(raw)) { repair(ctx, `打卡汇总 ${index + 1} 不是对象，已忽略`); return null }
  const id = typeof raw.id === 'string' && raw.id ? raw.id : ''
  const month = typeof raw.month === 'string' && /^\d{4}-\d{2}$/.test(raw.month) ? raw.month : ''
  const taskId = typeof raw.taskId === 'string' ? raw.taskId : ''
  if (!id || !month || !taskId) { repair(ctx, `打卡汇总 ${index + 1} 缺少核心字段，已忽略`); return null }
  const dates = Array.isArray(raw.dates) ? [...new Set(raw.dates.filter((item): item is string => isDateString(item)))] : []
  const recordIds = Array.isArray(raw.recordIds) ? [...new Set(raw.recordIds.filter((item): item is string => typeof item === 'string' && Boolean(item)))] : []
  return {
    id,
    month,
    taskId,
    taskTitle: typeof raw.taskTitle === 'string' ? raw.taskTitle : '已删除常驻任务',
    checkedDays: dates.length,
    checkedCount: recordIds.length,
    dates,
    recordIds,
    firstDate: isDateString(raw.firstDate) ? raw.firstDate : '',
    lastDate: isDateString(raw.lastDate) ? raw.lastDate : '',
    generatedAt: asIsoText(raw.generatedAt, new Date(0).toISOString()),
  }
}

function dedupeById<T extends { id: string }>(items: T[], ctx: Ctx, label: string): T[] {
  const seen = new Set<string>()
  const result: T[] = []
  for (const item of items) {
    if (seen.has(item.id)) { repair(ctx, `${label} 存在重复 ID ${item.id}，已保留第一条`); continue }
    seen.add(item.id)
    result.push(item)
  }
  return result
}

function dedupeTombstones(items: Tombstone[], ctx: Ctx): Tombstone[] {
  const seen = new Set<string>()
  const result: Tombstone[] = []
  for (const item of items) {
    const key = `${item.kind}:${item.id}`
    if (seen.has(key)) { repair(ctx, `删除标记 ${key} 重复，已保留第一条`); continue }
    seen.add(key)
    result.push(item)
  }
  return result
}

function normalizeOverdueMark(raw: unknown, index: number, ctx: Ctx): OverdueMark | null {
  if (!isPlainObject(raw)) { repair(ctx, `逾期记录 ${index + 1} 不是对象，已忽略`); return null }
  if (typeof raw.taskId !== 'string' || !raw.taskId.trim()) {
    repair(ctx, `逾期记录 ${index + 1} 缺少任务 ID，已忽略`)
    return null
  }
  const firstOverdueAt = asIsoText(raw.firstOverdueAt, '')
  const dateFromAt = firstOverdueAt ? localDateString(new Date(firstOverdueAt)) : ''
  const firstOverdueDate = isDateString(raw.firstOverdueDate) ? raw.firstOverdueDate : dateFromAt
  if (!firstOverdueAt || !isDateString(firstOverdueDate)) {
    repair(ctx, `逾期记录 ${index + 1} 的时间非法，已使用稳定回退值`)
  }
  return {
    taskId: raw.taskId.trim(),
    firstOverdueAt: firstOverdueAt || new Date(0).toISOString(),
    firstOverdueDate: isDateString(firstOverdueDate) ? firstOverdueDate : '1970-01-01',
    projectId: typeof raw.projectId === 'string' ? raw.projectId : '',
    stageId: typeof raw.stageId === 'string' ? raw.stageId : '',
    ...(typeof raw.taskTitle === 'string' ? { taskTitle: raw.taskTitle } : {}),
    ...(typeof raw.projectTitle === 'string' ? { projectTitle: raw.projectTitle } : {}),
    ...(typeof raw.stageTitle === 'string' ? { stageTitle: raw.stageTitle } : {}),
  }
}

function dedupeOverdueMarks(items: OverdueMark[], ctx: Ctx): OverdueMark[] {
  const byTask = new Map<string, OverdueMark>()
  for (const item of items) {
    const previous = byTask.get(item.taskId)
    if (!previous || item.firstOverdueAt < previous.firstOverdueAt) {
      byTask.set(item.taskId, item)
    }
  }
  const result = [...byTask.values()].sort(
    (a, b) => a.firstOverdueAt.localeCompare(b.firstOverdueAt) || a.taskId.localeCompare(b.taskId),
  )
  if (result.length !== items.length) repair(ctx, '重复的逾期记录已按任务 ID 合并')
  return result
}

function normalizePlanMeta(raw: unknown, ctx: Ctx): PlanMeta | null {
  if (!isPlainObject(raw)) { repair(ctx, '内置计划数据格式非法，已忽略'); return null }
  const reviews = Array.isArray(raw.reviews) ? raw.reviews.map((item, index) => normalizeReview(item, index, ctx)).filter((item): item is Review => item !== null) : []
  const timeEntries = Array.isArray(raw.timeEntries) ? raw.timeEntries.map((item, index) => normalizeTimeEntry(item, index, ctx)).filter((item): item is TimeEntry => item !== null) : []
  const focusSessions = Array.isArray(raw.focusSessions) ? raw.focusSessions.map((item, index) => normalizeFocusSession(item, index, ctx)).filter((item): item is FocusSession => item !== null) : []
  const checkinTasks = Array.isArray(raw.checkinTasks) ? raw.checkinTasks.map((item, index) => normalizeCheckinTask(item, index, ctx)).filter((item): item is CheckinTask => item !== null) : []
  const checkinRecords = Array.isArray(raw.checkinRecords) ? raw.checkinRecords.map((item, index) => normalizeCheckinRecord(item, index, ctx)).filter((item): item is CheckinRecord => item !== null) : []
  const tombstones = dedupeTombstones(
    Array.isArray(raw.tombstones) ? raw.tombstones.map((item, index) => normalizeTombstone(item, index, ctx)).filter((item): item is Tombstone => item !== null) : [],
    ctx,
  )
  const hourlySummaries = dedupeById(
    Array.isArray(raw.hourlySummaries) ? raw.hourlySummaries.map((item, index) => normalizeHourlySummary(item, index, ctx)).filter((item): item is HourlySummary => item !== null) : [],
    ctx,
    '工时汇总',
  )
  const checkinSummaries = dedupeById(
    Array.isArray(raw.checkinSummaries) ? raw.checkinSummaries.map((item, index) => normalizeCheckinSummary(item, index, ctx)).filter((item): item is CheckinSummary => item !== null) : [],
    ctx,
    '打卡汇总',
  )
  const overdueMarks = dedupeOverdueMarks(
    Array.isArray(raw.overdueMarks) ? raw.overdueMarks.map((item, index) => normalizeOverdueMark(item, index, ctx)).filter((item): item is OverdueMark => item !== null) : [],
    ctx,
  )
  return {
    schemaVersion: 1,
    reviews,
    timeEntries,
    focusSessions,
    activeTimer: normalizeActiveTimer(raw.activeTimer),
    activePomodoro: normalizeActivePomodoro(raw.activePomodoro),
    ...(isPlainObject(raw.reminderSettings) ? { reminderSettings: normalizeReminders(raw.reminderSettings) } : {}),
    pomodoroSettings: normalizePomodoroSettings(raw.pomodoroSettings),
    importantDays: normalizeDays(raw.importantDays),
    checkinTasks,
    checkinRecords,
    tombstones,
    hourlySummaries,
    checkinSummaries,
    overdueMarks,
    ...(raw.legacyReviewsMigrated === true ? { legacyReviewsMigrated: true } : {}),
  }
}

function asBoolean(value: unknown, ctx: Ctx, label: string, key: string): boolean {
  if (typeof value === 'boolean') return value
  repair(ctx, `${label} 的 ${key} 非布尔值，已使用 false`)
  return false
}

function asStringArray(value: unknown, ctx: Ctx, label: string, key: string): string[] {
  if (Array.isArray(value)) {
    const result: string[] = []
    value.forEach((item, index) => {
      if (typeof item === 'string') {
        result.push(item)
      } else if (typeof item === 'number' || typeof item === 'boolean') {
        repair(ctx, `${label} 的 ${key}[${index}] 已转为文本`)
        result.push(String(item))
      } else {
        repair(ctx, `${label} 的 ${key}[${index}] 不是文本，已忽略`)
      }
    })
    return result
  }
  if (typeof value === 'string') {
    repair(ctx, `${label} 的 ${key} 已按换行拆分为列表`)
    return value.split(/\r?\n/).map(item => item.trim()).filter(Boolean)
  }
  repair(ctx, `${label} 的 ${key} 缺失或非法，已使用空列表`)
  return []
}

function asOptionalTags(value: unknown, ctx: Ctx, label: string): string[] {
  if (typeof value === 'string') {
    return value.split(/[,，\n]/).map(item => item.trim()).filter(Boolean)
  }
  return asStringArray(value, ctx, label, 'tags')
}

function uniqueId(value: unknown, fallback: string, ctx: Ctx, label: string): string {
  const text = typeof value === 'string' ? value.trim() : ''
  let base = text
  if (!base) {
    repair(ctx, `${label} 缺少 id，已自动生成`)
    base = fallback
  } else if (text !== value) {
    repair(ctx, `${label} 的 id 含多余空格，已清理`)
  }
  let id = base
  let suffix = 2
  while (ctx.usedIds.has(id)) {
    id = `${base}-${suffix}`
    suffix += 1
  }
  if (id !== base) repair(ctx, `${label} 的 id 重复，已重命名`)
  ctx.usedIds.add(id)
  return id
}

function normalizeNote(raw: unknown, index: number, ctx: Ctx, label: string): NoteItem | null {
  let source: Obj
  if (typeof raw === 'string') {
    repair(ctx, `${label} 的记录 ${index + 1} 是文本，已转换为记录对象`)
    source = { content: raw }
  } else if (isPlainObject(raw)) {
    source = raw
  } else {
    repair(ctx, `${label} 的记录 ${index + 1} 不是对象，已忽略`)
    return null
  }
  return {
    ...extrasOf(source, NOTE_KEYS),
    id: uniqueId(source.id, `auto-note-${index}`, ctx, `${label} 的记录 ${index + 1}`),
    date: asDate(source.date, ctx, `${label} 的记录 ${index + 1}`, 'date'),
    content: asString(source.content, '', ctx, `${label} 的记录 ${index + 1}`, 'content'),
    ...(typeof source.updatedAt === 'string' ? { updatedAt: source.updatedAt } : {}),
  } as NoteItem
}

function normalizeResource(raw: unknown, index: number, ctx: Ctx, label: string): ResourceItem | null {
  let source: Obj
  if (typeof raw === 'string') {
    repair(ctx, `${label} 的资料 ${index + 1} 是文本，已转换为资料对象`)
    source = { title: raw, url: raw }
  } else if (isPlainObject(raw)) {
    source = raw
  } else {
    repair(ctx, `${label} 的资料 ${index + 1} 不是对象，已忽略`)
    return null
  }
  return {
    ...extrasOf(source, RESOURCE_KEYS),
    id: uniqueId(source.id, `auto-res-${index}`, ctx, `${label} 的资料 ${index + 1}`),
    title: asString(source.title, '未命名资料', ctx, `${label} 的资料 ${index + 1}`, 'title'),
    url: asString(source.url, '', ctx, `${label} 的资料 ${index + 1}`, 'url'),
  } as ResourceItem
}

function normalizeSubtask(raw: unknown, index: number, ctx: Ctx, label: string, depth = 0): Subtask | null {
  let source: Obj
  const itemLabel = `${label} 的子任务 ${index + 1}`
  if (typeof raw === 'string') {
    repair(ctx, `${itemLabel} 是文本，已转换为子任务对象`)
    source = { title: raw }
  } else if (isPlainObject(raw)) {
    source = raw
  } else {
    repair(ctx, `${itemLabel} 不是对象，已忽略`)
    return null
  }
  let children: Subtask[] = []
  if (Array.isArray(source.children)) {
    if (depth >= 6) {
      repair(ctx, `${itemLabel} 的层级超过 6 级，已忽略更深子项`)
    } else {
      children = source.children.map((item, childIndex) => normalizeSubtask(item, childIndex, ctx, itemLabel, depth + 1)).filter((item): item is Subtask => item !== null)
    }
  } else if (source.children !== undefined) {
    repair(ctx, `${itemLabel} 的 children 不是列表，已忽略`)
  }
  return {
    ...extrasOf(source, SUBTASK_KEYS),
    id: uniqueId(source.id, `auto-sub-${depth}-${index}`, ctx, itemLabel),
    title: asString(source.title, `子任务 ${index + 1}`, ctx, itemLabel, 'title'),
    done: asBoolean(source.done, ctx, itemLabel, 'done'),
    ...(source.description !== undefined ? { description: asString(source.description, '', ctx, itemLabel, 'description') } : {}),
    ...(children.length > 0 ? { children } : {}),
  } as Subtask
}

function normalizeTask(raw: Obj, index: number, stageIndex: number, ctx: Ctx, label: string): Task {
  const extras = extrasOf(raw, TASK_KEYS)
  const subtaskList = Array.isArray(raw.subtasks)
    ? raw.subtasks.map((item, i) => normalizeSubtask(item, i, ctx, label)).filter((item): item is Subtask => item !== null)
    : []
  if (!Array.isArray(raw.subtasks)) {
    repair(ctx, `${label} 的 subtasks 缺失或不是列表，已重置`)
  }
  const noteList = Array.isArray(raw.notes)
    ? raw.notes.map((item, i) => normalizeNote(item, i, ctx, label)).filter((item): item is NoteItem => item !== null)
    : typeof raw.notes === 'string'
      ? raw.notes.split(/\r?\n/).map(item => item.trim()).filter(Boolean).map((content, i) => normalizeNote(content, i, ctx, label)).filter((item): item is NoteItem => item !== null)
      : []
  if (!Array.isArray(raw.notes) && typeof raw.notes !== 'string') {
    repair(ctx, `${label} 的 notes 缺失或不是列表，已重置`)
  }
  const resourceList = Array.isArray(raw.resources)
    ? raw.resources.map((item, i) => normalizeResource(item, i, ctx, label)).filter((item): item is ResourceItem => item !== null)
    : []
  if (!Array.isArray(raw.resources)) {
    repair(ctx, `${label} 的 resources 缺失或不是列表，已重置`)
  }
  const plannedSlots: { start: string; end: string }[] = []
  if (Array.isArray(raw.plannedSlots)) {
    raw.plannedSlots.forEach((item, index) => {
      if (!isPlainObject(item)) {
        repair(ctx, `${label} 的计划时段 ${index + 1} 不是对象，已忽略`)
        return
      }
      const start = asDateTime(item.start, ctx, label, `plannedSlots[${index}].start`)
      const end = asDateTime(item.end, ctx, label, `plannedSlots[${index}].end`)
      if (start && end) plannedSlots.push({ start, end })
      else repair(ctx, `${label} 的计划时段 ${index + 1} 不完整，已忽略`)
    })
  } else if (raw.plannedSlots !== undefined) {
    repair(ctx, `${label} 的 plannedSlots 不是列表，已忽略`)
  }
  let checkinId = ''
  if (raw.checkinId !== undefined) {
    if (typeof raw.checkinId === 'string') checkinId = raw.checkinId.trim()
    else repair(ctx, `${label} 的 checkinId 不是文本，已忽略`)
  }
  return {
    ...extras,
    id: uniqueId(raw.id, `auto-p${stageIndex}-t${index}`, ctx, label),
    title: asString(raw.title, `任务 ${index + 1}`, ctx, label, 'title'),
    description: asString(raw.description, '', ctx, label, 'description'),
    status: asEnum(raw.status, TASK_STATUSES, 'todo', ctx, label, 'status'),
    priority: asEnum(raw.priority, PRIORITIES, 'medium', ctx, label, 'priority'),
    startDate: asDate(raw.startDate, ctx, label, 'startDate'),
    dueDate: asDate(raw.dueDate, ctx, label, 'dueDate'),
    estimatedHours: asNumber(raw.estimatedHours, ctx, label, 'estimatedHours'),
    completionCriteria: asString(raw.completionCriteria, '', ctx, label, 'completionCriteria'),
    steps: asStringArray(raw.steps, ctx, label, 'steps'),
    cautions: asStringArray(raw.cautions, ctx, label, 'cautions'),
    subtasks: subtaskList,
    notes: noteList,
    resources: resourceList,
    ...(raw.actualHours !== undefined ? { actualHours: asNumber(raw.actualHours, ctx, label, 'actualHours') } : {}),
    ...(raw.manualActualHours !== undefined ? { manualActualHours: asNumber(raw.manualActualHours, ctx, label, 'manualActualHours') } : {}),
    ...(raw.focusSeconds !== undefined ? { focusSeconds: asCount(raw.focusSeconds) } : {}),
    ...(raw.tags !== undefined ? { tags: asOptionalTags(raw.tags, ctx, label) } : {}),
    ...(raw.completedAt !== undefined ? { completedAt: asDate(raw.completedAt, ctx, label, 'completedAt') } : {}),
    ...(raw.importance !== undefined ? { importance: asEnum(raw.importance, QUADRANT_LEVELS, 'low', ctx, label, 'importance') } : {}),
    ...(raw.urgency !== undefined ? { urgency: asEnum(raw.urgency, QUADRANT_LEVELS, 'low', ctx, label, 'urgency') } : {}),
    ...(plannedSlots.length > 0
      ? { plannedStart: plannedSlots[0].start, plannedEnd: plannedSlots[0].end, plannedSlots }
      : {
          ...(raw.plannedStart !== undefined ? { plannedStart: asDateTime(raw.plannedStart, ctx, label, 'plannedStart') } : {}),
          ...(raw.plannedEnd !== undefined ? { plannedEnd: asDateTime(raw.plannedEnd, ctx, label, 'plannedEnd') } : {}),
        }),
    ...(raw.allowParallel === true ? {allowParallel:true} : {}),
    ...(typeof raw.reminderEnabled === 'boolean' ? { reminderEnabled: raw.reminderEnabled } : {}),
    ...(checkinId ? { checkinId } : {}),
  } as Task
}

function normalizeStage(raw: Obj, index: number, projectIndex: number, ctx: Ctx, label: string): Stage {
  const extras = extrasOf(raw, STAGE_KEYS)
  const taskList: Task[] = []
  if (Array.isArray(raw.tasks)) {
    raw.tasks.forEach((item, taskIndex) => {
      if (isPlainObject(item)) {
        taskList.push(normalizeTask(item, taskIndex, index, ctx, `${label} 的任务 ${taskIndex + 1}`))
      } else {
        ctx.issues.length < 50 && ctx.issues.push(`${label} 的任务 ${taskIndex + 1} 不是对象，已忽略`)
        ctx.dropped += 1
      }
    })
  } else {
    repair(ctx, `${label} 的 tasks 缺失或不是列表，已重置`)
  }
  return {
    ...extras,
    id: uniqueId(raw.id, `auto-p${projectIndex}-s${index}`, ctx, label),
    title: asString(raw.title, `阶段 ${index + 1}`, ctx, label, 'title'),
    description: asString(raw.description, '', ctx, label, 'description'),
    startDate: asDate(raw.startDate, ctx, label, 'startDate'),
    endDate: asDate(raw.endDate, ctx, label, 'endDate'),
    tasks: taskList,
  } as Stage
}

function normalizeProject(raw: Obj, index: number, ctx: Ctx): Project {
  const label = `项目 ${index + 1}`
  const extras = extrasOf(raw, PROJECT_KEYS)
  const stageList: Stage[] = []
  if (Array.isArray(raw.stages)) {
    raw.stages.forEach((item, stageIndex) => {
      if (isPlainObject(item)) {
        stageList.push(normalizeStage(item, stageIndex, index, ctx, `${label} 的阶段 ${stageIndex + 1}`))
      } else {
        ctx.issues.length < 50 && ctx.issues.push(`${label} 的阶段 ${stageIndex + 1} 不是对象，已忽略`)
        ctx.dropped += 1
      }
    })
  } else {
    repair(ctx, `${label} 的 stages 缺失或不是列表，已重置`)
  }

  const color = typeof raw.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.color) ? raw.color : '#6d75df'
  if (color !== raw.color) repair(ctx, `${label} 的颜色非法，已使用默认色`)

  const project: Obj = {
    ...extras,
    id: uniqueId(raw.id, `auto-project-${index}`, ctx, label),
    title: asString(raw.title, `项目 ${index + 1}`, ctx, label, 'title'),
    description: asString(raw.description, '', ctx, label, 'description'),
    category: asString(raw.category, '个人项目', ctx, label, 'category'),
    color,
    priority: asEnum(raw.priority, PRIORITIES, 'medium', ctx, label, 'priority'),
    status: asEnum(raw.status, PROJECT_STATUSES, 'active', ctx, label, 'status'),
    startDate: asDate(raw.startDate, ctx, label, 'startDate'),
    endDate: asDate(raw.endDate, ctx, label, 'endDate'),
    stages: stageList,
  }
  if (typeof raw.isDemo === 'boolean') project.isDemo = raw.isDemo
  else if (raw.isDemo !== undefined) repair(ctx, `${label} 的 isDemo 非布尔值，已忽略`)
  if (typeof raw.pinned === 'boolean') project.pinned = raw.pinned
  else if (raw.pinned !== undefined) repair(ctx, `${label} 的 pinned 非布尔值，已忽略`)
  if (typeof raw.isTemplate === 'boolean') project.isTemplate = raw.isTemplate
  else if (raw.isTemplate !== undefined) repair(ctx, `${label} 的 isTemplate 非布尔值，已忽略`)
  if (typeof raw.isSystem === 'boolean') project.isSystem = raw.isSystem
  else if (raw.isSystem !== undefined) repair(ctx, `${label} 的 isSystem 非布尔值，已忽略`)
  if (raw.planflowMeta !== undefined) {
    const meta = normalizePlanMeta(raw.planflowMeta, ctx)
    if (meta) project.planflowMeta = meta
  }
  if (raw.notes !== undefined) project.notes = asString(raw.notes, '', ctx, label, 'notes')
  return project as unknown as Project
}

export function normalizeProjects(input: unknown): NormalizeResult {
  const ctx: Ctx = { repaired: 0, dropped: 0, issues: [], usedIds: new Set() }
  if (!Array.isArray(input)) {
    return {
      projects: [],
      report: { changed: true, repaired: 0, dropped: 0, issues: ['根节点不是项目数组'] },
    }
  }

  const projects: Project[] = []
  let dropped = 0
  input.forEach((item, index) => {
    if (!isPlainObject(item)) {
      dropped += 1
      if (ctx.issues.length < 50) ctx.issues.push(`项目 ${index + 1} 不是对象，已忽略`)
      return
    }
    projects.push(normalizeProject(item, index, ctx))
  })

  const totalDropped = dropped + ctx.dropped
  return {
    projects,
    report: {
      changed: ctx.repaired > 0 || totalDropped > 0,
      repaired: ctx.repaired,
      dropped: totalDropped,
      issues: ctx.issues,
    },
  }
}
