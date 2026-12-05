import type { Task, TimeEntry } from '../types'

const round = (value: number) => Math.round(value * 1000) / 1000

export function timedHours(entries: TimeEntry[], taskId: string): number {
  return round(entries.filter(entry => entry.taskId === taskId).reduce((sum, entry) => sum + entry.seconds / 3600, 0))
}

/**
 * Manual actual hours and timed entries are stored separately. `actualHours`
 * remains the total so old statistics/export readers stay compatible.
 */
export function manualActualHours(task: Pick<Task, 'id' | 'actualHours' | 'manualActualHours' | 'focusSeconds'>, entries: TimeEntry[]): number {
  if (typeof task.manualActualHours === 'number' && Number.isFinite(task.manualActualHours)) return Math.max(0, round(task.manualActualHours))
  return Math.max(0, round((task.actualHours ?? 0) - timedHours(entries, task.id) - (task.focusSeconds ?? 0) / 3600))
}

export function totalActualHours(manual: number, timed: number, focusSeconds = 0): number {
  return Math.max(0, round(manual + timed + Math.max(0, focusSeconds) / 3600))
}

/**
 * Display-only formatting for hour values. Stored values keep full precision;
 * this only avoids meaningless tails such as 0.009000000000000001.
 */
export function formatHours(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0'
  const rounded = Math.round(value * 100) / 100
  if (rounded === 0) return '<0.01'
  return rounded.toFixed(2).replace(/\.?0+$/, '')
}
