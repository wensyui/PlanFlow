import { isDateString } from '../../date'

export type AiUsagePeriodKind = 'today' | 'week' | 'month' | 'all'

export interface AiUsagePeriod {
  from: string | null
  to: string | null
  localFrom: string | null
  localTo: string | null
}

export interface AiUsagePeriods {
  today: AiUsagePeriod
  week: AiUsagePeriod
  month: AiUsagePeriod
  all: AiUsagePeriod
}

const DAY_MS = 86_400_000

export function isValidTimeZone(value: string): boolean {
  if (!value || value.length > 100) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value }).format(new Date())
    return true
  } catch {
    return false
  }
}

export function resolvedTimeZone(fallback = 'UTC'): string {
  try {
    const value = Intl.DateTimeFormat().resolvedOptions().timeZone
    return value && isValidTimeZone(value) ? value : fallback
  } catch {
    return fallback
  }
}

interface ZonedParts {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

function zonedParts(date: Date, timeZone: string): ZonedParts {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(date)
  const value = (type: string) => Number(parts.find(part => part.type === type)?.value || 0)
  return {
    year: value('year'),
    month: value('month'),
    day: value('day'),
    hour: value('hour'),
    minute: value('minute'),
    second: value('second'),
  }
}

function dateKeyFromParts(parts: ZonedParts): string {
  return `${String(parts.year).padStart(4, '0')}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`
}

export function localDateKey(value: string | Date, timeZone: string): string {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  try {
    return dateKeyFromParts(zonedParts(date, timeZone))
  } catch {
    return ''
  }
}

function addDays(dateKey: string, days: number): string {
  const [year, month, day] = dateKey.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day + days))
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`
}

/** Convert a local calendar date at 00:00 to the UTC instant. */
export function localDayStart(dateKey: string, timeZone: string): Date {
  const [year, month, day] = dateKey.split('-').map(Number)
  const target = Date.UTC(year, month - 1, day, 0, 0, 0)
  let guess = target
  for (let index = 0; index < 4; index += 1) {
    const parts = zonedParts(new Date(guess), timeZone)
    const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second)
    const correction = target - asUtc
    if (correction === 0) break
    guess += correction
  }
  return new Date(guess)
}

function localPeriod(fromKey: string, toKeyExclusive: string, timeZone: string): AiUsagePeriod {
  return {
    from: localDayStart(fromKey, timeZone).toISOString(),
    to: localDayStart(toKeyExclusive, timeZone).toISOString(),
    localFrom: fromKey,
    localTo: addDays(toKeyExclusive, -1),
  }
}

function mondayOf(dateKey: string): string {
  const [year, month, day] = dateKey.split('-').map(Number)
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay()
  return addDays(dateKey, -((weekday + 6) % 7))
}

function firstOfMonth(dateKey: string): string {
  return `${dateKey.slice(0, 7)}-01`
}

function nextMonth(dateKey: string): string {
  const [year, month] = dateKey.split('-').map(Number)
  const next = new Date(Date.UTC(year, month, 1))
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}-01`
}

export function aiUsagePeriods(now: Date, timeZone: string): AiUsagePeriods {
  const today = localDateKey(now, timeZone)
  const tomorrow = addDays(today, 1)
  const weekStart = mondayOf(today)
  const weekEnd = addDays(weekStart, 7)
  const monthStart = firstOfMonth(today)
  const monthEnd = nextMonth(today)
  return {
    today: localPeriod(today, tomorrow, timeZone),
    week: localPeriod(weekStart, weekEnd, timeZone),
    month: localPeriod(monthStart, monthEnd, timeZone),
    all: { from: null, to: null, localFrom: null, localTo: null },
  }
}

export function recentLocalDateKeys(now: Date, timeZone: string, count: number): string[] {
  const today = localDateKey(now, timeZone)
  const safeCount = Math.max(1, Math.min(90, Math.trunc(count)))
  return Array.from({ length: safeCount }, (_, index) => addDays(today, -(safeCount - 1 - index)))
}

export function localDateRangeForUtcDays(fromDate: string | null, toDate: string | null, timeZone: string): { from: string | null; to: string | null } {
  if (!fromDate || !toDate) return { from: null, to: null }
  if (!isDateString(fromDate) || !isDateString(toDate)) return { from: null, to: null }
  return {
    from: localDayStart(fromDate, timeZone).toISOString(),
    to: localDayStart(addDays(toDate, 1), timeZone).toISOString(),
  }
}

export function utcDayBounds(day: string): { from: string; to: string } {
  const [year, month, date] = day.split('-').map(Number)
  const start = Date.UTC(year, month - 1, date)
  return { from: new Date(start).toISOString(), to: new Date(start + DAY_MS).toISOString() }
}
