import { parseAiActionProposal } from './protocol'
import { transferInboxTask } from '../../inboxTransfer'
import type { PlanMeta, Project } from '../../../types'
import { getPlanMeta, updatePlanMeta } from '../../meta'
import { normalizeDays, type ImportantDay } from '../../importantDays'
import { addTombstones } from '../../tombstones'
import {
  buildWriteCandidate,
  executeWriteCandidate,
  fingerprintProjects,
  fingerprintValue,
  type AiTaskFields,
  type AiWriteCandidate,
} from '../writeOperations'
import type { AiTaskProposal, AiWriteErrorCode, AiWriteResult } from '../writeProtocol'
import { isAiWriteFailure } from '../writeProtocol'
import {
  createCheckinTaskInDocument,
  deleteCheckinTaskFromDocument,
  isCheckinWriteFailure,
  updateCheckinTaskInDocument,
  validateCheckinFields,
  type CheckinTaskFields,
} from '../checkinWrites'
import {
  createProjectInDocument,
  isProjectWriteFailure,
  projectFieldsOf,
  updateProjectInDocument,
  validateProjectFields,
  type ProjectFields,
} from '../projectWrites'
import { stageTitleKey, stageSchedule, type StageOptions } from './stageSchedule'
import { emptyTask, withTaskSlots } from '../../plan'
import { createTaskInDocument } from '../../taskWrites'
import { parseStagePlan, type StagePlan, parseTaskBatch, type TaskBatch } from './protocol'
import type { AiActionProposal, AiActionType, AiPlanFields, AiScheduleWindow } from './protocol'
import { resolveAiAction } from './targets'
import { buildSchedulePlan, type ScheduleBlockView } from '../../schedulePlan'
import { buildPlanProject, collectProjectIds, summarizeAiPlan, validateAiPlan, type AiPlanSummary } from '../planBuilder'
import { AI_WRITE_OPERATION_TTL_MS } from '../writeProtocol'

export type AiActionCandidateStatus = 'preview' | 'applying' | 'applied' | 'failed' | 'cancelled' | 'expired'

export interface CheckinActionCandidate {
  kind: 'checkin_task'
  operationId: string
  type: AiActionType
  target: { checkinTaskId?: string }
  before: CheckinTaskFields | null
  after: CheckinTaskFields | null
  expectedDocumentFingerprint: string
  expectedTargetFingerprint: string | null
  createdAt: string
  expiresAt: string
  requiresSecondConfirm: boolean
  labels: { checkinTaskTitle?: string; recordCount?: number }
}

export interface ScheduleActionCandidate {
  kind: 'schedule'
  operationId: string
  type: 'schedule.plan'
  week?: true
  append?: true
  date: string
  windows: AiScheduleWindow[]
  blocks: ScheduleBlockView[]
  expectedDocumentFingerprint: string
  createdAt: string
  expiresAt: string
  requiresSecondConfirm: boolean
}

export interface PlanActionCandidate {
  checkin?: 'daily' | 'weekdays'
  kind: 'plan'
  operationId: string
  type: 'plan.create'
  plan: AiPlanFields
  summary: AiPlanSummary
  expectedDocumentFingerprint: string
  createdAt: string
  expiresAt: string
  requiresSecondConfirm: boolean
}

export interface ProjectActionCandidate {
  kind: 'project'
  operationId: string
  type: AiActionType
  target: { projectId?: string }
  before: ProjectFields | null
  after: ProjectFields | null
  expectedDocumentFingerprint: string
  expectedTargetFingerprint: string | null
  createdAt: string
  expiresAt: string
  requiresSecondConfirm: boolean
  labels: { projectTitle?: string }
}

export type AiActionCandidate = SingleActionCandidate | {
  kind: 'expansion'
  candidate: StagePlan & { options?: StageOptions; operationId: string; expectedDocumentFingerprint: string; createdAt: string; expiresAt: string }
} | {
  kind: 'batch'
  candidate: TaskBatch & { operationId: string; expectedDocumentFingerprint: string; createdAt: string; expiresAt: string }
}

type DayCandidate = Omit<CheckinActionCandidate,'kind'|'target'|'before'|'after'|'labels'> & {
  kind:'important_day'
  target:{dayId?:string}
  before:ImportantDay|null
  after:ImportantDay|null
  labels:{dayTitle?:string}
}

