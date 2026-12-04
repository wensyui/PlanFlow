import type { CheckinRecord, CheckinSummary, FocusSession, HourlySummary, PlanMeta, Project, Stage, Task, TimeEntry, TombstoneKind } from '../types'
import { getPlanMeta, upsertPlanMeta } from './meta'
import { addTombstones } from './tombstones'
import { checkinSummaryKey, hourlySummaryKey, mergeCheckinSummary, mergeHourlySummary } from './summaries'
import { manualActualHours, timedHours } from './actualHours'
import { utf8Bytes } from './storageStats'

export type CleanupKind = 'timeEntries' | 'focusSessions' | 'checkinRecords'

export interface CleanupRequest {
  kind: CleanupKind
  start: string
  end: string
  recordIds?: string[]
  expectedRecordIds?: string[]
}

export interface CleanupPreview {
  kind: CleanupKind
  start: string
  end: string
  error?: string
  count: number
  bytes: number
  hours: number
  minutes: number
  affectedProjects: { id: string; title: string; count: number }[]
  affectedTasks: { id: string; title: string; projectTitle: string; count: number }[]
  firstAt: string | null
  lastAt: string | null
  recordIds: string[]
  summaryCount: number
  checkinDays: number
}

export interface CleanupResult {
  ok: boolean
  error?: string
  next?: Project[]
  preview: CleanupPreview
  deletedCount: number
  summaryCount: number
  beforeBytes: number
  afterBytes: number
  freedBytes: number
  hoursBefore: number
  hoursAfter: number
  checkinBefore: number
  checkinAfter: number
  cloud?: 'local' | 'pending'
}

const round = (value: number) => Math.round(value * 1000) / 1000
const pad = (value: number) => String(value).padStart(2, '0')

