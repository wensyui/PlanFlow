import { inboxId } from './inbox'
import type { FocusSession, Project, Task, TimeEntry } from '../types'
import { isDateString, localDateString } from '../date'
import type { StatsPeriod } from './statsPeriod'

export interface PeriodMetrics {
  completedCount: number
  dueCount: number
  completedByEndCount: number
  /** Unique tasks completed in the period plus due tasks not completed by period end. */
  completionDenominator: number
  /** completedCount / completionDenominator * 100; null when denominator is 0. */
  completionRate: number | null
  plannedHours: number
  timerHours: number
  focusHours: number
  actualHours: number
}

export type MetricUnit = 'count' | 'percentage-point' | 'hours'

export interface MetricDelta {
  current: number | null
  previous: number | null
  absolute: number | null
  percent: number | null
  unit: MetricUnit
}

export interface PeriodComparison {
  allowed: boolean
  equalLength: boolean
  currentInProgress: boolean
  metrics: {
    completedCount: MetricDelta
    completionRate: MetricDelta
    plannedHours: MetricDelta
    timerHours: MetricDelta
    focusHours: MetricDelta
    actualHours: MetricDelta
  }
}

const round = (value: number) => Math.round(value * 1000) / 1000

function nonNegative(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : null
}

function datePart(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const part = value.slice(0, 10)
  return isDateString(part) ? part : null
}

function localDateOfIso(value: unknown): string | null {
  if (typeof value !== 'string' || !value.includes('T')) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null
  const local = localDateString(date)
  return isDateString(local) ? local : null
}

function validPeriod(period: StatsPeriod): boolean {
  return Boolean(period)
    && isDateString(period.start)
    && isDateString(period.endExclusive)
    && period.start < period.endExclusive
}

function inPeriod(date: string, period: StatsPeriod): boolean {
  return date >= period.start && date < period.endExclusive
}

function historyTasks(projects: Project[]): Task[] {
  const tasks: Task[] = []
  for (const project of Array.isArray(projects) ? projects : []) {
    if (!project || (project.isSystem && project.id !== inboxId) || project.isTemplate) continue
    for (const stage of Array.isArray(project.stages) ? project.stages : []) {
      if (!stage) continue
      for (const task of Array.isArray(stage.tasks) ? stage.tasks : []) {
        if (task) tasks.push(task)
      }
    }
  }
  return tasks
}

function focusSessionSeconds(session: FocusSession): number {
  const exact = nonNegative(session.seconds)
  if (exact !== null) return exact
  if (!session.completed) return 0
  const minutes = nonNegative(session.minutes)
  return minutes === null ? 0 : minutes * 60
}

export function emptyPeriodMetrics(): PeriodMetrics {
  return {
    completedCount: 0,
    dueCount: 0,
    completedByEndCount: 0,
    completionDenominator: 0,
    completionRate: null,
    plannedHours: 0,
    timerHours: 0,
    focusHours: 0,
    actualHours: 0,
  }
}

/**
 * Compute period metrics from the current project document. Archived projects
 * remain in the history dataset; system and template projects are excluded.
 */
export function computePeriodMetrics(
  projects: Project[],
  timeEntries: TimeEntry[],
  focusSessions: FocusSession[],
  period: StatsPeriod,
): PeriodMetrics {
  if (!validPeriod(period)) return emptyPeriodMetrics()

  let completedCount = 0
  let dueCount = 0
  let completedByEndCount = 0
  let plannedHours = 0
  const seenTaskIds = new Set<string>()
  const completionIds = new Set<string>()

  for (const task of historyTasks(projects)) {
    if (!task.id || seenTaskIds.has(task.id)) continue
    seenTaskIds.add(task.id)

    const completedAt = datePart(task.completedAt)
    if (completedAt && inPeriod(completedAt, period)) {
      completedCount += 1
      completionIds.add(task.id)
    }

    const dueDate = datePart(task.dueDate)
    if (!dueDate || !inPeriod(dueDate, period)) continue
    dueCount += 1
    plannedHours += nonNegative(task.estimatedHours) ?? 0
    if (completedAt && completedAt < period.endExclusive) {
      completedByEndCount += 1
    } else {
      // Due in the period but not completed by the period end: denominator only.
      completionIds.add(task.id)
    }
  }

  const completionDenominator = completionIds.size
  const rawCompletionRate = completionDenominator > 0
    ? completedCount / completionDenominator * 100
    : null
  const completionRate = rawCompletionRate === null
    ? null
    : round(Math.max(0, Math.min(100, rawCompletionRate)))

  let timerSeconds = 0
  for (const entry of Array.isArray(timeEntries) ? timeEntries : []) {
    if (!entry) continue
    const endedAt = localDateOfIso(entry.endedAt)
    if (!endedAt || !inPeriod(endedAt, period)) continue
    timerSeconds += nonNegative(entry.seconds) ?? 0
  }

  let focusSeconds = 0
  for (const session of Array.isArray(focusSessions) ? focusSessions : []) {
    if (!session || session.mode !== 'focus') continue
    const endedAt = localDateOfIso(session.endedAt)
    if (!endedAt || !inPeriod(endedAt, period)) continue
    focusSeconds += focusSessionSeconds(session)
  }

  return {
    completedCount,
    dueCount,
    completedByEndCount,
    completionDenominator,
    completionRate,
    plannedHours: round(plannedHours),
    timerHours: round(timerSeconds / 3600),
    focusHours: round(focusSeconds / 3600),
    actualHours: round((timerSeconds + focusSeconds) / 3600),
  }
}

function metricDelta(
  current: number | null,
  previous: number | null,
  unit: MetricUnit,
  allowed: boolean,
  equalLength: boolean,
  supportsPercent: boolean,
): MetricDelta {
  if (!allowed || current === null || previous === null) {
    return { current, previous, absolute: null, percent: null, unit }
  }
  return {
    current,
    previous,
    absolute: round(current - previous),
    percent: supportsPercent && equalLength && previous > 0
      ? round((current - previous) / previous * 100)
      : null,
    unit,
  }
}

/**
 * Compare adjacent same-kind periods. An in-progress period has no deltas.
 * Percentage change is only available for equal-length periods with a
 * non-zero previous value; completion rate uses percentage points.
 */
export function comparePeriods(
  current: PeriodMetrics,
  previous: PeriodMetrics,
  currentPeriod: StatsPeriod,
  previousPeriod: StatsPeriod,
): PeriodComparison {
  const currentInProgress = currentPeriod.isCurrent
  const allowed = !currentInProgress
  const equalLength = currentPeriod.days > 0
    && currentPeriod.days === previousPeriod.days

  return {
    allowed,
    equalLength,
    currentInProgress,
    metrics: {
      completedCount: metricDelta(current.completedCount, previous.completedCount, 'count', allowed, equalLength, true),
      completionRate: metricDelta(current.completionRate, previous.completionRate, 'percentage-point', allowed, equalLength, false),
      plannedHours: metricDelta(current.plannedHours, previous.plannedHours, 'hours', allowed, equalLength, true),
      timerHours: metricDelta(current.timerHours, previous.timerHours, 'hours', allowed, equalLength, true),
      focusHours: metricDelta(current.focusHours, previous.focusHours, 'hours', allowed, equalLength, true),
      actualHours: metricDelta(current.actualHours, previous.actualHours, 'hours', allowed, equalLength, true),
    },
  }
}
