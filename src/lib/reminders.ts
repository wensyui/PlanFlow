import type { CheckinTask, ReminderSettings, Task } from '../types'
import { dateFromDayNumber, dateToDayNumber, localDateTimeString } from '../date'
import { taskSlots } from './plan'

export const REMINDER_INTERVAL = 10
export const defaultReminders: ReminderSettings = {
  dailyPlanEnabled: false, dailyPlanTime: '08:00',
  taskAdvanceDays: 0, taskReminderTime: '09:00', overdueEnabled: true,
}

export function validTime(value: unknown): value is string {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
}

export function scheduledTime(time: string) {
  const minute = Number(time.slice(3))
  return time.slice(0, 3) + String(minute - minute % REMINDER_INTERVAL).padStart(2, '0')
}

export function normalizeReminders(raw: Record<string, unknown>): ReminderSettings {
  const days = raw.taskAdvanceDays
  return {
    dailyPlanEnabled: raw.dailyPlanEnabled === true,
    dailyPlanTime: validTime(raw.dailyPlanTime) ? raw.dailyPlanTime : defaultReminders.dailyPlanTime,
    taskAdvanceDays: days === 1 || days === 3 || days === 7 ? days : 0,
    taskReminderTime: validTime(raw.taskReminderTime) ? raw.taskReminderTime : defaultReminders.taskReminderTime,
    overdueEnabled: raw.overdueEnabled !== false,
  }
}

export function mergeReminders(base?: ReminderSettings, local?: ReminderSettings, remote?: ReminderSettings) {
  if (!local) return remote
  if (!remote) return local
  const merged = { ...remote }
  function assign<K extends keyof ReminderSettings>(key: K) {
    if (local && local[key] !== (base ?? defaultReminders)[key]) merged[key] = local[key]
  }
  for (const key of Object.keys(merged) as (keyof ReminderSettings)[]) assign(key)
  return merged
}

export function taskReminderKind(task: Task, today: string, settings?: ReminderSettings, legacyWindow = Infinity) {
  if (task.status === 'done' || task.reminderEnabled === false) return
  if (!task.dueDate) return task.priority === 'high' ? 'important' : undefined
  const due = dateToDayNumber(task.dueDate.slice(0, 10))
  const day = dateToDayNumber(today)
  if (due === null || day === null) return
  if (due < day) return settings?.overdueEnabled === false ? undefined : 'overdue'
  if (due === day) return 'due-today'
  if (settings) return due - day <= settings.taskAdvanceDays ? 'due-soon' : undefined
  if (task.priority === 'high' && due - day <= legacyWindow) return 'important'
}

export function shiftDay(day: string, offset: number) {
  return dateFromDayNumber(dateToDayNumber(day)! + offset)
}

// Stored timeline slots are local wall times. End at midnight excludes the next day.
export function firstScheduledTime(task: Task, today: string) {
  const start = today + 'T00:00'
  const end = today + 'T24:00'
  let first = ''
  for (const slot of taskSlots(task)) {
    if (slot.end <= slot.start || slot.start >= end || slot.end <= start) continue
    const time = slot.start < start ? '00:00' : slot.start.slice(11,16)
    if (!first || time < first) first = time
  }
  return first
}

export function rescheduleCheckin(task: CheckinTask, newTime: string | undefined, now: Date) {
  const slot = scheduledTime(newTime ?? '09:00')
  const local = localDateTimeString(now)
  const next = local.slice(0,11) + slot
  if (scheduledTime(task.reminderTime ?? '09:00') !== slot && next > local) return next
  return task.reminderRescheduledAt === next ? next : undefined
}