export type SingleActionCandidate =
  | {kind:'transfer'; candidate:{type:'task.transfer'; operationId:string; createdAt:string; expiresAt:string;
      expectedDocumentFingerprint:string; target:{taskId:string; projectId:string; stageId:string};
      title:string; destination:string; requiresSecondConfirm:false}}
  | {kind:'important_day'; candidate:DayCandidate}
  | { kind: 'task'; candidate: AiWriteCandidate }
  | { kind: 'checkin_task'; candidate: CheckinActionCandidate }
  | { kind: 'project'; candidate: ProjectActionCandidate }
  | { kind: 'schedule'; candidate: ScheduleActionCandidate }
  | { kind: 'plan'; candidate: PlanActionCandidate }

export interface BuildActionOptions {
  permissions: ReadonlySet<'plan:write'>
  activeProjectId?: string
  now?: string
  ttlMs?: number
  today?: string
  operationId?: string
}

export interface ExecuteActionOptions {
  permissions: ReadonlySet<'plan:write'>
  now?: string
  today?: string
  newTaskId?: string
  newProjectId?: string
  newStageId?: string
  /** Client-side ID source for plan.create; every generated ID is checked for collisions. */
  idFactory?: () => string
}

function fail(error: string, code: AiWriteErrorCode = 'invalid_proposal'): { ok: false; code: AiWriteErrorCode; error: string } {
  return { ok: false, code, error }
}

function parsedNow(value?: string): string {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : new Date().toISOString()
}

function parsedToday(value?: string): string {
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : new Date().toISOString().slice(0, 10)
}

function ttlOf(value?: number): number {
  return Math.max(1_000, Math.min(60 * 60_000, Number.isFinite(value) ? Math.trunc(value as number) : AI_WRITE_OPERATION_TTL_MS))
}

function taskProposal(action: AiActionProposal, resolvedTarget: { projectId?: string; stageId?: string; taskId?: string }): AiTaskProposal {
  const type = action.type === 'task.create'
    ? 'create_task'
    : action.type === 'task.update'
      ? 'update_task'
      : 'delete_task'
  return {
    type,
    projectId: resolvedTarget.projectId as string,
    stageId: resolvedTarget.stageId as string,
    ...(resolvedTarget.taskId ? { taskId: resolvedTarget.taskId } : {}),
    ...(action.changes.title !== undefined ? { title: action.changes.title } : {}),
    ...(action.changes.startDate !== undefined ? { startDate: action.changes.startDate } : {}),
    ...(action.changes.dueDate !== undefined ? { dueDate: action.changes.dueDate } : {}),
    ...(action.changes.priority !== undefined ? { priority: action.changes.priority } : {}),
    ...(action.changes.status !== undefined ? { status: action.changes.status as AiTaskProposal['status'] } : {}),
  }
}

function checkinFieldsOf(task: CheckinTaskFields): CheckinTaskFields {
  return {
    title: task.title,
    description: task.description,
    startDate: task.startDate,
    endDate: task.endDate,
    reminderEnabled: task.reminderEnabled ?? false,
    reminderTime: task.reminderTime ?? '09:00',
  }
}

function mergedCheckinFields(
  action: AiActionProposal,
  before: CheckinTaskFields | null,
): CheckinTaskFields {
  const base = before ?? { title: '', description: '', startDate: '', endDate: '' }
  return {
    title: action.changes.title ?? base.title,
    description: action.changes.description ?? base.description,
    startDate: action.changes.startDate ?? base.startDate,
    endDate: action.changes.endDate ?? base.endDate,
    reminderEnabled: action.changes.reminderEnabled ?? before?.reminderEnabled ?? false,
    reminderTime: action.changes.reminderTime ?? before?.reminderTime ?? '09:00',
  }
}

function mergedProjectFields(
  action: AiActionProposal,
  before: ProjectFields | null,
  today: string,
): ProjectFields {
  const base = before ?? {
    title: '',
    description: '',
    category: '个人项目',
    color: '#6d75df',
    priority: 'medium',
    status: 'active',
    startDate: today,
    endDate: '',
  }
  return {
    title: action.changes.title ?? base.title,
    description: action.changes.description ?? base.description,
    category: action.changes.category ?? base.category,
    color: action.changes.color ?? base.color,
    priority: action.changes.priority ?? base.priority,
    status: (action.changes.status as ProjectFields['status']) ?? base.status,
    startDate: action.changes.startDate ?? base.startDate,
    endDate: action.changes.endDate ?? base.endDate,
  }
}

