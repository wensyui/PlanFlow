import type { Priority, Status } from '../../types'
import { isDateString } from '../../date'

export const AI_WRITE_OPERATION_TYPES = ['create_task', 'update_task', 'delete_task'] as const
export type AiWriteOperationType = typeof AI_WRITE_OPERATION_TYPES[number]

export const AI_WRITE_OPERATION_TTL_MS = 10 * 60_000
export const AI_WRITE_MAX_TITLE = 200
export const AI_WRITE_MAX_ID = 80

export const AI_WRITE_ALLOWED_FIELDS = ['title', 'startDate', 'dueDate', 'priority', 'status'] as const
export type AiWriteField = typeof AI_WRITE_ALLOWED_FIELDS[number]

export const AI_WRITE_PRIORITIES: readonly Priority[] = ['high', 'medium', 'low']
export const AI_WRITE_STATUSES: readonly Status[] = ['todo', 'doing', 'done', 'paused']

export interface AiTaskProposal {
  type: AiWriteOperationType
  projectId: string
  stageId: string
  taskId?: string
  title?: string
  startDate?: string
  dueDate?: string
  priority?: Priority
  status?: Status
}

export type AiWriteErrorCode =
  | 'permission_denied'
  | 'invalid_proposal'
  | 'not_found'
  | 'project_locked'
  | 'no_changes'
  | 'stale'
  | 'expired'
  | 'duplicate'
  | 'apply_failed'

export type AiWriteFailure = { ok: false; code: AiWriteErrorCode; error: string }
export type AiWriteResult<T> =
  | { ok: true; value: T }
  | AiWriteFailure

export function isAiWriteFailure<T>(result: AiWriteResult<T>): result is AiWriteFailure {
  return result.ok === false
}

const PROPOSAL_KEYS = new Set([
  'type', 'projectId', 'stageId', 'taskId', 'title', 'startDate', 'dueDate', 'priority', 'status',
])

function fail(code: AiWriteErrorCode, error: string): { ok: false; code: AiWriteErrorCode; error: string } {
  return { ok: false, code, error }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function readId(record: Record<string, unknown>, key: string, required: boolean): string | undefined {
  const value = record[key]
  if (value === undefined || value === null) {
    if (required) throw new Error(`${key} 不能为空`)
    return undefined
  }
  if (typeof value !== 'string') throw new Error(`${key} 格式无效`)
  const text = value.trim()
  if (!text) {
    if (required) throw new Error(`${key} 不能为空`)
    return undefined
  }
  if (text.length > AI_WRITE_MAX_ID) throw new Error(`${key} 过长`)
  return text
}

function readTitle(record: Record<string, unknown>, required: boolean): string | undefined {
  const value = record.title
  if (value === undefined || value === null) {
    if (required) throw new Error('任务标题不能为空')
    return undefined
  }
  if (typeof value !== 'string') throw new Error('任务标题格式无效')
  const text = value.trim()
  if (!text) throw new Error('任务标题不能为空')
  if (text.length > AI_WRITE_MAX_TITLE) throw new Error(`任务标题不能超过 ${AI_WRITE_MAX_TITLE} 字符`)
  return text
}

function readDate(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key]
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') throw new Error(`${key} 格式无效`)
  const text = value.trim()
  if (!text) return ''
  if (!isDateString(text)) throw new Error(`${key} 必须是 YYYY-MM-DD`)
  return text
}

function readEnum<T extends string>(record: Record<string, unknown>, key: string, values: readonly T[]): T | undefined {
  const value = record[key]
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string' || !(values as readonly string[]).includes(value)) {
    throw new Error(`${key} 无效`)
  }
  return value as T
}

/**
 * Shape-only validation shared by the client and the Chat Gateway. It never
 * proves that IDs or fields match real data; the client re-checks the document.
 */
export function parseAiWriteProposal(value: unknown): AiWriteResult<AiTaskProposal> {
  if (!isPlainObject(value)) return fail('invalid_proposal', 'operation 必须是对象')
  for (const key of Object.keys(value)) {
    if (!PROPOSAL_KEYS.has(key)) return fail('invalid_proposal', `operation 包含不允许的字段：${key.slice(0, 40)}`)
  }
  const type = value.type
  if (typeof type !== 'string' || !(AI_WRITE_OPERATION_TYPES as readonly string[]).includes(type)) {
    return fail('invalid_proposal', 'operation.type 无效')
  }
  try {
    const operationType = type as AiWriteOperationType
    const projectId = readId(value, 'projectId', true) as string
    const stageId = readId(value, 'stageId', true) as string
    const taskId = readId(value, 'taskId', operationType !== 'create_task')
    if (operationType === 'create_task' && taskId) {
      return fail('invalid_proposal', '创建任务时不能指定 taskId')
    }
    if (operationType === 'delete_task') {
      for (const key of ['title', 'startDate', 'dueDate', 'priority', 'status']) {
        if (Object.prototype.hasOwnProperty.call(value, key)) return fail('invalid_proposal', '删除任务不能包含修改字段')
      }
      return { ok: true, value: { type: operationType, projectId, stageId, taskId: taskId as string } }
    }
    const title = readTitle(value, operationType === 'create_task')
    const startDate = readDate(value, 'startDate')
    const dueDate = readDate(value, 'dueDate')
    const priority = readEnum(value, 'priority', AI_WRITE_PRIORITIES)
    const status = readEnum(value, 'status', AI_WRITE_STATUSES)
    if (operationType === 'update_task') {
      if (title === undefined && startDate === undefined && dueDate === undefined
        && priority === undefined && status === undefined) {
        return fail('invalid_proposal', '修改任务必须包含至少一个字段')
      }
    }
    return {
      ok: true,
      value: {
        type: operationType,
        projectId,
        stageId,
        taskId,
        ...(title !== undefined ? { title } : {}),
        ...(startDate !== undefined ? { startDate } : {}),
        ...(dueDate !== undefined ? { dueDate } : {}),
        ...(priority !== undefined ? { priority } : {}),
        ...(status !== undefined ? { status } : {}),
      },
    }
  } catch (error) {
    return fail('invalid_proposal', error instanceof Error ? error.message : 'operation 参数无效')
  }
}
