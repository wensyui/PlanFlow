import { rescheduleCheckin } from '../reminders'
import type { CheckinTask, Project } from '../../types'
import { dateRangeError } from '../plan'
import { getPlanMeta, updatePlanMeta } from '../meta'
import { addTombstones } from '../tombstones'

export interface CheckinTaskFields {
  reminderEnabled?: boolean
  reminderTime?: string
  weekdaysOnly?: boolean
  title: string
  description: string
  startDate: string
  endDate: string
}

export type CheckinWriteFailure = { ok: false; error: string }
export type CheckinWriteResult<T> = { ok: true; value: T } | CheckinWriteFailure

function fail(error: string): CheckinWriteFailure {
  return { ok: false, error }
}

export function isCheckinWriteFailure<T>(result: CheckinWriteResult<T>): result is CheckinWriteFailure {
  return result.ok === false
}

export function validateCheckinFields(fields: CheckinTaskFields): string | null {
  const normalized = normalizeFields(fields)
  return isCheckinWriteFailure(normalized) ? normalized.error : null
}

function normalizeFields(fields: CheckinTaskFields): CheckinWriteResult<CheckinTaskFields> {
  const title = typeof fields.title === 'string' ? fields.title.trim() : ''
  const description = typeof fields.description === 'string' ? fields.description.trim() : ''
  const startDate = typeof fields.startDate === 'string' ? fields.startDate : ''
  const endDate = typeof fields.endDate === 'string' ? fields.endDate : ''
  if (!title) return fail('常驻任务名称不能为空')
  if (title.length > 200) return fail('常驻任务名称不能超过 200 字符')
  if (description.length > 2_000) return fail('常驻任务说明不能超过 2000 字符')
  const rangeError = dateRangeError(startDate, endDate)
  if (rangeError) return fail(rangeError)
  const { reminderEnabled, reminderTime } = fields
  if (reminderEnabled !== undefined && typeof reminderEnabled !== 'boolean') return fail('提醒开关无效')
  if (reminderTime !== undefined && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(reminderTime)) return fail('提醒时间无效')
  return { ok: true, value: { title, description, startDate, endDate,
    ...(reminderEnabled !== undefined ? { reminderEnabled } : {}),
    ...(reminderTime !== undefined ? { reminderTime } : {}), ...(fields.weekdaysOnly === true ? { weekdaysOnly: true } : {}) } }
}

export function createCheckinTaskInDocument(
  projects: Project[],
  fields: CheckinTaskFields,
  id: string,
  now = new Date().toISOString(),
  allowMultiplePerDay = false,
): CheckinWriteResult<{ projects: Project[]; task: CheckinTask }> {
  const normalized = normalizeFields(fields)
  if (isCheckinWriteFailure(normalized)) return fail(normalized.error)
  const task: CheckinTask = { id, ...normalized.value, createdAt: now, ...(allowMultiplePerDay ? { allowMultiplePerDay } : {}) }
  return {
    ok: true,
    value: {
      projects: updatePlanMeta(projects, meta => ({
        ...meta,
        checkinTasks: [task, ...meta.checkinTasks],
      })),
      task,
    },
  }
}

export function updateCheckinTaskInDocument(
  projects: Project[],
  taskId: string,
  fields: CheckinTaskFields,
  now = new Date().toISOString(),
): CheckinWriteResult<{ projects: Project[]; task: CheckinTask }> {
  const normalized = normalizeFields(fields)
  if (isCheckinWriteFailure(normalized)) return fail(normalized.error)
  const existing = getPlanMeta(projects).checkinTasks.find(item => item.id === taskId)
  if (!existing) return fail('常驻任务不存在或已被删除')
  const task: CheckinTask = { ...existing, ...normalized.value, updatedAt: now,
    reminderRescheduledAt: rescheduleCheckin(existing, normalized.value.reminderTime ?? existing.reminderTime, new Date(now)) }
  return {
    ok: true,
    value: {
      projects: updatePlanMeta(projects, meta => ({
        ...meta,
        checkinTasks: meta.checkinTasks.map(item => item.id === taskId ? task : item),
        checkinSummaries: (meta.checkinSummaries ?? []).map(summary => summary.taskId === taskId
          ? { ...summary, taskTitle: task.title, generatedAt: now }
          : summary),
      })),
      task,
    },
  }
}

/**
 * Deletes the check-in task, every linked record, its monthly summaries and
 * their tombstones in one document update. The whole `user_projects` JSONB
 * document is still persisted through the existing CAS/cloud save path, so no
 * separate best-effort delete calls are involved.
 */
export function deleteCheckinTaskFromDocument(
  projects: Project[],
  taskId: string,
  now = new Date().toISOString(),
): CheckinWriteResult<{ projects: Project[]; task: CheckinTask; recordCount: number }> {
  const meta = getPlanMeta(projects)
  const task = meta.checkinTasks.find(item => item.id === taskId)
  if (!task) return fail('常驻任务不存在或已被删除')
  const records = meta.checkinRecords.filter(record => record.taskId === taskId)
  const recordIds = records.map(record => record.id)
  const tombstones = [
    { id: task.id, kind: 'checkinTask' as const },
    ...recordIds.map(id => ({ id, kind: 'checkinRecord' as const })),
  ]
  const next = updatePlanMeta(projects, current => addTombstones({
    ...current,
    checkinTasks: current.checkinTasks.filter(item => item.id !== taskId),
    checkinRecords: current.checkinRecords.filter(record => record.taskId !== taskId),
    checkinSummaries: (current.checkinSummaries ?? []).filter(summary => summary.taskId !== taskId),
  }, tombstones, now))
  const detached = next.map(project => ({
    ...project,
    stages: project.stages.map(stage => ({
      ...stage,
      tasks: stage.tasks.map(taskEntry => {
        if (taskEntry.checkinId !== taskId) return taskEntry
        const withoutLink = { ...taskEntry }
        delete withoutLink.checkinId
        return withoutLink
      }),
    })),
  }))

  return { ok: true, value: { projects: detached, task, recordCount: records.length } }
}