function localDateOf(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value.slice(0, 10)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function inRange(start: string, end: string, rangeStart: string, rangeEnd: string): boolean {
  return start >= rangeStart && start <= rangeEnd || end >= rangeStart && end <= rangeEnd
}

function findTask(projects: Project[], taskId: string): { project: Project; stage: Stage; task: Task } | null {
  for (const project of projects) {
    if (project.isSystem) continue
    for (const stage of project.stages) {
      const task = stage.tasks.find(item => item.id === taskId)
      if (task) return { project, stage, task }
    }
  }
  return null
}

function activeTaskIdSet(projects: Project[]): Set<string> {
  const ids = new Set<string>()
  for (const project of projects) {
    if (project.isSystem) continue
    for (const stage of project.stages) {
      for (const task of stage.tasks) ids.add(task.id)
    }
  }
  return ids
}

function activeTaskHours(projects: Project[], entries: TimeEntry[]): number {
  let total = 0
  for (const project of projects) {
    if (project.isSystem) continue
    for (const stage of project.stages) {
      for (const task of stage.tasks) {
        total += manualActualHours(task, entries) + timedHours(entries, task.id)
      }
    }
  }
  return round(total)
}

function summaryHours(summaries: HourlySummary[] | undefined, activeIds: Set<string>): number {
  return round((summaries ?? []).reduce((sum, item) => activeIds.has(item.taskId) ? sum : sum + item.seconds / 3600, 0))
}

function orphanHours(entries: TimeEntry[], activeIds: Set<string>): number {
  return round(entries.reduce((sum, entry) => activeIds.has(entry.taskId) ? sum : sum + entry.seconds / 3600, 0))
}

function secondsByTask(entries: TimeEntry[]): Map<string, number> {
  const map = new Map<string, number>()
  for (const entry of entries) map.set(entry.taskId, (map.get(entry.taskId) ?? 0) + entry.seconds)
  return map
}

function validateRange(request: CleanupRequest): string | undefined {
  const test = /^\d{4}-\d{2}-\d{2}$/
  if (!test.test(request.start) || !test.test(request.end)) return '请选择有效的开始和结束日期'
  if (request.start > request.end) return '开始日期不能晚于结束日期'
  return undefined
}

function affectedOf(records: { projectId: string; taskId: string; projectTitle?: string; taskTitle?: string }[], projects: Project[], kind: CleanupKind) {
  const projectMap = new Map<string, { id: string; title: string; count: number }>()
  const taskMap = new Map<string, { id: string; title: string; projectTitle: string; count: number }>()
  for (const record of records) {
    const found = findTask(projects, record.taskId)
    const projectTitle = record.projectTitle || found?.project.title || '已删除项目'
    const taskTitle = record.taskTitle || found?.task.title || '已删除任务'
    const projectKey = record.projectId || found?.project.id || 'deleted-project'
    const taskKey = record.taskId || `${kind}-deleted-task`
    const projectItem = projectMap.get(projectKey) ?? { id: projectKey, title: projectTitle, count: 0 }
    projectItem.count += 1
    projectMap.set(projectKey, projectItem)
    const taskItem = taskMap.get(taskKey) ?? { id: taskKey, title: taskTitle, projectTitle, count: 0 }
    taskItem.count += 1
    taskMap.set(taskKey, taskItem)
  }
  return {
    affectedProjects: [...projectMap.values()].sort((a, b) => b.count - a.count),
    affectedTasks: [...taskMap.values()].sort((a, b) => b.count - a.count),
  }
}

function selectedRecords(projects: Project[], request: CleanupRequest): TimeEntry[] | CheckinRecord[] | FocusSession[] {
  const meta = getPlanMeta(projects)
  const ids = request.recordIds ? new Set(request.recordIds) : null
  if (request.kind === 'timeEntries') {
    return meta.timeEntries.filter(entry => ids ? ids.has(entry.id) : inRange(localDateOf(entry.startedAt), localDateOf(entry.endedAt), request.start, request.end))
  }
  if (request.kind === 'focusSessions') {
    return meta.focusSessions.filter(session => ids ? ids.has(session.id) : inRange(localDateOf(session.startedAt), localDateOf(session.endedAt), request.start, request.end))
  }
  return meta.checkinRecords.filter(record => ids ? ids.has(record.id) : record.date >= request.start && record.date <= request.end)
}

export function previewCleanup(projects: Project[], request: CleanupRequest): CleanupPreview {
  const rangeError = validateRange(request)
  if (rangeError) {
    return {
      kind: request.kind, start: request.start, end: request.end, error: rangeError,
      count: 0, bytes: 0, hours: 0, minutes: 0, affectedProjects: [], affectedTasks: [],
      firstAt: null, lastAt: null, recordIds: [], summaryCount: 0, checkinDays: 0,
    }
  }
  if (request.kind === 'timeEntries') {
    const entries = selectedRecords(projects, request) as TimeEntry[]
    const affected = affectedOf(entries, projects, request.kind)
    const times = entries.flatMap(entry => [entry.startedAt, entry.endedAt]).filter(Boolean).sort()
    const summaryKeys = new Set(entries.map(entry => hourlySummaryKey(localDateOf(entry.startedAt).slice(0, 7), entry.projectId, entry.taskId)))
    return {
      kind: request.kind, start: request.start, end: request.end,
      count: entries.length,
      bytes: utf8Bytes(JSON.stringify(entries)),
      hours: round(entries.reduce((sum, entry) => sum + entry.seconds / 3600, 0)),
      minutes: 0,
      affectedProjects: affected.affectedProjects,
      affectedTasks: affected.affectedTasks,
      firstAt: times[0] ?? null,
      lastAt: times[times.length - 1] ?? null,
      recordIds: entries.map(entry => entry.id),
      summaryCount: entries.length ? summaryKeys.size : 0,
      checkinDays: 0,
    }
  }
  if (request.kind === 'focusSessions') {
    const sessions = selectedRecords(projects, request) as FocusSession[]
    const affected = affectedOf(sessions.map(session => ({ projectId: session.projectId ?? '', taskId: session.taskId ?? '', projectTitle: session.projectTitle, taskTitle: session.taskTitle })), projects, request.kind)
    const times = sessions.flatMap(session => [session.startedAt, session.endedAt]).filter(Boolean).sort()
    return {
      kind: request.kind, start: request.start, end: request.end,
      count: sessions.length,
      bytes: utf8Bytes(JSON.stringify(sessions)),
      hours: 0,
      minutes: sessions.reduce((sum, session) => sum + session.minutes, 0),
      affectedProjects: affected.affectedProjects,
      affectedTasks: affected.affectedTasks,
      firstAt: times[0] ?? null,
      lastAt: times[times.length - 1] ?? null,
      recordIds: sessions.map(session => session.id),
      summaryCount: 0,
      checkinDays: 0,
    }
  }
  const records = selectedRecords(projects, request) as CheckinRecord[]
  const meta = getPlanMeta(projects)
  const taskMap = new Map(meta.checkinTasks.map(task => [task.id, task]))
  const affected = affectedOf(records.map(record => ({
    projectId: '',
    taskId: record.taskId,
    projectTitle: '常驻打卡',
    taskTitle: taskMap.get(record.taskId)?.title || '已删除常驻任务',
  })), projects, request.kind)
  const dates = [...new Set(records.map(record => record.date))].sort()
  const summaryKeys = new Set(records.map(record => checkinSummaryKey(record.date.slice(0, 7), record.taskId)))
  return {
    kind: request.kind, start: request.start, end: request.end,
    count: records.length,
    bytes: utf8Bytes(JSON.stringify(records)),
    hours: 0,
    minutes: 0,
    affectedProjects: affected.affectedProjects,
    affectedTasks: affected.affectedTasks,
    firstAt: dates[0] ?? null,
    lastAt: dates[dates.length - 1] ?? null,
    recordIds: records.map(record => record.id),
    summaryCount: records.length ? summaryKeys.size : 0,
    checkinDays: dates.length,
  }
}

export function applyCleanup(projects: Project[], request: CleanupRequest, now = new Date().toISOString()): CleanupResult {
  const preview = previewCleanup(projects, request)
  const meta = getPlanMeta(projects)
  const beforeBytes = utf8Bytes(JSON.stringify(projects))
  const activeIds = activeTaskIdSet(projects)
  const beforeTaskHours = activeTaskHours(projects, meta.timeEntries)
  const beforeSummaryHours = summaryHours(meta.hourlySummaries, activeIds)
  const beforeOrphanHours = orphanHours(meta.timeEntries, activeIds)
  const beforeGlobalHours = round(beforeTaskHours + beforeSummaryHours + beforeOrphanHours)
  const beforeCheckin = meta.checkinRecords.length + (meta.checkinSummaries ?? []).reduce((sum, item) => sum + item.checkedCount, 0)
  const failed = (error: string): CleanupResult => ({
    ok: false,
    error,
    preview,
    deletedCount: 0,
    summaryCount: 0,
    beforeBytes,
    afterBytes: beforeBytes,
    freedBytes: 0,
    hoursBefore: beforeGlobalHours,
    hoursAfter: beforeGlobalHours,
    checkinBefore: beforeCheckin,
    checkinAfter: beforeCheckin,
  })
  if (preview.error) return failed(preview.error)
  if (request.expectedRecordIds) {
    const expected = new Set(request.expectedRecordIds)
    if (expected.size !== preview.recordIds.length || preview.recordIds.some(id => !expected.has(id))) {
      return failed('数据已变化，请重新预览后再确认清理')
    }
  }
  if (preview.count === 0) {
    return {
      ok: true,
      next: projects,
      preview,
      deletedCount: 0,
      summaryCount: 0,
      beforeBytes,
      afterBytes: beforeBytes,
      freedBytes: 0,
      hoursBefore: beforeGlobalHours,
      hoursAfter: beforeGlobalHours,
      checkinBefore: beforeCheckin,
      checkinAfter: beforeCheckin,
    }
  }

  const selectedIds = new Set(preview.recordIds)
  let nextMeta: PlanMeta = meta
  let nextProjects = projects
  let timeActiveBeforeExact: number | null = null
  let timeActiveAfterExact: number | null = null

  if (request.kind === 'timeEntries') {
    const entries = selectedRecords(projects, request) as TimeEntry[]
    const existing = new Map((meta.hourlySummaries ?? []).map(item => [item.id, item]))
    const incoming = new Map<string, HourlySummary>()
    for (const entry of entries) {
      const month = localDateOf(entry.startedAt).slice(0, 7)
      const id = hourlySummaryKey(month, entry.projectId, entry.taskId)
      const found = findTask(projects, entry.taskId)
      const base: HourlySummary = incoming.get(id) ?? {
        id,
        month,
        projectId: entry.projectId,
        stageId: entry.stageId,
        taskId: entry.taskId,
        projectTitle: entry.projectTitle || found?.project.title || '已删除项目',
        stageTitle: entry.stageTitle || found?.stage.title || '已删除阶段',
        taskTitle: entry.taskTitle || found?.task.title || '已删除任务',
        seconds: 0,
        entryCount: 0,
        entryIds: [],
        entrySeconds: {},
        absorbedIntoTask: Boolean(found),
        firstStartedAt: entry.startedAt,
        lastEndedAt: entry.endedAt,
        generatedAt: now,
      }
      base.entryIds.push(entry.id)
      base.entrySeconds[entry.id] = entry.seconds
      base.entryCount = base.entryIds.length
      base.seconds = Object.values(base.entrySeconds).reduce((sum, value) => sum + value, 0)
      base.firstStartedAt = base.firstStartedAt && base.firstStartedAt < entry.startedAt ? base.firstStartedAt : entry.startedAt
      base.lastEndedAt = base.lastEndedAt && base.lastEndedAt > entry.endedAt ? base.lastEndedAt : entry.endedAt
      base.generatedAt = now
      incoming.set(id, base)
    }
    const mergedSummaries = new Map(existing)
    let addedSeconds = 0
    for (const [id, summary] of incoming) {
      const current = mergedSummaries.get(id)
      const currentIds = new Set(current?.entryIds ?? [])
      for (const entryId of summary.entryIds) {
        if (!currentIds.has(entryId)) addedSeconds += summary.entrySeconds[entryId] ?? 0
      }
      mergedSummaries.set(id, mergeHourlySummary(current, summary))
    }
    const selectedSeconds = entries.reduce((sum, entry) => sum + entry.seconds, 0)
    if (Math.abs(addedSeconds - selectedSeconds) > 0.001) return failed('工时汇总校验失败：新增汇总秒数与待删除记录不一致')
    const entriesAfter = meta.timeEntries.filter(entry => !selectedIds.has(entry.id))
    const allSecondsByTask = secondsByTask(meta.timeEntries)
    const selectedSecondsByTask = secondsByTask(entries)
    const taskAdjustments = new Map<string, { manual: number; total: number }>()
    const handledTasks = new Set<string>()
    let activeBeforeExact = 0
    let activeAfterExact = 0
    for (const project of projects) {
      if (project.isSystem) continue
      for (const stage of project.stages) {
        for (const task of stage.tasks) {
          const manual = manualActualHours(task, meta.timeEntries)
          const timedBefore = (allSecondsByTask.get(task.id) ?? 0) / 3600
          const selectedTimed = (selectedSecondsByTask.get(task.id) ?? 0) / 3600
          const timedAfter = timedBefore - selectedTimed
          activeBeforeExact += manual + timedBefore
          activeAfterExact += manual + selectedTimed + timedAfter
          if (selectedTimed <= 0 || handledTasks.has(task.id)) continue
          handledTasks.add(task.id)
          const beforeTaskHours = manual + timedBefore
          const afterTaskHours = manual + selectedTimed + timedAfter
          const diff = afterTaskHours - beforeTaskHours
          if (Math.abs(diff) > 0.001) {
            return failed(`现役任务「${task.title}」工时校验失败：清理前 ${beforeTaskHours.toFixed(6)}h，清理后 ${afterTaskHours.toFixed(6)}h，差异 ${diff.toFixed(6)}h`)
          }
          taskAdjustments.set(task.id, {
            manual: round(manual + selectedTimed),
            total: round(afterTaskHours),
          })
        }
      }
    }
    timeActiveBeforeExact = activeBeforeExact
    timeActiveAfterExact = activeAfterExact
    nextProjects = projects.map(project => {
      if (project.isSystem) return project
      let changed = false
      const stages = project.stages.map(stage => {
        let stageChanged = false
        const tasks = stage.tasks.map(task => {
          const adjustment = taskAdjustments.get(task.id)
          if (!adjustment) return task
          changed = true
          stageChanged = true
          return { ...task, manualActualHours: adjustment.manual, actualHours: adjustment.total }
        })
        return stageChanged ? { ...stage, tasks } : stage
      })
      return changed ? { ...project, stages } : project
    })
    nextMeta = {
      ...meta,
      timeEntries: entriesAfter,
      hourlySummaries: [...mergedSummaries.values()].sort((a, b) => b.month.localeCompare(a.month) || b.seconds - a.seconds),
      tombstones: addTombstones(meta, [...selectedIds].map(id => ({ id, kind: 'timeEntry' as TombstoneKind })), now).tombstones,
    }
  } else if (request.kind === 'focusSessions') {
    nextMeta = {
      ...meta,
      focusSessions: meta.focusSessions.filter(session => !selectedIds.has(session.id)),
      tombstones: addTombstones(meta, [...selectedIds].map(id => ({ id, kind: 'focusSession' as TombstoneKind })), now).tombstones,
    }
  } else {
    const records = selectedRecords(projects, request) as CheckinRecord[]
    const existing = new Map((meta.checkinSummaries ?? []).map(item => [item.id, item]))
    const incoming = new Map<string, CheckinSummary>()
    const taskMap = new Map(meta.checkinTasks.map(task => [task.id, task]))
    for (const record of records) {
      const month = record.date.slice(0, 7)
      const id = checkinSummaryKey(month, record.taskId)
      const base: CheckinSummary = incoming.get(id) ?? {
        id,
        month,
        taskId: record.taskId,
        taskTitle: taskMap.get(record.taskId)?.title || '已删除常驻任务',
        checkedDays: 0,
        checkedCount: 0,
        dates: [],
        recordIds: [],
        firstDate: record.date,
        lastDate: record.date,
        generatedAt: now,
      }
      base.recordIds.push(record.id)
      base.dates.push(record.date)
      base.checkedCount = base.recordIds.length
      base.checkedDays = new Set(base.dates).size
      base.firstDate = base.firstDate && base.firstDate < record.date ? base.firstDate : record.date
      base.lastDate = base.lastDate && base.lastDate > record.date ? base.lastDate : record.date
      base.generatedAt = now
      incoming.set(id, base)
    }
    const mergedSummaries = new Map(existing)
    let addedRecords = 0
    for (const [id, summary] of incoming) {
      const current = mergedSummaries.get(id)
      const currentIds = new Set(current?.recordIds ?? [])
      for (const recordId of summary.recordIds) if (!currentIds.has(recordId)) addedRecords += 1
      mergedSummaries.set(id, mergeCheckinSummary(current, summary))
    }
    if (addedRecords !== records.length) return failed('打卡汇总校验失败：新增汇总条数与待删除记录不一致')
    nextMeta = {
      ...meta,
      checkinRecords: meta.checkinRecords.filter(record => !selectedIds.has(record.id)),
      checkinSummaries: [...mergedSummaries.values()].sort((a, b) => b.month.localeCompare(a.month) || b.checkedCount - a.checkedCount),
      tombstones: addTombstones(meta, [...selectedIds].map(id => ({ id, kind: 'checkinRecord' as TombstoneKind })), now).tombstones,
    }
  }

  nextProjects = upsertPlanMeta(nextProjects, nextMeta)
  const finalBytes = utf8Bytes(JSON.stringify(nextProjects))
  const afterTaskHours = timeActiveAfterExact !== null ? round(timeActiveAfterExact) : activeTaskHours(nextProjects, nextMeta.timeEntries)
  const afterSummaryHours = summaryHours(nextMeta.hourlySummaries, activeIds)
  const afterOrphanHours = orphanHours(nextMeta.timeEntries, activeIds)
  const beforeTaskBase = timeActiveBeforeExact !== null ? timeActiveBeforeExact : beforeTaskHours
  const afterTaskBase = timeActiveAfterExact !== null ? timeActiveAfterExact : afterTaskHours
  const beforeGlobalExact = beforeTaskBase + beforeSummaryHours + beforeOrphanHours
  const afterGlobalExact = afterTaskBase + afterSummaryHours + afterOrphanHours
  const activeDiff = afterTaskBase - beforeTaskBase
  const orphanDiff = (afterSummaryHours + afterOrphanHours) - (beforeSummaryHours + beforeOrphanHours)
  const globalDiff = afterGlobalExact - beforeGlobalExact
  if (request.kind === 'timeEntries') {
    if (Math.abs(activeDiff) > 0.001) {
      return failed(`现役任务工时校验失败：清理前 ${beforeTaskBase.toFixed(6)}h，清理后 ${afterTaskBase.toFixed(6)}h，差异 ${activeDiff.toFixed(6)}h`)
    }
    if (Math.abs(orphanDiff) > 0.001) {
      return failed(`已删除任务历史工时校验失败：清理前 ${(beforeSummaryHours + beforeOrphanHours).toFixed(6)}h，清理后 ${(afterSummaryHours + afterOrphanHours).toFixed(6)}h，差异 ${orphanDiff.toFixed(6)}h`)
    }
    if (Math.abs(globalDiff) > 0.001) {
      return failed(`历史总工时校验失败：清理前 ${beforeGlobalExact.toFixed(6)}h，清理后 ${afterGlobalExact.toFixed(6)}h，差异 ${globalDiff.toFixed(6)}h`)
    }
  }
  const hoursAfter = round(afterGlobalExact)
  const checkinAfter = nextMeta.checkinRecords.length + (nextMeta.checkinSummaries ?? []).reduce((sum, item) => sum + item.checkedCount, 0)
  if (request.kind === 'checkinRecords' && checkinAfter !== beforeCheckin) {
    return failed(`历史打卡统计校验失败：清理前 ${beforeCheckin} 次，清理后 ${checkinAfter} 次`)
  }
  return {
    ok: true,
    next: nextProjects,
    preview,
    deletedCount: preview.count,
    summaryCount: preview.summaryCount,
    beforeBytes,
    afterBytes: finalBytes,
    freedBytes: beforeBytes - finalBytes,
    hoursBefore: round(beforeGlobalExact),
    hoursAfter,
    checkinBefore: beforeCheckin,
    checkinAfter,
  }
}
