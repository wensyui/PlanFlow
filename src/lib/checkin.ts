import type { CheckinRecord, CheckinTask } from '../types'
import { dateFromDayNumber, dateToDayNumber, localDateString } from '../date'
import { weekStartOf } from './reviews'

/** Inclusive validity range; blank boundaries mean open-ended. */
export function isCheckinActive(task: CheckinTask, date: string): boolean {
  if (task.weekdaysOnly && [0, 6].includes(new Date(date + 'T00:00:00Z').getUTCDay())) return false
  if (task.startDate && date < task.startDate) return false
  if (task.endDate && date > task.endDate) return false
  return true
}

export function checkinLimitReached(task: CheckinTask, todayCount: number): boolean {
  return task.allowMultiplePerDay !== true && todayCount > 0
}

export function checkinRange(date: string, mode: 'day' | 'week'): { start: string; end: string } {
  if (mode === 'day') return { start: date, end: date }
  const start = weekStartOf(date)
  const day = dateToDayNumber(start)
  return { start, end: day === null ? start : dateFromDayNumber(day + 6) }
}

export function recordsInRange(records: CheckinRecord[], start: string, end: string): CheckinRecord[] {
  return records.filter(record => record.date >= start && record.date <= end)
}

export function countRecords(records: CheckinRecord[], taskId: string, start: string, end: string): number {
  return records.filter(record => record.taskId === taskId && record.date >= start && record.date <= end).length
}

export function countDays(records: CheckinRecord[], taskId: string, start: string, end: string): number {
  return new Set(records.filter(record => record.taskId === taskId && record.date >= start && record.date <= end).map(record => record.date)).size
}

export function checkinValidityText(task: CheckinTask): string {
  if (!task.startDate && !task.endDate) return '长期有效'
  if (task.startDate && task.endDate) return `${task.startDate} 至 ${task.endDate}`
  if (task.startDate) return `${task.startDate} 起长期有效`
  return `至 ${task.endDate} 结束`
}

export function todayCheckinDate(): string {
  return localDateString()
}

/** The stored local date is authoritative; checkedAt is audit data, not a day-shift source. */
export function checkinDayInfo(now: Date = new Date()): { date: string; timezoneOffsetMinutes: number; timeZone: string } {
  return {
    date: localDateString(now),
    timezoneOffsetMinutes: -now.getTimezoneOffset(),
    timeZone: (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || '' } catch { return '' } })(),
  }
}
