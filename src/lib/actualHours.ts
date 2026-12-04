import type { Task, TimeEntry } from '../types'

const round = (value: number) => Math.round(value * 1000) / 1000

export function timedHours(entries: TimeEntry[], taskId: string): number {
  return round(entries.filter(entry => entry.taskId === taskId).reduce((sum, entry) => sum + entry.seconds / 3600, 0))
}

/**
 * Manual actual hours and timed entries are stored separately. `actualHours`
 * remains the total so old statistics/export readers stay compatible.
 */
export function manualActualHours(task: Pick<Task, 'id' | 'actualHours' | 'manualActualHours'>, entries: TimeEntry[]): number {
  if (typeof task.manualActualHours === 'number' && Number.isFinite(task.manualActualHours)) return Math.max(0, round(task.manualActualHours))
  return Math.max(0, round((task.actualHours ?? 0) - timedHours(entries, task.id)))
}

export function totalActualHours(manual: number, timed: number): number {
  return Math.max(0, round(manual + timed))
}
