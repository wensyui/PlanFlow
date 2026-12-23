import { captureTask, emptyInbox, inboxId, inboxStage } from '../inbox'
import type { Priority, Project, Status, Task } from '../../types'
import { isDateString, localDateString } from '../../date'
import { emptyTask, taskTimeError } from '../plan'
import { stableStringify } from '../../stableJson'
import { applyTaskStatus } from '../../taskStatus'
import { createTaskInDocument, removeTaskFromDocument, updateTaskInDocument } from '../taskWrites'
import {
  AI_WRITE_MAX_TITLE,
  AI_WRITE_OPERATION_TTL_MS,
  AI_WRITE_PRIORITIES,
  AI_WRITE_STATUSES,
  isAiWriteFailure,
  parseAiWriteProposal,
  type AiTaskProposal,
  type AiWriteErrorCode,
  type AiWriteOperationType,
  type AiWriteResult,
} from './writeProtocol'

export type AiWritePermission = 'plan:write'

export interface AiTaskFields {
  title: string
  startDate: string
  dueDate: string
  priority: Priority
  status: Status
}

export interface AiTaskSnapshot extends AiTaskFields {
  taskId: string
}

export interface AiWriteTarget {
  projectId: string
  stageId: string
  taskId?: string
}

export interface AiWriteLabels {
  projectTitle: string
  stageTitle: string
  taskTitle?: string
}

export interface AiWriteCandidate {
  operationId: string
  type: AiWriteOperationType
  target: AiWriteTarget
  before: AiTaskSnapshot | null
  after: AiTaskFields | null
  expectedTaskFingerprint: string | null
  expectedDocumentFingerprint: string
  createdAt: string
  expiresAt: string
  requiresSecondConfirm: boolean
  labels: AiWriteLabels
}

export type AiWriteCandidateStatus = 'preview' | 'applying' | 'applied' | 'failed' | 'cancelled' | 'expired'

export interface BuildWriteCandidateOptions {
  permissions: ReadonlySet<AiWritePermission>
  now?: string
  ttlMs?: number
  today?: string
  operationId?: string
}

export interface ValidateWriteOptions {
  permissions: ReadonlySet<AiWritePermission>
  now?: string
}

export interface ExecuteWriteOptions extends ValidateWriteOptions {
  newTaskId?: string
  today?: string
}

const DEFAULT_TITLE_LIMIT = AI_WRITE_MAX_TITLE

function fail(code: AiWriteErrorCode, error: string): { ok: false; code: AiWriteErrorCode; error: string } {
  return { ok: false, code, error }
}

