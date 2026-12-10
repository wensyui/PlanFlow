import { useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2, Loader2, ShieldAlert, Trash2 } from 'lucide-react'
import type { AiActionCandidate } from '../../../lib/ai/actions'

export type AiActionPreviewStatus = 'preview' | 'applying' | 'applied' | 'failed' | 'cancelled' | 'expired'

const TYPE_LABEL: Record<string, string> = {
  create_task: '创建任务',
  update_task: '修改任务',
  delete_task: '删除任务',
  'task.create': '创建任务',
  'task.update': '修改任务',
  'task.delete': '删除任务',
  'checkin_task.create': '创建常驻打卡',
  'checkin_task.update': '修改常驻打卡',
  'checkin_task.delete': '删除常驻打卡',
  'project.create': '创建项目',
  'project.update': '修改项目',
}

const PRIORITY_LABEL: Record<string, string> = { high: '高', medium: '中', low: '低' }
const STATUS_LABEL: Record<string, string> = {
  todo: '待开始', doing: '进行中', done: '已完成', paused: '已暂停',
  active: '进行中', archived: '已归档',
}

interface PreviewView {
  type: string
  target: string
  fields: readonly string[]
  before: Record<string, unknown> | null
  after: Record<string, unknown> | null
  requiresSecondConfirm: boolean
  operationId: string
  expiresAt: string
  recordCount?: number
}

function viewOf(candidate: AiActionCandidate): PreviewView {
  if (candidate.kind === 'task') {
    const item = candidate.candidate
    return {
      type: item.type,
      target: [item.labels.projectTitle, item.labels.stageTitle, item.labels.taskTitle].filter(Boolean).join(' · '),
      fields: ['title', 'startDate', 'dueDate', 'priority', 'status'],
      before: item.before as unknown as Record<string, unknown> | null,
      after: item.after as unknown as Record<string, unknown> | null,
      requiresSecondConfirm: item.requiresSecondConfirm,
      operationId: item.operationId,
      expiresAt: item.expiresAt,
    }
  }
  if (candidate.kind === 'checkin_task') {
    const item = candidate.candidate
    return {
      type: item.type,
      target: item.labels.checkinTaskTitle ?? '新的常驻打卡',
      fields: ['title', 'description', 'startDate', 'endDate'],
      before: item.before as unknown as Record<string, unknown> | null,
      after: item.after as unknown as Record<string, unknown> | null,
      requiresSecondConfirm: item.requiresSecondConfirm,
      operationId: item.operationId,
      expiresAt: item.expiresAt,
      ...(item.labels.recordCount !== undefined ? { recordCount: item.labels.recordCount } : {}),
    }
  }
  const item = candidate.candidate
  return {
    type: item.type,
    target: item.labels.projectTitle ?? '新项目',
    fields: ['title', 'description', 'category', 'color', 'priority', 'status', 'startDate', 'endDate'],
    before: item.before as unknown as Record<string, unknown> | null,
    after: item.after as unknown as Record<string, unknown> | null,
    requiresSecondConfirm: item.requiresSecondConfirm,
    operationId: item.operationId,
    expiresAt: item.expiresAt,
  }
}

const FIELD_LABEL: Record<string, string> = {
  title: '标题',
  description: '说明',
  category: '分类',
  color: '颜色',
  startDate: '开始日期',
  endDate: '结束日期',
  dueDate: '截止日期',
  priority: '优先级',
  status: '状态',
}

function displayValue(field: string, value: unknown): string {
  if (value === undefined || value === null || value === '') return '未设置'
  if (field === 'priority') return PRIORITY_LABEL[String(value)] ?? String(value)
  if (field === 'status') return STATUS_LABEL[String(value)] ?? String(value)
  const text = String(value)
  return text.length > 200 ? `${text.slice(0, 200)}…` : text
}

interface AiActionPreviewProps {
  candidate: AiActionCandidate
  status: AiActionPreviewStatus
  error?: string
  cloud?: 'local' | 'pending'
  now?: string
  onConfirm: () => void
  onCancel: () => void
  onReset: () => void
}

