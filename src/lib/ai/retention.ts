import { isDateString } from '../../date'
import type { AiUsageRollupDay } from './types'

/** Canonical raw-detail retention window. SQL uses the same interval. */
export const AI_RAW_RETENTION_MONTHS = 6

export function utcDateString(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`
}

function daysInUtcMonth(year: number, monthIndex: number): number {
  return new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate()
}

/** Subtract whole calendar months in UTC, clamping month-end dates. */
export function subtractUtcMonths(date: Date, months: number): Date {
  if (!Number.isFinite(date.getTime())) return new Date(Number.NaN)
  const wholeMonths = Math.max(0, Math.trunc(months))
  const year = date.getUTCFullYear()
  const month = date.getUTCMonth()
  const day = date.getUTCDate()
  const target = new Date(Date.UTC(year, month - wholeMonths, 1))
  const targetDay = Math.min(day, daysInUtcMonth(target.getUTCFullYear(), target.getUTCMonth()))
  return new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), targetDay))
}

/** First UTC date for which raw events are still authoritative. */
export function aiUsageRawCutoff(now = new Date()): string {
  return utcDateString(subtractUtcMonths(now, AI_RAW_RETENTION_MONTHS))
}

export function isAiUsageRawDay(day: string, now = new Date()): boolean {
  return isDateString(day) && day >= aiUsageRawCutoff(now)
}

export type AiUsageDaySource = 'events' | 'daily'

/**
 * A UTC day is read from raw events during the retention window. Older days
 * use the daily aggregate only after a completed rollup; unrolled days fall
 * back to surviving raw events so a failed rollup cannot hide data.
 */
export function aiUsageDaySource(
  day: string,
  now: Date,
  rollupCompleted: boolean,
): AiUsageDaySource {
  if (isAiUsageRawDay(day, now)) return 'events'
  return rollupCompleted ? 'daily' : 'events'
}

export interface AiUsageCleanupCheck {
  ok: boolean
  reason?: 'invalid_day' | 'inside_retention' | 'rollup_missing' | 'rollup_incomplete' | 'source_changed' | 'already_cleaned'
}

/** Cleanup is allowed only for an old day whose rollup exactly covers the current raw events. */
export function canCleanupAiUsageDay(input: {
  day: string
  now: Date
  rollup: AiUsageRollupDay | null
  currentEventCount: number
}): AiUsageCleanupCheck {
  const { day, now, rollup, currentEventCount } = input
  if (!isDateString(day)) return { ok: false, reason: 'invalid_day' }
  if (isAiUsageRawDay(day, now)) return { ok: false, reason: 'inside_retention' }
  if (!rollup) return { ok: false, reason: 'rollup_missing' }
  if (rollup.status !== 'completed') return { ok: false, reason: 'rollup_incomplete' }
  if (rollup.cleanedAt) return { ok: false, reason: 'already_cleaned' }
  if (!Number.isFinite(currentEventCount) || currentEventCount < 0) return { ok: false, reason: 'source_changed' }
  if (rollup.sourceEvents !== currentEventCount) return { ok: false, reason: 'source_changed' }
  return { ok: true }
}
