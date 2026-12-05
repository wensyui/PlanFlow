import { localDateString } from '../date'
import { getStorage } from '../storage'

export const LAST_BACKUP_KEY = 'planflow-v1-last-backup'
export const BACKUP_REMINDER_DISMISSED_KEY = 'planflow-v1-backup-reminder-dismissed'
export const FIRST_SEEN_KEY = 'planflow-v1-first-seen'
export const BACKUP_REMINDER_DAYS = 14

export function readFirstSeenDate(): string | null {
  try {
    return getStorage()?.getItem(FIRST_SEEN_KEY) || null
  } catch {
    return null
  }
}

export function markFirstSeenDate(date = localDateString()): void {
  try {
    getStorage()?.setItem(FIRST_SEEN_KEY, date)
  } catch {
    // ignore
  }
}

export function readLastBackupDate(): string | null {
  try {
    return getStorage()?.getItem(LAST_BACKUP_KEY) || null
  } catch {
    return null
  }
}

export function markBackupExported(date = localDateString()): void {
  try {
    getStorage()?.setItem(LAST_BACKUP_KEY, date)
  } catch {
    // A failed reminder marker must not make export fail.
  }
}

export function readBackupReminderDismissed(): string | null {
  try {
    return getStorage()?.getItem(BACKUP_REMINDER_DISMISSED_KEY) || null
  } catch {
    return null
  }
}

export function dismissBackupReminder(date = localDateString()): void {
  try {
    getStorage()?.setItem(BACKUP_REMINDER_DISMISSED_KEY, date)
  } catch {
    // ignore
  }
}

export function backupDaysSince(lastBackupDate: string | null, today = localDateString()): number | null {
  if (!lastBackupDate) return null
  const last = new Date(`${lastBackupDate}T00:00:00`).getTime()
  const now = new Date(`${today}T00:00:00`).getTime()
  if (!Number.isFinite(last) || !Number.isFinite(now)) return null
  return Math.max(0, Math.round((now - last) / 86400000))
}

export function shouldShowBackupReminder(
  lastBackupDate: string | null,
  today = localDateString(),
  dismissedDate: string | null = null,
  intervalDays = BACKUP_REMINDER_DAYS,
  firstSeenDate: string | null = null,
): boolean {
  if (dismissedDate === today) return false
  const days = lastBackupDate
    ? backupDaysSince(lastBackupDate, today)
    : firstSeenDate
      ? backupDaysSince(firstSeenDate, today)
      : null
  return days !== null && days >= intervalDays
}