export function buildAiActionCandidate(
  projects: readonly Project[],
  actionInput: AiActionProposal,
  options: BuildActionOptions,
): AiWriteResult<SingleActionCandidate> {
  if (!options.permissions?.has('plan:write')) return fail('缺少 plan:write 权限')
  if (actionInput.type === 'plan.create') {
    const changes = actionInput.changes
    if (!changes.title || !changes.startDate || !changes.stages) {
      return fail('计划参数不完整')
    }
    const plan: AiPlanFields = {
      title: changes.title,
      startDate: changes.startDate,
      endDate: changes.endDate ?? '',
      stages: changes.stages,
    }
    const issue = validateAiPlan(plan)
    if (issue) return fail(issue)
    const now = parsedNow(options.now)
    const operationId = options.operationId?.trim()
      || (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `op-${Date.now().toString(36)}`)
    return {
      ok: true,
      value: {
        kind: 'plan',
        candidate: {
          kind: 'plan',
          operationId,
          type: 'plan.create',
          plan,
          summary: summarizeAiPlan(plan),
          expectedDocumentFingerprint: fingerprintProjects(projects),
          createdAt: now,
          expiresAt: new Date(Date.parse(now) + ttlOf(options.ttlMs)).toISOString(),
          requiresSecondConfirm: false,
        },
      },
    }
  }
  if (actionInput.type === 'schedule.plan') {
    const changes = actionInput.changes
    if (!changes.date || !changes.windows || !changes.blocks) {
      return fail('排期参数不完整')
    }
    const built = buildSchedulePlan(projects, {
      week: changes.week, append: changes.append,
      date: changes.date,
      windows: changes.windows,
      blocks: changes.blocks,
    }, parsedToday(options.today))
    if (built.ok === false) return fail(built.error)
    const now = parsedNow(options.now)
    const operationId = options.operationId?.trim()
      || (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `op-${Date.now().toString(36)}`)
    const expiresAt = new Date(Date.parse(now) + ttlOf(options.ttlMs)).toISOString()
    return {
      ok: true,
      value: {
        kind: 'schedule',
        candidate: {
          kind: 'schedule',
          operationId,
          type: 'schedule.plan',
          week: changes.week, append: changes.append,
          date: changes.date,
          windows: changes.windows,
          blocks: built.blocks,
          expectedDocumentFingerprint: fingerprintProjects(projects),
          createdAt: now,
          expiresAt,
          requiresSecondConfirm: false,
        },
      },
    }
  }

  const resolved = resolveAiAction(projects, actionInput, { activeProjectId: options.activeProjectId })
  if ('error' in resolved) return fail(resolved.error)
  const action = resolved.value.action
  const now = parsedNow(options.now)
  const today = parsedToday(options.today)
  const operationId = options.operationId?.trim()
    || (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `op-${Date.now().toString(36)}`)
  const expiresAt = new Date(Date.parse(now) + ttlOf(options.ttlMs)).toISOString()
  const documentFingerprint = fingerprintProjects(projects)

  if (action.type === 'task.transfer') {
    const { taskId, projectId, stageId } = resolved.value.target
    if (!taskId || !projectId || !stageId) return fail('转入目标不完整')
    const check = transferInboxTask([...projects], taskId, projectId, stageId)
    if (!check.projects) return fail(check.error)
    const {taskTitle, projectTitle, stageTitle} = resolved.value.labels
    return {ok:true,value:{kind:'transfer',candidate:{type:action.type,operationId,createdAt:now,expiresAt,
      expectedDocumentFingerprint:documentFingerprint,target:{taskId,projectId,stageId},title:taskTitle!,
      destination:projectTitle+' · '+stageTitle, requiresSecondConfirm:false}}}
  }
  if (action.type.startsWith('task.')) {
    const built = buildWriteCandidate(projects, taskProposal(action, resolved.value.target), {
      permissions: new Set(['plan:write']),
      now,
      today,
      operationId,
      ...(options.ttlMs !== undefined ? { ttlMs: options.ttlMs } : {}),
    })
    if (isAiWriteFailure(built)) return built
    return { ok: true, value: { kind: 'task', candidate: built.value } }
  }

  const meta = getPlanMeta([...projects])
  if (action.type.startsWith('important_day.')) {
    const dayId=resolved.value.target.dayId
    const before=meta.importantDays?.find(d=>d.id===dayId)??null
    if (!before&&action.type!=='important_day.create') return fail('重要日已不存在')
    if (before?.startDate&&action.changes.date&&before.startDate>=action.changes.date) return fail('目标日期必须晚于开始日期')
    const deleting=action.type==='important_day.delete'
    const after=deleting?null:normalizeDays([{id:operationId,createdAt:now,...before,...action.changes,updatedAt:now}])[0]
    if (!deleting&&!after) return fail('请检查重要日名称和日期')
    return {ok:true,value:{kind:'important_day',candidate:{
      kind:'important_day',type:action.type,operationId,createdAt:now,expiresAt,
      before,after,target:{dayId},labels:{dayTitle:before?.title},
      expectedDocumentFingerprint:documentFingerprint,expectedTargetFingerprint:before?fingerprintValue(before):null,
      requiresSecondConfirm:deleting,
    }}}
  }
  if (action.type.startsWith('checkin_task.')) {
    const checkinTaskId = resolved.value.target.checkinTaskId
    const existing = checkinTaskId ? meta.checkinTasks.find(task => task.id === checkinTaskId) : null
    if (action.type !== 'checkin_task.create' && !existing) return fail('常驻打卡不存在或已被删除')
    const before = existing ? checkinFieldsOf(existing) : null
    const after = action.type === 'checkin_task.delete' ? null : mergedCheckinFields(action, before)
    if (before && after && JSON.stringify(before) === JSON.stringify(after)) {
      return fail('修改内容与原内容相同')
    }
    if (after) {
      const issue = validateCheckinFields(after)
      if (issue) return fail(issue)
    }
    const records = existing ? meta.checkinRecords.filter(record => record.taskId === existing.id) : []
    return {
      ok: true,
      value: {
        kind: 'checkin_task',
        candidate: {
          kind: 'checkin_task',
          operationId,
          type: action.type,
          target: { ...(existing ? { checkinTaskId: existing.id } : {}) },
          before,
          after,
          expectedDocumentFingerprint: documentFingerprint,
          expectedTargetFingerprint: existing ? fingerprintValue({ task: existing, records }) : null,
          createdAt: now,
          expiresAt,
          requiresSecondConfirm: action.type === 'checkin_task.delete',
          labels: {
            ...(existing ? { checkinTaskTitle: existing.title } : {}),
            ...(existing ? { recordCount: records.length } : {}),
          },
        },
      },
    }
  }

  if (action.type === 'project.create') {
    const after = mergedProjectFields(action, null, today)
    const issue = validateProjectFields(after)
    if (issue) return fail(issue)
    return {
      ok: true,
      value: {
        kind: 'project',
        candidate: {
          kind: 'project',
          operationId,
          type: action.type,
          target: {},
          before: null,
          after,
          expectedDocumentFingerprint: documentFingerprint,
          expectedTargetFingerprint: null,
          createdAt: now,
          expiresAt,
          requiresSecondConfirm: false,
          labels: {},
        },
      },
    }
  }

  const projectId = resolved.value.target.projectId
  const project = projects.find(item => item.id === projectId)
  if (!project) return fail('项目不存在或已被删除')
  const before = projectFieldsOf(project)
  const after = mergedProjectFields(action, before, today)
  if (JSON.stringify(before) === JSON.stringify(after)) return fail('修改内容与原内容相同')
  const issue = validateProjectFields(after)
  if (issue) return fail(issue)
  const dry = updateProjectInDocument([...projects], project.id, after)
  if (isProjectWriteFailure(dry)) return fail(dry.error)
  return {
    ok: true,
    value: {
      kind: 'project',
      candidate: {
        kind: 'project',
        operationId,
        type: action.type,
        target: { projectId: project.id },
        before,
        after,
        expectedDocumentFingerprint: documentFingerprint,
        expectedTargetFingerprint: fingerprintValue(project),
        createdAt: now,
        expiresAt,
        requiresSecondConfirm: false,
        labels: { projectTitle: project.title },
      },
    },
  }
}

