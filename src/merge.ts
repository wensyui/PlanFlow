import { mergeReminders } from './lib/reminders'
import type { ActivePomodoro, PlanMeta, PomodoroSettings, Project, TimeEntry, Tombstone } from './types'
import { PLAN_META_PROJECT_ID } from './types'
import { valuesEqual } from './stableJson'
import { resolveActiveTimers } from './lib/timer'
import { manualActualHours, timedHours, totalActualHours } from './lib/actualHours'
import { filterTombstonedMeta, isTombstoned, mergeTombstones, pruneTombstones } from './lib/tombstones'
import { mergeCheckinSummaryLists, mergeHourlySummaryLists } from './lib/summaries'
import { mergeOverdueMarks } from './lib/overdue'

export interface MergeConflict {
  id: string
  base: Project | null
  local: Project | null
  remote: Project | null
}

export interface MergeResult {
  merged: Project[]
  conflicts: MergeConflict[]
  metaCopies?: number
  timerConflicts?: number
}

export type IdFactory = () => string

const defaultMakeId: IdFactory = () => `meta-copy-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

function sameProject(a: Project | null, b: Project | null): boolean {
  return valuesEqual(a, b)
}

function sameValue(a: unknown, b: unknown): boolean {
  return valuesEqual(a, b)
}

function defaultMeta(): PlanMeta {
  return {
    schemaVersion: 1,
    reviews: [],
    timeEntries: [],
    focusSessions: [],
    activeTimer: null,
    activePomodoro: null,
    pomodoroSettings: { focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15, longBreakEvery: 4 },
    checkinTasks: [],
    checkinRecords: [],
    tombstones: [],
    hourlySummaries: [],
    checkinSummaries: [],
    overdueMarks: [],
  }
}

function mergeById<T extends { id: string }>(
  base: T[] | undefined,
  local: T[] | undefined,
  remote: T[] | undefined,
  makeId: IdFactory,
  preserveOneSided = false,
): { items: T[]; copies: number } {
  const baseMap = new Map((base ?? []).map(item => [item.id, item]))
  const localMap = new Map((local ?? []).map(item => [item.id, item]))
  const remoteMap = new Map((remote ?? []).map(item => [item.id, item]))
  const ids = new Set<string>([...localMap.keys(), ...remoteMap.keys()])
  const result: T[] = []
  let copies = 0

  for (const id of ids) {
    const baseItem = baseMap.get(id)
    const localItem = localMap.get(id)
    const remoteItem = remoteMap.get(id)
    if (preserveOneSided && (localItem === undefined) !== (remoteItem === undefined)) {
      const present = localItem ?? remoteItem
      if (present) result.push(present)
      continue
    }
    if (sameValue(localItem, remoteItem)) {
      if (localItem) result.push(localItem)
      continue
    }
    if (sameValue(localItem, baseItem)) {
      if (remoteItem) result.push(remoteItem)
      continue
    }
    if (sameValue(remoteItem, baseItem)) {
      if (localItem) result.push(localItem)
      continue
    }
    if (localItem) result.push(localItem)
    if (remoteItem) {
      result.push({ ...remoteItem, id: makeId(), copiedFrom: id })
      copies += 1
    }
  }

  return { items: result, copies }
}

function mergeMetaValue(base: PlanMeta | undefined, local: PlanMeta | undefined, remote: PlanMeta | undefined, makeId: IdFactory, tombstones: Tombstone[], preserveOneSided = false) {
  const baseMeta = base ?? defaultMeta()
  const localMeta = local ?? defaultMeta()
  const remoteMeta = remote ?? defaultMeta()
  let copies = 0
  const timeTombstones = new Set(tombstones.filter(item => item.kind === 'timeEntry').map(item => item.id))
  const focusTombstones = new Set(tombstones.filter(item => item.kind === 'focusSession').map(item => item.id))
  const checkinRecordTombstones = new Set(tombstones.filter(item => item.kind === 'checkinRecord').map(item => item.id))
  const checkinTaskTombstones = new Set(tombstones.filter(item => item.kind === 'checkinTask').map(item => item.id))
  const reviewTombstones = new Set(tombstones.filter(item => item.kind === 'review').map(item => item.id))

  const reviews = mergeById(baseMeta.reviews, localMeta.reviews, remoteMeta.reviews, makeId, preserveOneSided)
  const timeEntries = mergeById(baseMeta.timeEntries, localMeta.timeEntries, remoteMeta.timeEntries, makeId, preserveOneSided)
  const focusSessions = mergeById(baseMeta.focusSessions, localMeta.focusSessions, remoteMeta.focusSessions, makeId, preserveOneSided)
  const importantDays = mergeById(baseMeta.importantDays, localMeta.importantDays, remoteMeta.importantDays, makeId, preserveOneSided)
  copies += importantDays.copies
  const checkinTasks = mergeById(baseMeta.checkinTasks, localMeta.checkinTasks, remoteMeta.checkinTasks, makeId, preserveOneSided)
  const checkinRecords = mergeById(baseMeta.checkinRecords, localMeta.checkinRecords, remoteMeta.checkinRecords, makeId, preserveOneSided)
  copies += reviews.copies + timeEntries.copies + focusSessions.copies + checkinTasks.copies + checkinRecords.copies

  const keptReviews = reviews.items.filter(item => !isTombstoned(item, reviewTombstones))
  const keptTimeEntries = timeEntries.items.filter(item => !isTombstoned(item, timeTombstones))
  const keptFocusSessions = focusSessions.items.filter(item => !isTombstoned(item, focusTombstones))
  const mergedCheckinTasks = checkinTasks.items
    .filter(item => !isTombstoned(item, checkinTaskTombstones))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  const checkinTaskIds = new Set(mergedCheckinTasks.map(item => item.id))
  const taskSources = new Map([...(baseMeta.checkinTasks ?? []), ...(localMeta.checkinTasks ?? []), ...(remoteMeta.checkinTasks ?? [])].map(item => [item.id, item]))
  const deletedTaskCopies = new Map<string, string>()
  const keptRecords = checkinRecords.items
    .filter(record => !isTombstoned(record, checkinRecordTombstones))
    .map(record => {
      if (checkinTaskIds.has(record.taskId)) return record
      let copyId = deletedTaskCopies.get(record.taskId)
      if (!copyId) {
        const source = taskSources.get(record.taskId)
        copyId = makeId()
        while (checkinTaskIds.has(copyId)) copyId = makeId()
        checkinTaskIds.add(copyId)
        deletedTaskCopies.set(record.taskId, copyId)
        copies += 1
        mergedCheckinTasks.push({
          id: copyId,
          title: `${source?.title || '已删除的常驻任务'}（同步保留）`,
          description: source?.description || '任务在另一台设备被删除，但同步记录中仍有打卡，已保留副本。',
          startDate: source?.startDate || '',
          endDate: source?.endDate || '',
          createdAt: source?.createdAt || record.checkedAt,
          updatedAt: record.checkedAt,
          copiedFrom: record.taskId,
        })
      }
      return { ...record, taskId: copyId }
    })

  const pickActive = <T extends ActivePomodoro>(oldValue: T | null, localValue: T | null, remoteValue: T | null): T | null => {
    if (sameValue(localValue, remoteValue)) return localValue
    if (sameValue(localValue, oldValue)) return remoteValue
    if (sameValue(remoteValue, oldValue)) return localValue
    if (!localValue) return remoteValue
    if (!remoteValue) return localValue
    return String(localValue.startedAt) >= String(remoteValue.startedAt) ? localValue : remoteValue
  }
  const timerResolution = resolveActiveTimers(baseMeta.activeTimer, localMeta.activeTimer, remoteMeta.activeTimer, makeId)
  const mergedTimeEntries = [...keptTimeEntries]
  for (const entry of timerResolution.archived) {
    if (!mergedTimeEntries.some(item => item.id === entry.id)) mergedTimeEntries.push(entry)
  }

  const settings = (['focusMinutes', 'shortBreakMinutes', 'longBreakMinutes', 'longBreakEvery'] as (keyof PomodoroSettings)[]).reduce((result, key) => {
    result[key] = localMeta.pomodoroSettings[key] !== baseMeta.pomodoroSettings[key]
      ? localMeta.pomodoroSettings[key]
      : remoteMeta.pomodoroSettings[key]
    return result
  }, { ...baseMeta.pomodoroSettings })
  const overdueMarks = mergeOverdueMarks(baseMeta.overdueMarks, localMeta.overdueMarks, remoteMeta.overdueMarks)

  const meta: PlanMeta = {
    schemaVersion: 1,
    reviews: keptReviews.sort((a, b) => b.weekStart.localeCompare(a.weekStart) || b.createdAt.localeCompare(a.createdAt)),
    timeEntries: mergedTimeEntries.sort((a, b) => b.endedAt.localeCompare(a.endedAt)),
    focusSessions: keptFocusSessions.sort((a, b) => b.endedAt.localeCompare(a.endedAt)),
    activeTimer: timerResolution.activeTimer,
    activePomodoro: pickActive<ActivePomodoro>(baseMeta.activePomodoro, localMeta.activePomodoro, remoteMeta.activePomodoro),
    pomodoroSettings: settings,
    reminderSettings: mergeReminders(baseMeta.reminderSettings, localMeta.reminderSettings, remoteMeta.reminderSettings),
    // Deletion wins for the task, but a concurrent remote check-in is preserved under a
    // visible "sync kept" copy instead of being silently discarded.
    checkinTasks: mergedCheckinTasks.sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    checkinRecords: keptRecords.sort((a, b) => b.checkedAt.localeCompare(a.checkedAt)),
    tombstones: pruneTombstones(tombstones),
    hourlySummaries: mergeHourlySummaryLists(baseMeta.hourlySummaries, localMeta.hourlySummaries, remoteMeta.hourlySummaries),
    checkinSummaries: mergeCheckinSummaryLists(baseMeta.checkinSummaries, localMeta.checkinSummaries, remoteMeta.checkinSummaries),
    importantDays: importantDays.items,
    overdueMarks,
    ...(baseMeta.legacyReviewsMigrated || localMeta.legacyReviewsMigrated || remoteMeta.legacyReviewsMigrated ? { legacyReviewsMigrated: true } : {}),
  }
  return { meta: filterTombstonedMeta(meta), copies, timerConflicts: timerResolution.archived.length }
}

function mergeMetaProject(base: Project | null, local: Project | null, remote: Project | null, makeId: IdFactory, tombstones: Tombstone[], preserveOneSided = false): { project: Project | null; copies: number; timerConflicts: number } {
  const finalize = (project: Project | null): Project | null => {
    if (!project?.planflowMeta) return project
    const mergedTombstones = pruneTombstones(mergeTombstones(project.planflowMeta.tombstones, tombstones))
    return { ...project, planflowMeta: filterTombstonedMeta({ ...project.planflowMeta, tombstones: mergedTombstones }) }
  }
  if (sameProject(local, remote)) return { project: finalize(local), copies: 0, timerConflicts: 0 }
  if (preserveOneSided) {
    const source = local ?? remote
    if (!source) return { project: null, copies: 0, timerConflicts: 0 }
    const merged = mergeMetaValue(base?.planflowMeta, local?.planflowMeta, remote?.planflowMeta, makeId, tombstones, true)
    const clone = JSON.parse(JSON.stringify(source)) as Project
    const project = finalize({ ...clone, planflowMeta: merged.meta })
    return { project, copies: merged.copies, timerConflicts: merged.timerConflicts }
  }
  if (sameProject(local, base)) return { project: finalize(remote), copies: 0, timerConflicts: 0 }
  if (sameProject(remote, base)) return { project: finalize(local), copies: 0, timerConflicts: 0 }
  const source = local ?? remote
  if (!source) return { project: null, copies: 0, timerConflicts: 0 }
  const merged = mergeMetaValue(base?.planflowMeta, local?.planflowMeta, remote?.planflowMeta, makeId, tombstones)
  const clone = JSON.parse(JSON.stringify(source)) as Project
  clone.planflowMeta = merged.meta
  return { project: clone, copies: merged.copies, timerConflicts: merged.timerConflicts }
}

/** Apply conflict time entries to actualHours once, then mark them applied. */
export function applyPendingTimerEntries(projects: Project[]): Project[] {
  const metaIndex = projects.findIndex(project => project.id === PLAN_META_PROJECT_ID)
  if (metaIndex < 0) return projects
  const meta = projects[metaIndex].planflowMeta
  if (!meta) return projects
  const pending = meta.timeEntries.filter(entry => entry.source === 'timer-conflict' && entry.actualHoursApplied === false)
  if (pending.length === 0) return projects
  const pendingByTask = new Map<string, number>()
  for (const entry of pending) pendingByTask.set(entry.taskId, (pendingByTask.get(entry.taskId) ?? 0) + entry.seconds / 3600)
  let next = projects
  for (const [taskId, pendingSeconds] of pendingByTask) {
    const projectIndex = next.findIndex(project => project.stages.some(stage => stage.tasks.some(task => task.id === taskId)))
    if (projectIndex < 0) continue
    const project = next[projectIndex]
    const stageIndex = project.stages.findIndex(stage => stage.tasks.some(task => task.id === taskId))
    const stage = project.stages[stageIndex]
    const taskIndex = stage.tasks.findIndex(task => task.id === taskId)
    const task = stage.tasks[taskIndex]
    const timed = timedHours(meta.timeEntries, taskId)
    const manual = typeof task.manualActualHours === 'number' ? manualActualHours(task, meta.timeEntries) : Math.max(0, Math.round((((task.actualHours ?? 0) - (timed - pendingSeconds))) * 1000) / 1000)
    const tasks = stage.tasks.map((item, index) => index === taskIndex ? { ...item, manualActualHours: manual, actualHours: totalActualHours(manual, timed) } : item)
    const stages = project.stages.map((item, index) => index === stageIndex ? { ...item, tasks } : item)
    next = next.map((item, index) => index === projectIndex ? { ...item, stages } : item)
  }
  const applied = new Set(pending.map(entry => entry.id))
  const record = next[metaIndex]
  if (record?.planflowMeta) {
    const timeEntries: TimeEntry[] = record.planflowMeta.timeEntries.map(entry => applied.has(entry.id) ? { ...entry, actualHoursApplied: true } : entry)
    next = next.map((project, index) => index === metaIndex ? { ...project, planflowMeta: { ...record.planflowMeta!, timeEntries } } : project)
  }
  return next
}

/**
 * Project-level three-way merge.
 * - Only one side changed -> take that side.
 * - Both changed identically -> take one.
 * - Both changed differently -> record a conflict and keep local in the merged list.
 * The data model is nested; projects are identified by their top-level id.
 * The reserved meta record is merged field-by-field so review/timer histories
 * are never silently discarded.
 */
export function mergeProjectDocuments(
  base: Project[] | null,
  local: Project[],
  remote: Project[],
  makeId: IdFactory = defaultMakeId,
  preserveOneSided = false,
): MergeResult {
  const baseMap = new Map((base ?? []).map(item => [item.id, item]))
  const localMap = new Map(local.map(item => [item.id, item]))
  const remoteMap = new Map(remote.map(item => [item.id, item]))
  const ids = new Set<string>([...baseMap.keys(), ...localMap.keys(), ...remoteMap.keys()])
  const tombstones = mergeTombstones(
    baseMap.get(PLAN_META_PROJECT_ID)?.planflowMeta?.tombstones,
    localMap.get(PLAN_META_PROJECT_ID)?.planflowMeta?.tombstones,
    remoteMap.get(PLAN_META_PROJECT_ID)?.planflowMeta?.tombstones,
  )
  const deletedProjectIds = new Set(tombstones.filter(item => item.kind === 'project').map(item => item.id))
  const conflicts: MergeConflict[] = []
  const resolved = new Map<string, Project | null>()
  let metaCopies = 0
  let timerConflicts = 0

  for (const id of ids) {
    const baseItem = baseMap.get(id) ?? null
    const localItem = localMap.get(id) ?? null
    const remoteItem = remoteMap.get(id) ?? null

    if (id === PLAN_META_PROJECT_ID) {
      const result = mergeMetaProject(baseItem, localItem, remoteItem, makeId, tombstones, preserveOneSided)
      resolved.set(id, result.project)
      metaCopies += result.copies
      timerConflicts += result.timerConflicts
      continue
    }

    if (deletedProjectIds.has(id)) { resolved.set(id, null); continue }

    if (preserveOneSided && (localItem === null) !== (remoteItem === null)) {
      resolved.set(id, localItem ?? remoteItem)
      continue
    }

    if (sameProject(localItem, remoteItem)) { resolved.set(id, localItem); continue }
    if (sameProject(localItem, baseItem)) { resolved.set(id, remoteItem); continue }
    if (sameProject(remoteItem, baseItem)) { resolved.set(id, localItem); continue }

    conflicts.push({ id, base: baseItem, local: localItem, remote: remoteItem })
    resolved.set(id, localItem)
  }

  const merged: Project[] = []
  const seen = new Set<string>()
  for (const item of local) {
    if (seen.has(item.id)) continue
    seen.add(item.id)
    const value = resolved.get(item.id)
    if (value) merged.push(value)
  }
  for (const item of remote) {
    if (seen.has(item.id)) continue
    seen.add(item.id)
    const value = resolved.get(item.id)
    if (value) merged.push(value)
  }
  for (const [id, value] of resolved) {
    if (value && !seen.has(id)) { merged.push(value); seen.add(id) }
  }

  return { merged: applyPendingTimerEntries(merged), conflicts, metaCopies, timerConflicts }
}

function uniqueId(makeId: IdFactory, used: Set<string>): string {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const id = makeId()
    if (id && !used.has(id)) { used.add(id); return id }
  }
  const fallback = `copy-${Date.now()}-${used.size + 1}`
  used.add(fallback)
  return fallback
}

/**
 * Deep-copy a project and regenerate every id (project, stage, task, subtask,
 * note, resource). The model has no cross-project id references; nested
 * entities are contained by their parent, so containment stays valid.
 */
export function duplicateProject(
  project: Project,
  makeId: IdFactory,
  titleSuffix: string,
  used: Set<string> = new Set<string>(),
): Project {
  const clone = JSON.parse(JSON.stringify(project)) as Project
  clone.id = uniqueId(makeId, used)
  clone.title = `${project.title}${titleSuffix}`
  clone.isDemo = false
  for (const stage of clone.stages) {
    stage.id = uniqueId(makeId, used)
    for (const task of stage.tasks) {
      task.id = uniqueId(makeId, used)
      delete task.checkinId
      regenerateSubtaskIds(task.subtasks, makeId, used)
      for (const note of task.notes) note.id = uniqueId(makeId, used)
      for (const resource of task.resources) resource.id = uniqueId(makeId, used)
      const focusSeconds = Math.max(0, task.focusSeconds ?? 0)
      if (focusSeconds > 0) {
        task.actualHours = Math.max(0, Math.round(((task.actualHours ?? 0) - focusSeconds / 3600) * 1000) / 1000)
        delete task.focusSeconds
      }
    }
  }
  return clone
}

function regenerateSubtaskIds(nodes: Project['stages'][number]['tasks'][number]['subtasks'], makeId: IdFactory, used: Set<string>): void {
  for (const node of nodes) {
    node.id = uniqueId(makeId, used)
    if (node.children?.length) regenerateSubtaskIds(node.children, makeId, used)
  }
}

/**
 * Resolve every conflict by keeping local data and appending a deep copy of
 * the remote project. Deletions on one side do not destroy the other side's
 * data: a changed remote project is restored as a copy, and a changed local
 * project is kept.
 */
export function mergeKeepingBoth(
  base: Project[] | null,
  local: Project[],
  remote: Project[],
  makeId: IdFactory,
  titleSuffix: string,
): Project[] {
  const { merged, conflicts } = mergeProjectDocuments(base, local, remote, makeId, true)
  const used = new Set<string>(merged.map(item => item.id))
  const result = [...merged]

  for (const conflict of conflicts) {
    if (!conflict.remote) continue
    if (!conflict.local) {
      result.push(duplicateProject(conflict.remote, makeId, titleSuffix, used))
      continue
    }
    if (sameProject(conflict.local, conflict.remote)) continue
    result.push(duplicateProject(conflict.remote, makeId, titleSuffix, used))
  }

  return result
}
