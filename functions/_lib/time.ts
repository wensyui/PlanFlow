export interface LocalDateTime {
  date: string
  hour: number
  minute: number
}

export function isValidTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value }).format(new Date())
    return true
  } catch {
    return false
  }
}

/** Return the local calendar date and h23 hour for a subscription timezone. */
export function localDateTimeForZone(instant: Date, timeZone: string): LocalDateTime | null {
  const zone = isValidTimeZone(timeZone) ? timeZone : 'UTC'
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(instant)
    const value = (type: string) => parts.find(part => part.type === type)?.value
    const year = value('year')
    const month = value('month')
    const day = value('day')
    const hour = Number(value('hour'))
    const minute = Number(value('minute'))
    if (!year || !month || !day || !Number.isFinite(hour) || !Number.isFinite(minute)) return null
    return { date: `${year}-${month}-${day}`, hour, minute }
  } catch {
    return null
  }
}