export interface AiActionEditFields {
  date?: string
  mode?: string
  repeat?: string
  showOnHome?: boolean
  showOnCalendar?: boolean
  title?: string
  description?: string
  category?: string
  color?: string
  startDate?: string
  reminderEnabled?: boolean
  reminderTime?: string
  endDate?: string
  dueDate?: string
  priority?: string
  status?: string
  plan?: AiPlanFields
}

function candidateOperationId(candidate: SingleActionCandidate): string {
  return candidate.kind === 'task' ? candidate.candidate.operationId : candidate.candidate.operationId
}

/** Current values shown by the editable candidate card. */
export function aiActionCandidateFields(candidate: SingleActionCandidate): AiActionEditFields {
  if (candidate.kind === 'transfer') return {}
  if (candidate.kind === 'important_day') {
    const day = candidate.candidate.after
    if (!day) return {}
    const {title,date,mode,repeat,showOnHome,showOnCalendar} = day
    return {title,date,mode,repeat,showOnHome,showOnCalendar}
  }
  if (candidate.kind === 'schedule') return {}
  if (candidate.kind === 'plan') return { plan: candidate.candidate.plan }
  if (candidate.kind === 'task') {
    const after = candidate.candidate.after
    return after ? {
      title: after.title,
      startDate: after.startDate,
      dueDate: after.dueDate,
      priority: after.priority,
      status: after.status,
    } : {}
  }
  if (candidate.kind === 'checkin_task') {
    const after = candidate.candidate.after
    return after ? {
      title: after.title,
      description: after.description,
      startDate: after.startDate,
      endDate: after.endDate,
      reminderEnabled: after.reminderEnabled,
      reminderTime: after.reminderTime,
    } : {}
  }
  const after = candidate.candidate.after
  return after ? {
    title: after.title,
    description: after.description,
    category: after.category,
    color: after.color,
    priority: after.priority,
    status: after.status,
    startDate: after.startDate,
    endDate: after.endDate,
  } : {}
}

