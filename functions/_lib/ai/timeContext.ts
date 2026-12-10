import { dateFromDayNumber, dateToDayNumber, isDateString } from '../../../src/date'

export interface AiTimeContext {
  timeZone: string
  today: string
  tomorrow: string
  afterTomorrow: string
  weekStart: string
  text: string
}

const WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六']
const MAX_TIME_ZONE_CHARS = 64

function dayOf(dateString: string): number {
  return dateToDayNumber(dateString) ?? 0
}

function addDays(dateString: string, days: number): string {
  return dateFromDayNumber(dayOf(dateString) + days)
}

function weekdayOf(dateString: string): string {
  return WEEKDAYS[new Date(dayOf(dateString) * 86_400_000).getUTCDay()] ?? ''
}

function localDateInZone(now: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const value: Record<string, string> = {}
  for (const part of parts) value[part.type] = part.value
  const candidate = `${value.year}-${value.month}-${value.day}`
  return isDateString(candidate) ? candidate : now.toISOString().slice(0, 10)
}

/**
 * Resolves the trusted clock and calendar context for one model request.
 * Client-supplied time zones are validated by `Intl`; unsupported values fall
 * back to UTC instead of failing the chat.
 */
export function resolveAiTimeContext(now: Date, rawTimeZone: unknown): AiTimeContext {
  const requested = typeof rawTimeZone === 'string' ? rawTimeZone.trim() : ''
  let timeZone = 'UTC'
  if (requested && requested.length <= MAX_TIME_ZONE_CHARS) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: requested }).format(now)
      timeZone = requested
    } catch {
      timeZone = 'UTC'
    }
  }
  const today = localDateInZone(now, timeZone)
  const tomorrow = addDays(today, 1)
  const afterTomorrow = addDays(today, 2)
  const weekdayIndex = new Date(dayOf(today) * 86_400_000).getUTCDay()
  const daysSinceMonday = (weekdayIndex + 6) % 7
  const weekStart = addDays(today, -daysSinceMonday)
  return {
    timeZone,
    today,
    tomorrow,
    afterTomorrow,
    weekStart,
    text: [
      `服务端当前 UTC 时间：${now.toISOString()}。`,
      `用户时区：${timeZone}。用户本地日期：${today}（${weekdayOf(today)}）。`,
      `相对日期：今天 ${today}，明天 ${tomorrow}，后天 ${afterTomorrow}，本周一 ${weekStart}。`,
    ].join('\n'),
  }
}