export function AiActionPreview({
  candidate,
  status,
  error,
  cloud,
  now,
  onConfirm,
  onCancel,
  onReset,
}: AiActionPreviewProps) {
  const view = viewOf(candidate)
  const [deleteConfirmed, setDeleteConfirmed] = useState(false)
  useEffect(() => { setDeleteConfirmed(false) }, [view.operationId])

  const expired = status === 'preview' && Date.parse(now ?? new Date().toISOString()) > Date.parse(view.expiresAt)
  const isDanger = view.type.endsWith('.delete') || view.type === 'delete_task'
  const confirmDisabled = status !== 'preview' || expired || (view.requiresSecondConfirm && !deleteConfirmed)

  return <section className="panel ai-op-preview" data-ai-action-preview>
    <div className="ai-op-head">
      <div>
        <div className="eyebrow">CANDIDATE · NOT APPLIED</div>
        <h3>{TYPE_LABEL[view.type] ?? view.type}</h3>
        <p className="ai-op-target">{view.target || '未指定目标'}</p>
      </div>
      <span className={`ai-op-badge ${isDanger ? 'danger' : ''}`}>{isDanger ? '需二次确认' : '待确认'}</span>
    </div>

    <div className="ai-op-grid" role="table" aria-label="变更预览">
      <div className="ai-op-grid-head" role="row">
        <span role="columnheader">字段</span>
        <span role="columnheader">当前</span>
        <span role="columnheader">变更后</span>
      </div>
      {view.fields.map(field => {
        const before = view.before ? displayValue(field, view.before[field]) : '—'
        const after = view.after ? displayValue(field, view.after[field]) : '—（删除）'
        const changed = Boolean(view.after) && Boolean(view.before) && before !== after
        return <div key={field} className={`ai-op-row ${changed ? 'changed' : ''}`} role="row">
          <span role="cell">{FIELD_LABEL[field] ?? field}</span>
          <span role="cell">{before}</span>
          <span role="cell">{after}</span>
        </div>
      })}
    </div>

    <p className="ai-op-note">
      候选操作不会自动执行。确认时会重新检查权限、数据指纹、目标和 10 分钟有效期。
    </p>

    {isDanger && view.type.startsWith('checkin_task.') && <p className="ai-op-danger-note">
      <AlertTriangle size={14}/> 删除该常驻打卡会同时删除其全部关联记录（{view.recordCount ?? 0} 条）和汇总，不能撤销。
    </p>}

    {view.requiresSecondConfirm && status === 'preview' && !expired && <label className="ai-op-danger-check">
      <input type="checkbox" checked={deleteConfirmed} onChange={event => setDeleteConfirmed(event.target.checked)}/>
      <span>{view.type.startsWith('checkin_task.')
        ? '我确认删除该常驻打卡及其全部关联打卡记录'
        : '我确认删除该任务，并接受现有删除清理（活动计时/番茄钟、专注关联、历史标签）'}</span>
    </label>}

    {expired && <div className="ai-list-error" role="alert"><AlertTriangle size={14}/><span>候选已过期，请重新生成。</span></div>}
    {status === 'failed' && <div className="ai-list-error" role="alert"><AlertTriangle size={14}/><span>{error || '应用失败'}</span></div>}
    {status === 'applied' && <div className="ai-op-result success" role="status">
      <CheckCircle2 size={15}/>
      <span>已应用到本地{cloud === 'pending' ? '，云端同步状态见顶部同步指示' : '（本地模式）'}。</span>
    </div>}
    {status === 'cancelled' && <div className="ai-op-result muted" role="status"><ShieldAlert size={15}/><span>已取消，不会写入任何数据。</span></div>}
    {status === 'applying' && <div className="ai-op-result muted" role="status"><Loader2 size={15} className="ai-spinner"/><span>正在应用并重新校验…</span></div>}

    <div className="ai-op-actions">
      {(status === 'applied' || status === 'cancelled' || expired) && <button type="button" className="secondary-btn small" onClick={onReset}>关闭候选</button>}
      {status === 'failed' && <>
        <button type="button" className="secondary-btn small" onClick={onCancel}>取消</button>
        <button type="button" className="primary-btn small" onClick={onConfirm}>重试</button>
      </>}
      {status === 'preview' && !expired && <>
        <button type="button" className="secondary-btn small" onClick={onCancel}>取消</button>
        <button
          type="button"
          className={isDanger ? 'danger-btn small' : 'primary-btn small'}
          disabled={confirmDisabled}
          onClick={onConfirm}
        >
          {isDanger ? <Trash2 size={14}/> : null} {isDanger ? '确认删除' : '确认应用'}
        </button>
      </>}
    </div>
  </section>
}