function actionTypeOf(candidate: SingleActionCandidate): AiActionType {
  if (candidate.kind === 'transfer') return 'task.transfer'
  if (candidate.kind === 'schedule') return 'schedule.plan'
  if (candidate.kind === 'plan') return 'plan.create'
  if (candidate.kind === 'important_day' || candidate.kind === 'checkin_task' || candidate.kind === 'project') return candidate.candidate.type
  const type = candidate.candidate.type
  return type === 'create_task' ? 'task.create' : type === 'update_task' ? 'task.update' : 'task.delete'
}

function actionTargetOf(candidate: SingleActionCandidate): AiActionProposal['target'] {
  if (candidate.kind === 'transfer') return candidate.candidate.target
  if (candidate.kind === 'important_day') return candidate.candidate.before ? {dayTitle:candidate.candidate.before.title} : {}
  if (candidate.kind === 'schedule' || candidate.kind === 'plan') return {}
  if (candidate.kind === 'task') {
    const target = candidate.candidate.target
    return {
      projectId: target.projectId,
      stageId: target.stageId,
      ...(target.taskId ? { taskId: target.taskId } : {}),
    }
  }
  if (candidate.kind === 'checkin_task') {
    return candidate.candidate.target.checkinTaskId
      ? { checkinTaskId: candidate.candidate.target.checkinTaskId }
      : {}
  }
  return candidate.candidate.target.projectId
    ? { projectId: candidate.candidate.target.projectId }
    : {}
}

function editChanges(
  type: AiActionType,
  fields: AiActionEditFields,
): AiActionProposal['changes'] {
  if (type.endsWith('.delete')) return {}
  if (type === 'plan.create') {
    const plan = fields.plan
    return plan
      ? {
          title: plan.title,
          startDate: plan.startDate,
          endDate: plan.endDate,
          stages: plan.stages,
        }
      : {}
  }
  const changes: AiActionProposal['changes'] = {}
  if (fields.title !== undefined) changes.title = fields.title
  if (type.startsWith('checkin_task.')) {
    if (fields.reminderEnabled !== undefined) changes.reminderEnabled = fields.reminderEnabled
    if (fields.reminderTime !== undefined) changes.reminderTime = fields.reminderTime
  }
  if (type.startsWith('checkin_task.') || type.startsWith('project.')) {
    if (fields.description !== undefined) changes.description = fields.description
  }
  if (type.startsWith('project.')) {
    if (fields.category !== undefined) changes.category = fields.category
    if (fields.color !== undefined) changes.color = fields.color
  }
  if (fields.startDate !== undefined && !type.startsWith('task.')) changes.startDate = fields.startDate
  if (fields.endDate !== undefined && !type.startsWith('task.')) changes.endDate = fields.endDate
  if (type.startsWith('task.')) {
    if (fields.startDate !== undefined) changes.startDate = fields.startDate
    if (fields.dueDate !== undefined) changes.dueDate = fields.dueDate
  }
  if (fields.priority !== undefined) changes.priority = fields.priority as AiActionProposal['changes']['priority']
  if (fields.status !== undefined) changes.status = fields.status as AiActionProposal['changes']['status']
  return changes
}