/** FNV-1a 32-bit over a stable serialization; used only for stale checks. */
export function fingerprintValue(value: unknown): string {
  const text = stableStringify(value)
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

export function fingerprintProjects(projects: readonly Project[]): string {
  return fingerprintValue(projects)
}

export function fingerprintTask(task: Task): string {
  return fingerprintValue(task)
}

function createOperationId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `op-${crypto.randomUUID()}`
  }
  return `op-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

function parsedNow(value?: string): string {
  if (typeof value === 'string' && !Number.isNaN(Date.parse(value))) return value
  return new Date().toISOString()
}

function parsedToday(value?: string): string {
  return value && isDateString(value) ? value : localDateString()
}

function snapshotTask(task: Task): AiTaskSnapshot {
  return {
    taskId: task.id,
    title: task.title,
    startDate: task.startDate,
    dueDate: task.dueDate,
    priority: task.priority,
    status: task.status,
  }
}

function lockedProject(project: Project | undefined): boolean {
  return Boolean(project && (project.isSystem || project.isTemplate || project.status === 'archived'))
}

function validateFields(fields: AiTaskFields, project: Project, stage: { startDate: string; endDate: string }): string | null {
  if (!fields.title.trim()) return '任务标题不能为空'
  if (fields.title.length > DEFAULT_TITLE_LIMIT) return `任务标题不能超过 ${DEFAULT_TITLE_LIMIT} 字符`
  if (fields.startDate && !isDateString(fields.startDate)) return '开始日期格式无效'
  if (fields.dueDate && !isDateString(fields.dueDate)) return '截止日期格式无效'
  if (!AI_WRITE_PRIORITIES.includes(fields.priority)) return '优先级无效'
  if (!AI_WRITE_STATUSES.includes(fields.status)) return '任务状态无效'
  return taskTimeError(fields, {
    projectStart: project.startDate,
    projectEnd: project.endDate,
    stageStart: stage.startDate,
    stageEnd: stage.endDate,
  })
}

function sameFields(a: AiTaskFields, b: AiTaskFields): boolean {
  return a.title === b.title
    && a.startDate === b.startDate
    && a.dueDate === b.dueDate
    && a.priority === b.priority
    && a.status === b.status
}

function candidateFields(proposal: AiTaskProposal, before: AiTaskSnapshot | null, today: string): AiTaskFields {
  return {
    title: proposal.title ?? before?.title ?? '',
    startDate: proposal.startDate !== undefined ? proposal.startDate : before?.startDate ?? today,
    dueDate: proposal.dueDate !== undefined ? proposal.dueDate : before?.dueDate ?? '',
    priority: proposal.priority ?? before?.priority ?? 'medium',
    status: proposal.status ?? before?.status ?? 'todo',
  }
}

/**
 * Builds a client-side candidate from an untrusted model proposal. Permission,
 * target existence and field validation are checked here; stale checks run
 * again before execution.
 */
export function buildWriteCandidate(
  projects: readonly Project[],
  proposalInput: unknown,
  options: BuildWriteCandidateOptions,
): AiWriteResult<AiWriteCandidate> {
  if (!options.permissions?.has('plan:write')) {
    return fail('permission_denied', '缺少 plan:write 权限')
  }
  const parsed = parseAiWriteProposal(proposalInput)
  if (isAiWriteFailure(parsed)) return fail(parsed.code, parsed.error)
  const proposal = parsed.value
  const capturing = proposal.type==='create_task' && proposal.projectId===inboxId && proposal.stageId===inboxStage
  const project = projects.find(item => item.id === proposal.projectId) ?? (capturing?emptyInbox():undefined)
  if (!project) return fail('not_found', '项目不存在')
  if (lockedProject(project) && !(proposal.projectId===inboxId && proposal.stageId===inboxStage && project.isSystem && !project.isTemplate && project.status!=='archived')) return fail('project_locked', '归档、模板或系统项目不可修改')
  const stage = project.stages.find(item => item.id === proposal.stageId)
  if (!stage) return fail('not_found', '阶段不存在')

  const now = parsedNow(options.now)
  const today = parsedToday(options.today)
  const ttl = Math.max(1_000, Math.min(60 * 60_000, Number.isFinite(options.ttlMs)
    ? Math.trunc(options.ttlMs as number)
    : AI_WRITE_OPERATION_TTL_MS))
  const expiresAt = new Date(Date.parse(now) + ttl).toISOString()
  const operationId = options.operationId?.trim() || createOperationId()

  if (proposal.type === 'create_task') {
    const after = candidateFields(proposal, null, today)
    const issue = validateFields(after, project, stage)
    if (issue) return fail('invalid_proposal', issue)
    return {
      ok: true,
      value: {
        operationId,
        type: proposal.type,
        target: { projectId: project.id, stageId: stage.id },
        before: null,
        after,
        expectedTaskFingerprint: null,
        expectedDocumentFingerprint: fingerprintProjects(projects),
        createdAt: now,
        expiresAt,
        requiresSecondConfirm: false,
        labels: { projectTitle: project.title, stageTitle: stage.title },
      },
    }
  }

  const task = stage.tasks.find(item => item.id === proposal.taskId)
  if (!task) return fail('not_found', '任务不存在')
  const before = snapshotTask(task)
  if (proposal.type === 'delete_task') {
    return {
      ok: true,
      value: {
        operationId,
        type: proposal.type,
        target: { projectId: project.id, stageId: stage.id, taskId: task.id },
        before,
        after: null,
        expectedTaskFingerprint: fingerprintTask(task),
        expectedDocumentFingerprint: fingerprintProjects(projects),
        createdAt: now,
        expiresAt,
        requiresSecondConfirm: true,
        labels: { projectTitle: project.title, stageTitle: stage.title, taskTitle: task.title },
      },
    }
  }

  const after = candidateFields(proposal, before, today)
  if (sameFields(before, after)) return fail('no_changes', '修改内容与原任务相同')
  const issue = validateFields(after, project, stage)
  if (issue) return fail('invalid_proposal', issue)
  return {
    ok: true,
    value: {
      operationId,
      type: proposal.type,
      target: { projectId: project.id, stageId: stage.id, taskId: task.id },
      before,
      after,
      expectedTaskFingerprint: fingerprintTask(task),
      expectedDocumentFingerprint: fingerprintProjects(projects),
      createdAt: now,
      expiresAt,
      requiresSecondConfirm: false,
      labels: { projectTitle: project.title, stageTitle: stage.title, taskTitle: task.title },
    },
  }
}

/** Confirmation-time re-validation: permission, TTL, document/task fingerprints. */
export function validateWriteCandidate(
  candidate: AiWriteCandidate,
  projects: readonly Project[],
  options: ValidateWriteOptions,
): AiWriteResult<null> {
  if (!options.permissions?.has('plan:write')) {
    return fail('permission_denied', '缺少 plan:write 权限')
  }
  if (!candidate || typeof candidate !== 'object') return fail('invalid_proposal', '候选操作无效')
  if (typeof candidate.operationId !== 'string' || !candidate.operationId.trim()) {
    return fail('invalid_proposal', 'operationId 无效')
  }
  if (!candidate.target || typeof candidate.target.projectId !== 'string' || typeof candidate.target.stageId !== 'string') {
    return fail('invalid_proposal', '目标无效')
  }
  const now = parsedNow(options.now)
  const expires = Date.parse(candidate.expiresAt)
  if (!Number.isFinite(expires)) return fail('invalid_proposal', '候选过期时间无效')
  if (Date.parse(now) > expires) return fail('expired', '候选已过期，请重新生成')
  if (fingerprintProjects(projects) !== candidate.expectedDocumentFingerprint) {
    return fail('stale', '数据已变化，请重新生成候选操作')
  }
  const capturing = candidate.type==='create_task' && candidate.target.projectId===inboxId && candidate.target.stageId===inboxStage
  const project = projects.find(item => item.id === candidate.target.projectId) ?? (capturing?emptyInbox():undefined)
  if (!project) return fail('not_found', '项目不存在')
  if (lockedProject(project) && !(candidate.target.projectId===inboxId && candidate.target.stageId===inboxStage && project.isSystem && !project.isTemplate && project.status!=='archived')) return fail('project_locked', '归档、模板或系统项目不可修改')
  const stage = project.stages.find(item => item.id === candidate.target.stageId)
  if (!stage) return fail('not_found', '阶段不存在')

  if (candidate.type === 'create_task') {
    if (candidate.before !== null || !candidate.after) return fail('invalid_proposal', '创建任务结构无效')
    const issue = validateFields(candidate.after, project, stage)
    if (issue) return fail('invalid_proposal', issue)
    return { ok: true, value: null }
  }

  const taskId = candidate.target.taskId
  const task = taskId ? stage.tasks.find(item => item.id === taskId) : null
  if (!task) return fail('not_found', '任务不存在')
  if (fingerprintTask(task) !== candidate.expectedTaskFingerprint) {
    return fail('stale', '目标任务已变化，请重新生成候选操作')
  }
  if (!candidate.before) return fail('invalid_proposal', '候选缺少 before 快照')

  if (candidate.type === 'delete_task') {
    if (candidate.after !== null) return fail('invalid_proposal', '删除任务结构无效')
    return { ok: true, value: null }
  }

  if (!candidate.after) return fail('invalid_proposal', '候选缺少 after 快照')
  if (sameFields(candidate.before, candidate.after)) return fail('no_changes', '修改内容与原任务相同')
  const issue = validateFields(candidate.after, project, stage)
  if (issue) return fail('invalid_proposal', issue)
  return { ok: true, value: null }
}

/** Applies a candidate after all checks pass; never calls updateProjects itself. */
export function executeWriteCandidate(
  candidate: AiWriteCandidate,
  projects: readonly Project[],
  options: ExecuteWriteOptions,
): AiWriteResult<{ projects: Project[]; taskId: string }> {
  const validation = validateWriteCandidate(candidate, projects, options)
  if (isAiWriteFailure(validation)) return fail(validation.code, validation.error)

  if (candidate.type === 'create_task') {
    const base = emptyTask()
    const task: Task = {
      ...base,
      id: options.newTaskId?.trim() || base.id,
      title: candidate.after!.title,
      startDate: candidate.after!.startDate,
      dueDate: candidate.after!.dueDate,
      priority: candidate.after!.priority,
      status: candidate.after!.status,
    }
    const nextTask = applyTaskStatus(task, candidate.after!.status)
    return {
      ok: true,
      value: {
        projects: candidate.target.projectId===inboxId
          ? captureTask([...projects],{...nextTask,capturedOn:parsedToday(options.today),estimatedHours:0.5})
          : createTaskInDocument([...projects], candidate.target.projectId, candidate.target.stageId, nextTask),
        taskId: nextTask.id,
      },
    }
  }

  const taskId = candidate.target.taskId as string
  if (candidate.type === 'update_task') {
    const after = candidate.after!
    const next = updateTaskInDocument([...projects], candidate.target.projectId, candidate.target.stageId, taskId, task => {
      const merged: Task = {
        ...task,
        title: after.title,
        startDate: after.startDate,
        dueDate: after.dueDate,
        priority: after.priority,
        status: after.status,
      }
      return applyTaskStatus(merged, after.status)
    })
    return { ok: true, value: { projects: next, taskId } }
  }

  const removed = removeTaskFromDocument([...projects], candidate.target.projectId, candidate.target.stageId, taskId)
  if (!removed.task) return fail('not_found', '任务不存在')
  return { ok: true, value: { projects: removed.projects, taskId } }
}
