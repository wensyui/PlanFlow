import type { CheckinSummary, HourlySummary } from '../types'

export function hourlySummaryKey(month: string, projectId: string, taskId: string): string {
  return `${month}:${projectId}:${taskId}`
}

export function checkinSummaryKey(month: string, taskId: string): string {
  return `${month}:${taskId}`
}

function earlier(a: string, b: string): string {
  if (!a) return b
  if (!b) return a
  return a < b ? a : b
}

function later(a: string, b: string): string {
  if (!a) return b
  if (!b) return a
  return a > b ? a : b
}

export function mergeHourlySummary(existing: HourlySummary | undefined, incoming: HourlySummary): HourlySummary {
  if (!existing) return { ...incoming, entryIds: [...new Set(incoming.entryIds)], entrySeconds: { ...incoming.entrySeconds } }
  const entrySeconds: Record<string, number> = { ...existing.entrySeconds }
  for (const [id, seconds] of Object.entries(incoming.entrySeconds)) {
    const current = entrySeconds[id]
    entrySeconds[id] = typeof current === 'number' ? Math.max(current, seconds) : seconds
  }
  const entryIds = [...new Set([...existing.entryIds, ...incoming.entryIds])]
  for (const id of entryIds) if (typeof entrySeconds[id] !== 'number') entrySeconds[id] = 0
  const withSeconds = Object.values(entrySeconds).some(value => value > 0)
  const seconds = withSeconds
    ? Object.values(entrySeconds).reduce((sum, value) => sum + value, 0)
    : Math.max(existing.seconds, incoming.seconds)
  return {
    id: existing.id,
    month: existing.month,
    projectId: existing.projectId || incoming.projectId,
    stageId: existing.stageId || incoming.stageId,
    taskId: existing.taskId || incoming.taskId,
    projectTitle: existing.projectTitle || incoming.projectTitle,
    stageTitle: existing.stageTitle || incoming.stageTitle,
    taskTitle: existing.taskTitle || incoming.taskTitle,
    seconds,
    entryCount: entryIds.length,
    entryIds,
    entrySeconds,
    absorbedIntoTask: existing.absorbedIntoTask || incoming.absorbedIntoTask,
    firstStartedAt: earlier(existing.firstStartedAt, incoming.firstStartedAt),
    lastEndedAt: later(existing.lastEndedAt, incoming.lastEndedAt),
    generatedAt: later(existing.generatedAt, incoming.generatedAt),
  }
}

export function mergeHourlySummaryLists(...lists: (HourlySummary[] | undefined)[]): HourlySummary[] {
  const map = new Map<string, HourlySummary>()
  for (const list of lists) {
    for (const item of list ?? []) map.set(item.id, mergeHourlySummary(map.get(item.id), item))
  }
  return [...map.values()]
}

export function mergeCheckinSummary(existing: CheckinSummary | undefined, incoming: CheckinSummary): CheckinSummary {
  if (!existing) {
    const dates = [...new Set(incoming.dates)].sort()
    const recordIds = [...new Set(incoming.recordIds)]
    return { ...incoming, dates, recordIds, checkedDays: dates.length, checkedCount: recordIds.length }
  }
  const dates = [...new Set([...existing.dates, ...incoming.dates])].sort()
  const recordIds = [...new Set([...existing.recordIds, ...incoming.recordIds])]
  return {
    id: existing.id,
    month: existing.month,
    taskId: existing.taskId || incoming.taskId,
    taskTitle: existing.taskTitle || incoming.taskTitle,
    checkedDays: dates.length,
    checkedCount: recordIds.length,
    dates,
    recordIds,
    firstDate: earlier(existing.firstDate, incoming.firstDate),
    lastDate: later(existing.lastDate, incoming.lastDate),
    generatedAt: later(existing.generatedAt, incoming.generatedAt),
  }
}

export function mergeCheckinSummaryLists(...lists: (CheckinSummary[] | undefined)[]): CheckinSummary[] {
  const map = new Map<string, CheckinSummary>()
  for (const list of lists) {
    for (const item of list ?? []) map.set(item.id, mergeCheckinSummary(map.get(item.id), item))
  }
  return [...map.values()]
}