/**
 * Rebuilds a candidate from user-edited fields. The operationId is preserved,
 * while document/target fingerprints and field validation are recomputed
 * against the current document before the card can be applied.
 */
export function editAiActionCandidate(
  candidate: SingleActionCandidate,
  fields: AiActionEditFields,
  projects: readonly Project[],
  options: BuildActionOptions,
): AiWriteResult<SingleActionCandidate> {
  if (candidate.kind==='transfer') return fail('请重新选择转入位置')
  if (candidate.kind === 'important_day') {
    if (!candidate.candidate.after) return fail('删除预览不可编辑')
    const parsed = parseAiActionProposal({type:candidate.candidate.type,target:actionTargetOf(candidate),
      changes:{...aiActionCandidateFields(candidate),...fields}})
    if ('error' in parsed) return fail(parsed.error)
    return buildAiActionCandidate(projects,parsed.value,{...options,operationId:candidate.candidate.operationId})
  }
  const merged = { ...aiActionCandidateFields(candidate), ...fields }
  const type = actionTypeOf(candidate)
  return buildAiActionCandidate(projects, {
    type,
    target: actionTargetOf(candidate),
    changes: editChanges(type, merged),
  }, {
    ...options,
    operationId: options.operationId || candidateOperationId(candidate),
  })
}

export function buildStagePlan(plan: StagePlan, projects: readonly Project[], operationId: string, createdAt: string): AiActionCandidate {
  return { kind: 'expansion', candidate: { ...plan, operationId, createdAt,
    expectedDocumentFingerprint: fingerprintProjects(projects),
    expiresAt: new Date(Date.parse(createdAt) + AI_WRITE_OPERATION_TTL_MS).toISOString() } }
}

export function stagePlanIssue(projects: readonly Project[], plan: StagePlan, today: string) {
  const project = projects.find(p => p.id === plan.projectId && !p.isSystem && ['todo','active'].includes(p.status))
  const stage = project?.stages.find(s => s.id === plan.stageId)
  if (!project || !stage) return '项目或阶段不可用，请重新选择。'
  if (!parseStagePlan(plan)) return '请选择任务并填写标题、有效日期和正数工时。'
  const key = stageTitleKey
  const titles = new Set(project.stages.flatMap(s => s.tasks.map(t => key(t.title))))
  for (const t of plan.tasks) {
    if (titles.has(key(t.title))) return '任务名称重复：' + t.title
    titles.add(key(t.title))
    if ([today, project.startDate, stage.startDate].some(d => d && t.dueDate < d) ||
        [project.endDate, stage.endDate].some(d => d && t.dueDate > d)) return t.title + ' 的截止日期须在今天及以后，且符合项目和阶段期限。'
  }
  return ''
}

export function buildTaskBatch(batch: TaskBatch, projects: readonly Project[], operationId: string, createdAt: string): AiActionCandidate {
  return { kind: 'batch', candidate: { ...batch, operationId, createdAt,
    expectedDocumentFingerprint: fingerprintProjects(projects),
    expiresAt: new Date(Date.parse(createdAt) + AI_WRITE_OPERATION_TTL_MS).toISOString() } }
}

function validateCommon(
  candidate: AiActionCandidate,
  projects: readonly Project[],
  options: ExecuteActionOptions,
): AiWriteResult<null> {
  if (!options.permissions?.has('plan:write')) return fail('缺少 plan:write 权限')
  const operationId = candidate.kind === 'task' ? candidate.candidate.operationId : candidate.candidate.operationId
  if (!operationId) return fail('候选操作缺少 operationId')
  const expiresAt = candidate.kind === 'task' ? candidate.candidate.expiresAt : candidate.candidate.expiresAt
  if (Date.parse(parsedNow(options.now)) > Date.parse(expiresAt)) return fail('候选已过期，请重新生成', 'expired')
  const expected = candidate.kind === 'task'
    ? candidate.candidate.expectedDocumentFingerprint
    : candidate.candidate.expectedDocumentFingerprint
  if (fingerprintProjects(projects) !== expected) return fail('数据已变化，请重新生成候选操作', 'stale')
  return { ok: true, value: null }
}

