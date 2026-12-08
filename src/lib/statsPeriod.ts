import { dateFromDayNumber, dateToDayNumber, isDateString, localDateString } from '../date'
import { weekStartOf } from './reviews'

export type StatsPeriodKind = 'week' | 'month'

export interface StatsPeriod {
  kind: StatsPeriodKind
  start: string
  endExclusive: string
  label: string
  days: number
  isCurrent: boolean
}

const MAX_WEEK_SHIFT = 5200
const MAX_MONTH_SHIFT = 1200
const MAX_RECENT_PERIODS = 120

function normalizeKind(kind: StatsPeriodKind): StatsPeriodKind {
  return kind === 'month' ? 'month' : 'week'
}

function normalizeToday(today?: string): string {
  return today && isDateString(today) ? today : localDateString()
}

function normalizeAnchor(anchor: string, fallback: string): string {
  return isDateString(anchor) ? anchor : fallback
}

function monthStart(anchor: string): string {
  return `${anchor.slice(0, 7)}-01`
}

function nextMonthStart(start: string): string {
  const [yearText, monthText] = start.split('-')
  const year = Number(yearText)
  const month = Number(monthText)
  if (!Number.isFinite(year) || !Number.isFinite(month)) return start
  if (month === 12) return `${String(year + 1).padStart(4, '0')}-01-01`
  return `${String(year).padStart(4, '0')}-${String(month + 1).padStart(2, '0')}-01`
}

function endInclusive(start: string, endExclusive: string): string {
  const endDay = dateToDayNumber(endExclusive)
  return endDay === null ? endExclusive : dateFromDayNumber(endDay - 1)
}

function buildPeriod(kind: StatsPeriodKind, anchor: string, today: string): StatsPeriod | null {
  const start = kind === 'month' ? monthStart(anchor) : weekStartOf(anchor)
  const startDay = dateToDayNumber(start)
  if (startDay === null) return null

  const endExclusive = kind === 'month' ? nextMonthStart(start) : dateFromDayNumber(startDay + 7)
  const endDay = dateToDayNumber(endExclusive)
  if (endDay === null || endDay <= startDay) return null

  return {
    kind,
    start,
    endExclusive,
    label: kind === 'month' ? start.slice(0, 7) : `${start} ~ ${endInclusive(start, endExclusive)}`,
    days: endDay - startDay,
    isCurrent: today >= start && today < endExclusive,
  }
}

function fallbackPeriod(kind: StatsPeriodKind): StatsPeriod {
  const start = kind === 'month' ? '1970-01-01' : '1970-01-05'
  const endExclusive = kind === 'month' ? '1970-02-01' : '1970-01-12'
  return {
    kind,
    start,
    endExclusive,
    label: kind === 'month' ? start.slice(0, 7) : `${start} ~ ${endInclusive(start, endExclusive)}`,
    days: kind === 'month' ? 31 : 7,
    isCurrent: false,
  }
}

/**
 * Build a local-calendar week/month period. Invalid anchors fall back to
 * `today`; invalid `today` falls back to the device's local date.
 */
export function periodFor(
  kind: StatsPeriodKind,
  anchorDate: string,
  today = localDateString(),
): StatsPeriod {
  const safeKind = normalizeKind(kind)
  const safeToday = normalizeToday(today)
  const anchor = normalizeAnchor(anchorDate, safeToday)
  const period = buildPeriod(safeKind, anchor, safeToday)
  if (period) return period
  return buildPeriod(safeKind, safeToday, safeToday) ?? fallbackPeriod(safeKind)
}

/**
 * Move a period anchor by whole periods. Week anchors become the Monday of
 * the resulting week; month anchors become the first day of the month.
 */
export function shiftAnchor(kind: StatsPeriodKind, anchorDate: string, delta: number): string {
  const safeKind = normalizeKind(kind)
  const fallback = localDateString()
  const anchor = normalizeAnchor(anchorDate, fallback)
  const steps = Number.isFinite(delta) ? Math.trunc(delta) : 0

  if (safeKind === 'week') {
    const start = weekStartOf(anchor)
    const startDay = dateToDayNumber(start)
    if (startDay === null) return fallback
    const clamped = Math.max(-MAX_WEEK_SHIFT, Math.min(MAX_WEEK_SHIFT, steps))
    const result = dateFromDayNumber(startDay + clamped * 7)
    return isDateString(result) ? result : fallback
  }

  const start = monthStart(anchor)
  const [yearText, monthText] = start.split('-')
  const year = Number(yearText)
  const month = Number(monthText)
  if (!Number.isFinite(year) || !Number.isFinite(month)) return fallback
  const clamped = Math.max(-MAX_MONTH_SHIFT, Math.min(MAX_MONTH_SHIFT, steps))
  const totalMonths = year * 12 + (month - 1) + clamped
  const nextYear = Math.floor(totalMonths / 12)
  const nextMonth = totalMonths - nextYear * 12
  const result = `${String(nextYear).padStart(4, '0')}-${String(nextMonth + 1).padStart(2, '0')}-01`
  return isDateString(result) ? result : fallback
}

export function previousPeriod(period: StatsPeriod, today = localDateString()): StatsPeriod {
  return periodFor(period.kind, shiftAnchor(period.kind, period.start, -1), today)
}

export function nextPeriod(period: StatsPeriod, today = localDateString()): StatsPeriod {
  return periodFor(period.kind, shiftAnchor(period.kind, period.start, 1), today)
}

/**
 * Return up to `count` periods ending at the selected period, oldest first.
 * The selected period is always the last item when count > 0.
 */
export function recentPeriods(
  kind: StatsPeriodKind,
  anchorDate: string,
  count: number,
  today = localDateString(),
): StatsPeriod[] {
  const safeKind = normalizeKind(kind)
  const safeToday = normalizeToday(today)
  const normalizedCount = Number.isFinite(count)
    ? Math.max(0, Math.min(MAX_RECENT_PERIODS, Math.trunc(count)))
    : 0
  if (normalizedCount === 0) return []

  const end = periodFor(safeKind, anchorDate, safeToday)
  const periods: StatsPeriod[] = []
  for (let index = normalizedCount - 1; index >= 0; index -= 1) {
    const anchor = shiftAnchor(safeKind, end.start, -index)
    periods.push(periodFor(safeKind, anchor, safeToday))
  }
  return periods
}
