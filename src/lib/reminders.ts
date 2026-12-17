import type { ReminderSettings, Task } from '../types'
import { dateToDayNumber } from '../date'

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
  if (settings) return due - day === settings.taskAdvanceDays ? 'due-soon' : undefined
  if (task.priority === 'high' && due - day <= legacyWindow) return 'important'
}
