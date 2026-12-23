import type { PlanMeta, Tombstone, TombstoneKind } from '../types'

export const TOMBSTONE_RETENTION_DAYS = 180
export const TOMBSTONE_MAX = 5000

const DAY_MS = 24 * 60 * 60 * 1000

export function tombstoneKey(item: Pick<Tombstone, 'kind' | 'id'>): string {
  return `${item.kind}:${item.id}`
}

export function mergeTombstones(...lists: (Tombstone[] | undefined)[]): Tombstone[] {
  const map = new Map<string, Tombstone>()
  for (const list of lists) {
    for (const item of list ?? []) {
      if (!item || !item.id || !item.kind || !item.deletedAt) continue
      const key = tombstoneKey(item)
      const current = map.get(key)
      if (!current || item.deletedAt > current.deletedAt) map.set(key, item)
    }
  }
  return [...map.values()]
}

export function pruneTombstones(list: Tombstone[] | undefined, now = Date.now()): Tombstone[] {
  const cutoff = now - TOMBSTONE_RETENTION_DAYS * DAY_MS
  const kept = (list ?? []).filter(item => {
    const time = new Date(item.deletedAt).getTime()
    if (!Number.isFinite(time)) return false
    return time >= cutoff
  })
  kept.sort((a, b) => a.deletedAt.localeCompare(b.deletedAt))
  return kept.length > TOMBSTONE_MAX ? kept.slice(kept.length - TOMBSTONE_MAX) : kept
}

export function addTombstones(meta: PlanMeta, items: { id: string; kind: TombstoneKind }[], now = new Date().toISOString()): PlanMeta {
  if (items.length === 0) return { ...meta, tombstones: pruneTombstones(meta.tombstones) }
  const next = mergeTombstones(
    meta.tombstones,
    items.map(item => ({ id: item.id, kind: item.kind, deletedAt: now })),
  )
  return { ...meta, tombstones: pruneTombstones(next, new Date(now).getTime()) }
}

export function tombstoneIdSet(meta: PlanMeta | null | undefined, kind: TombstoneKind): Set<string> {
  return new Set((meta?.tombstones ?? []).filter(item => item.kind === kind).map(item => item.id))
}

export function isTombstoned(item: { id: string; copiedFrom?: string }, ids: Set<string>): boolean {
  return ids.has(item.id) || Boolean(item.copiedFrom && ids.has(item.copiedFrom))
}

export function filterTombstonedMeta(meta: PlanMeta): PlanMeta {
  const dayIds = tombstoneIdSet(meta, 'importantDay')
  const timeIds = tombstoneIdSet(meta, 'timeEntry')
  const focusIds = tombstoneIdSet(meta, 'focusSession')
  const checkinRecordIds = tombstoneIdSet(meta, 'checkinRecord')
  const checkinTaskIds = tombstoneIdSet(meta, 'checkinTask')
  const reviewIds = tombstoneIdSet(meta, 'review')
  return {
    ...meta,
    importantDays: meta.importantDays?.filter(item => !isTombstoned(item, dayIds)),
    timeEntries: meta.timeEntries.filter(item => !isTombstoned(item, timeIds)),
    focusSessions: meta.focusSessions.filter(item => !isTombstoned(item, focusIds)),
    checkinRecords: meta.checkinRecords.filter(item => !isTombstoned(item, checkinRecordIds)),
    checkinTasks: meta.checkinTasks.filter(item => !isTombstoned(item, checkinTaskIds)),
    // A deleted check-in task must not leave aggregate rows that still count
    // its historical records in "累计打卡" statistics.
    checkinSummaries: (meta.checkinSummaries ?? []).filter(item => !checkinTaskIds.has(item.taskId)),
    reviews: meta.reviews.filter(item => !isTombstoned(item, reviewIds)),
  }
}

export function withoutTombstonedProjects(projects: ProjectLike[], meta: PlanMeta | null | undefined): ProjectLike[] {
  const ids = tombstoneIdSet(meta, 'project')
  return projects.filter(project => !ids.has(project.id))
}

interface ProjectLike { id: string }

/** Remove tombstones for objects explicitly restored by the user. */
export function releaseTombstonesForRestore(meta: PlanMeta, projectIds: Set<string>, timeIds: Set<string>, focusIds: Set<string>, checkinRecordIds: Set<string>, checkinTaskIds: Set<string>, reviewIds: Set<string>, dayIds = new Set<string>()): PlanMeta {
  const kept = (meta.tombstones ?? []).filter(item => {
    if (item.kind === 'project') return !projectIds.has(item.id)
    if (item.kind === 'timeEntry') return !timeIds.has(item.id)
    if (item.kind === 'focusSession') return !focusIds.has(item.id)
    if (item.kind === 'checkinRecord') return !checkinRecordIds.has(item.id)
    if (item.kind === 'importantDay') return !dayIds.has(item.id)
    if (item.kind === 'checkinTask') return !checkinTaskIds.has(item.id)
    return !reviewIds.has(item.id)
  })
  return { ...meta, tombstones: kept }
}