export function executeAiActionCandidate(
  candidate: AiActionCandidate,
  projects: readonly Project[],
  options: ExecuteActionOptions,
): AiWriteResult<{ projects: Project[]; resultId: string }> {
  const validation = validateCommon(candidate, projects, options)
  if (isAiWriteFailure(validation)) return validation
  const now = parsedNow(options.now)
  const today = parsedToday(options.today)

  if (candidate.kind === 'expansion') {
    const { type, projectId, stageId, tasks, operationId } = candidate.candidate
    const issue = stagePlanIssue(projects, { type, projectId, stageId, tasks }, today)
    if (issue) return fail(issue)
    const settings = candidate.candidate.options
    const schedule = settings && stageSchedule(projects, { type, projectId, stageId, tasks }, today, settings)
    if (schedule?.error) return fail(schedule.error)
    const ids = collectProjectIds(projects)
    let next = [...projects]
    for (const [index, row] of tasks.entries()) {
      const task = emptyTask()
      const id = options.idFactory?.() ?? task.id
      if (!id || ids.has(id)) return fail('任务 ID 冲突')
      ids.add(id)
      const created = { ...task, id, title: row.title.trim(),
        ...(settings ? { reminderEnabled: settings.reminders } : {}),
        startDate: '', dueDate: row.dueDate, estimatedHours: row.estimatedHours, priority: row.priority, description: row.reason }
      next = createTaskInDocument(next, projectId, stageId, settings?.schedule && schedule
        ? withTaskSlots(created, schedule.slots[index]) : created)
    }
    return { ok: true, value: { projects: next, resultId: operationId } }
  }
  if (candidate.kind === 'batch') {
    const data = candidate.candidate
    const batch = parseTaskBatch({ type: data.type, actions: data.actions })
    if (!batch) return fail('批量调整包含无效字段或重复任务')
    // Stage each edit against the previous immutable result. Only the session commits.
    let next = [...projects]
    for (const action of batch.actions) {
      const built = buildAiActionCandidate(next, action, { permissions: options.permissions, today,
        now: data.createdAt, operationId: data.operationId })
      if (isAiWriteFailure(built)) return built
      if (built.value.kind !== 'task' || built.value.candidate.type !== 'update_task') return fail('只能批量修改任务')
      const result = executeAiActionCandidate(built.value, next, { ...options, now, today })
      if (isAiWriteFailure(result)) return result
      next = result.value.projects
    }
    return { ok: true, value: { projects: next, resultId: data.operationId } }
  }

  if (candidate.kind === 'plan') {
    const data = candidate.candidate
    let built: ReturnType<typeof buildPlanProject>
    try {
      built = buildPlanProject(data.plan, {
        existingIds: collectProjectIds(projects),
        ...(options.idFactory ? { idFactory: options.idFactory } : {}),
      })
    } catch (error) {
      return fail(error instanceof Error ? error.message : '计划生成失败')
    }
    if (built.ok === false) return fail(built.error)
    const next = [built.project, ...projects]
    if (data.checkin === 'daily' || data.checkin === 'weekdays') {
      const { title, startDate, endDate } = data.plan
      const weekdaysOnly = data.checkin === 'weekdays'
      const added = createCheckinTaskInDocument(next, {
        title, startDate, endDate, weekdaysOnly, description: weekdaysOnly ? '周一至周五打卡' : '每日打卡',
      }, 'checkin-' + built.project.id, now)
      if (isCheckinWriteFailure(added)) return fail(added.error)
      return { ok: true, value: { projects: added.value.projects, resultId: built.project.id } }
    }
    return { ok: true, value: { projects: next, resultId: built.project.id } }
  }

  if (candidate.kind === 'schedule') {
    const data = candidate.candidate
    const built = buildSchedulePlan(projects, {
      week: data.week, append: data.append,
      date: data.date,
      windows: data.windows,
      blocks: data.blocks.map(block => ({
        projectId: block.projectId,
        stageId: block.stageId,
        taskId: block.taskId,
        start: block.start,
        end: block.end,
      })),
    }, today)
    if (built.ok === false) return fail(built.error)
    return { ok: true, value: { projects: built.projects, resultId: data.operationId } }
  }

  if (candidate.kind === 'task') {
    const executed = executeWriteCandidate(candidate.candidate, projects, {
      permissions: options.permissions,
      now,
      today,
      newTaskId: options.newTaskId,
    })
    return isAiWriteFailure(executed)
      ? executed
      : { ok: true, value: { projects: executed.value.projects, resultId: executed.value.taskId } }
  }

  if (candidate.kind === 'transfer') {
    const {taskId,projectId,stageId} = candidate.candidate.target
    const moved = transferInboxTask([...projects], taskId, projectId, stageId)
    if (!moved.projects) return fail(moved.error)
    return {ok:true,value:{projects:moved.projects,resultId:taskId}}
  }
  if (candidate.kind==='important_day') {
    const {before,after,operationId}=candidate.candidate
    const id=before?.id??options.newTaskId??('day-'+operationId)
    const meta=getPlanMeta([...projects])
    const current=meta.importantDays??[]
    const found=current.find(d=>d.id===id)
    if (before?(!found||fingerprintValue(found)!==candidate.candidate.expectedTargetFingerprint):!!found) return fail('重要日已变化，请重新生成预览')
    if (!after&&!before) return fail('缺少重要日目标')
    const item=after?{...after,id,updatedAt:now}:null
    const importantDays=item?(before?current.map(d=>d.id===id?item:d):[...current,item]):current.filter(d=>d.id!==id)
    const next=updatePlanMeta([...projects],m=>item?{...m,importantDays}:addTombstones({...m,importantDays},[{id,kind:'importantDay'}],now))
    return {ok:true,value:{projects:next,resultId:id}}
  }

  if (candidate.kind === 'checkin_task') {
    const data = candidate.candidate
    if (data.type === 'checkin_task.create') {
      if (!data.after) return fail('创建常驻打卡缺少变更内容')
      const result = createCheckinTaskInDocument([...projects], data.after, options.newTaskId || `checkin-${Date.now()}`, now)
      if (isCheckinWriteFailure(result)) return fail(result.error)
      return { ok: true, value: { projects: result.value.projects, resultId: result.value.task.id } }
    }
    if (!data.target.checkinTaskId) return fail('常驻打卡目标无效')
    const existing = getPlanMeta([...projects]).checkinTasks.find(task => task.id === data.target.checkinTaskId)
    if (!existing) return fail('常驻打卡不存在或已被删除')
    const records = getPlanMeta([...projects]).checkinRecords.filter(record => record.taskId === existing.id)
    if (data.expectedTargetFingerprint && fingerprintValue({ task: existing, records }) !== data.expectedTargetFingerprint) {
      return fail('常驻打卡已变化，请重新生成候选操作')
    }
    if (data.type === 'checkin_task.delete') {
      const result = deleteCheckinTaskFromDocument([...projects], existing.id, now)
      if (isCheckinWriteFailure(result)) return fail(result.error)
      return { ok: true, value: { projects: result.value.projects, resultId: result.value.task.id } }
    }
    if (!data.after) return fail('修改常驻打卡缺少变更内容')
    const result = updateCheckinTaskInDocument([...projects], existing.id, data.after, now)
    if (isCheckinWriteFailure(result)) return fail(result.error)
    return { ok: true, value: { projects: result.value.projects, resultId: result.value.task.id } }
  }

  const data = candidate.candidate
  if (data.type === 'project.create') {
    if (!data.after) return fail('创建项目缺少变更内容')
    const projectId = options.newProjectId || `ai-project-${Date.now()}`
    const stageId = options.newStageId || `ai-stage-${Date.now()}`
    const result = createProjectInDocument([...projects], data.after, projectId, stageId, today)
    if (isProjectWriteFailure(result)) return fail(result.error)
    return { ok: true, value: { projects: result.value.projects, resultId: result.value.project.id } }
  }
  if (!data.target.projectId) return fail('项目目标无效')
  const existing = projects.find(project => project.id === data.target.projectId)
  if (!existing) return fail('项目不存在或已被删除')
  if (data.expectedTargetFingerprint && fingerprintValue(existing) !== data.expectedTargetFingerprint) {
    return fail('项目已变化，请重新生成候选操作')
  }
  if (!data.after) return fail('修改项目缺少变更内容')
  const result = updateProjectInDocument([...projects], existing.id, data.after)
  if (isProjectWriteFailure(result)) return fail(result.error)
  return { ok: true, value: { projects: result.value.projects, resultId: result.value.project.id } }
}
