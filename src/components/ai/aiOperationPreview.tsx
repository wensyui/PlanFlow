import { useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2, Loader2, ShieldAlert, Trash2 } from 'lucide-react'
import type { AiTaskFields, AiWriteCandidate, AiWriteCandidateStatus } from '../../lib/ai/writeOperations'

const TYPE_LABEL: Record<AiWriteCandidate['type'], string> = {
  create_task: '创建任务',
  update_task: '修改任务',
  delete_task: '删除任务',
}

const FIELDS: Array<{ key: keyof AiTaskFields; label: string }> = [
  { key: 'title', label: '标题' },
  { key: 'startDate', label: '开始日期' },
  { key: 'dueDate', label: '截止日期' },
  { key: 'priority', label: '优先级' },
  { key: 'status', label: '状态' },
]

const PRIORITY_LABEL: Record<string, string> = { high: '高', medium: '中', low: '低' }
const STATUS_LABEL: Record<string, string> = { todo: '待开始', doing: '进行中', done: '已完成', paused: '已暂停' }

function displayValue(field: keyof AiTaskFields, value: string | undefined): string {
  if (value === undefined || value === null || value === '') return '未设置'
  if (field === 'priority') return PRIORITY_LABEL[value] ?? value
  if (field === 'status') return STATUS_LABEL[value] ?? value
  return value
}

interface AiOperationPreviewProps {
  candidate: AiWriteCandidate
  status: AiWriteCandidateStatus
  error?: string
  cloud?: 'local' | 'pending'
  now?: string
  onConfirm: () => void
  onCancel: () => void
  onReset: () => void
}

export function AiOperationPreview({
  candidate,
  status,
  error,
  cloud,
  now,
  onConfirm,
  onCancel,
  onReset,
}: AiOperationPreviewProps) {
  const [deleteConfirmed, setDeleteConfirmed] = useState(false)
  useEffect(() => { setDeleteConfirmed(false) }, [candidate.operationId])

  const expired = status === 'preview' && Date.parse(now ?? new Date().toISOString()) > Date.parse(candidate.expiresAt)
  const target = [candidate.labels.projectTitle, candidate.labels.stageTitle, candidate.labels.taskTitle]
    .filter(Boolean)
    .join(' · ')
  const confirmDisabled = status !== 'preview' || expired || (candidate.requiresSecondConfirm && !deleteConfirmed)
  const isDanger = candidate.type === 'delete_task'

  return <section className="panel ai-op-preview" data-ai-operation-preview>
    <div className="ai-op-head">
      <div>
        <div className="eyebrow">CANDIDATE · NOT APPLIED</div>
        <h3>{TYPE_LABEL[candidate.type]}</h3>
        <p className="ai-op-target">{target || '未知目标'}</p>
      </div>
      <span className={`ai-op-badge ${isDanger ? 'danger' : ''}`}>{isDanger ? '需二次确认' : '待确认'}</span>
    </div>

    <div className="ai-op-grid" role="table" aria-label="变更预览">
      <div className="ai-op-grid-head" role="row">
        <span role="columnheader">字段</span>
        <span role="columnheader">当前</span>
        <span role="columnheader">变更后</span>
      </div>
      {FIELDS.map(field => {
        const before = candidate.before ? displayValue(field.key, candidate.before[field.key]) : '—'
        const after = candidate.after ? displayValue(field.key, candidate.after[field.key]) : '—（删除）'
        const changed = Boolean(candidate.after) && Boolean(candidate.before) && before !== after
        return <div key={field.key} className={`ai-op-row ${changed ? 'changed' : ''}`} role="row">
          <span role="cell">{field.label}</span>
          <span role="cell">{before}</span>
          <span role="cell">{after}</span>
        </div>
      })}
    </div>

    <p className="ai-op-note">
      候选操作不会自动执行。确认时会重新检查权限、文档指纹、目标任务和 10 分钟有效期。
    </p>

    {candidate.requiresSecondConfirm && status === 'preview' && !expired && <label className="ai-op-danger-check">
      <input type="checkbox" checked={deleteConfirmed} onChange={event => setDeleteConfirmed(event.target.checked)}/>
      <span>我确认删除该任务，并接受现有删除清理（活动计时/番茄钟、专注关联、历史标签）</span>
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
