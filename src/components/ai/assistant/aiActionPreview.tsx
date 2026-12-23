import { Select } from '../../common'
import { useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2, Loader2, ShieldAlert, Trash2 } from 'lucide-react'
import type { AiActionCandidate, AiActionEditFields } from '../../../lib/ai/actions'

type FlatActionCandidate = Exclude<AiActionCandidate, { kind: 'schedule' | 'plan' | 'batch' | 'expansion' }>

export type AiActionPreviewStatus = 'preview' | 'applying' | 'applied' | 'failed' | 'cancelled' | 'expired'

import { modes, repeats } from '../../../lib/importantDays'

const TYPE_LABEL: Record<string, string> = {
  create_task: '创建任务',
  update_task: '修改任务',
  delete_task: '删除任务',
  'task.create': '创建任务',
  'task.update': '修改任务',
  'task.transfer':'临时任务转入项目',
  'task.delete': '删除任务',
  'important_day.create':'创建重要日',
  'important_day.update':'修改重要日',
  'important_day.delete':'删除重要日',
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

function viewOf(candidate: FlatActionCandidate): PreviewView {
  if (candidate.kind === 'transfer') {
    const {type,title,destination,operationId,expiresAt} = candidate.candidate
    return {type,target:title,fields:['位置'],before:{位置:'临时任务 · 收集箱'},after:{位置:destination},
      requiresSecondConfirm:false, operationId, expiresAt}
  }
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
  if (candidate.kind==='important_day') {
    const item=candidate.candidate
    return {
      type:item.type,target:item.before?.title??item.after?.title??'重要日',
      fields:['title','date','mode','repeat','showOnHome','showOnCalendar'],
      before:item.before?{...item.before}:null,after:item.after?{...item.after}:null,
      requiresSecondConfirm:item.requiresSecondConfirm,operationId:item.operationId,expiresAt:item.expiresAt,
    }
  }
  if (candidate.kind === 'checkin_task') {
    const item = candidate.candidate
    return {
      type: item.type,
      target: item.labels.checkinTaskTitle ?? item.after?.title ?? '新的常驻打卡',
      fields: ['title', 'description', 'startDate', 'endDate', 'reminderEnabled', 'reminderTime'],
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
  date:'日期',mode:'计时方式',repeat:'重复',showOnHome:'首页展示',showOnCalendar:'日历展示',
  title: '标题',
  description: '说明',
  category: '分类',
  color: '颜色',
  startDate: '开始日期',
  endDate: '结束日期',
  reminderEnabled: '每日提醒',
  reminderTime: '提醒时间',
  dueDate: '截止日期',
  priority: '优先级',
  status: '状态',
}

function displayValue(field: string, value: unknown): string {
  if (value === undefined || value === null || value === '') return '未设置'
  if (field==='mode') return modes[value as keyof typeof modes]
  if (field==='repeat') return repeats[value as keyof typeof repeats]
  if (field==='showOnHome'||field==='showOnCalendar') return value?'开启':'关闭'
  if (field === 'reminderEnabled') return value ? '开启' : '关闭'
  if (field === 'priority') return PRIORITY_LABEL[String(value)] ?? String(value)
  if (field === 'status') return STATUS_LABEL[String(value)] ?? String(value)
  const text = String(value)
  return text.length > 200 ? `${text.slice(0, 200)}…` : text
}

interface AiActionPreviewProps {
  candidate: FlatActionCandidate
  status: AiActionPreviewStatus
  error?: string
  cloud?: 'local' | 'pending'
  now?: string
  onConfirm: (fields?: AiActionEditFields) => void
  onCancel: () => void
  onReset: () => void
}

function draftOf(after: Record<string, unknown> | null, visible: readonly string[]): AiActionEditFields {
  if (!after) return {}
  const fields: AiActionEditFields = {}
  if (typeof after.reminderEnabled === 'boolean') fields.reminderEnabled = after.reminderEnabled
  if (typeof after.reminderTime === 'string') fields.reminderTime = after.reminderTime
  for (const key of ['showOnHome','showOnCalendar'] as const) {
    if (typeof after[key] === 'boolean') fields[key] = after[key]
  }
  for (const key of ['date','mode','repeat','title', 'description', 'category', 'color', 'startDate', 'endDate', 'dueDate', 'priority', 'status'] as const) {
    if (typeof after[key] === 'string') fields[key] = after[key] as string
  }
  return Object.fromEntries(Object.entries(fields).filter(([key]) => visible.includes(key)))
}

const TASK_STATUSES = [
  ['todo', '待开始'], ['doing', '进行中'], ['done', '已完成'], ['paused', '已暂停'],
] as const
const PROJECT_STATUSES = [
  ['todo', '未开始'], ['active', '进行中'], ['paused', '已暂停'], ['done', '已完成'], ['archived', '已归档'],
] as const

function FieldEditor({
  field,
  value,
  project,
  disabled,
  onChange,
}: {
  field: string
  value: string
  project: boolean
  disabled: boolean
  onChange: (value: string) => void
}) {
  if (field === 'mode' || field === 'repeat') return <Select aria-label={FIELD_LABEL[field]} value={value} disabled={disabled} onChange={event=>onChange(event.target.value)}>
    {Object.entries(field === 'mode' ? modes : repeats).map(([key,label])=><option key={key} value={key}>{label}</option>)}
  </Select>
  if (field === 'showOnHome' || field === 'showOnCalendar' || field === 'reminderEnabled') return <Select aria-label={FIELD_LABEL[field]} disabled={disabled} value={value} onChange={event => onChange(event.target.value)}>
    <option value="关闭">关闭</option><option value="开启">开启</option>
  </Select>
  if (field === 'reminderTime') return <input type="time" aria-label="提醒时间" value={value} disabled={disabled} onChange={event => onChange(event.target.value)}/>
  if (field === 'priority') {
    return <Select value={value} disabled={disabled} onChange={event => onChange(event.target.value)} aria-label={FIELD_LABEL[field]}>
      <option value="high">高</option>
      <option value="medium">中</option>
      <option value="low">低</option>
    </Select>
  }
  if (field === 'status') {
    return <Select value={value} disabled={disabled} onChange={event => onChange(event.target.value)} aria-label={FIELD_LABEL[field]}>
      {(project ? PROJECT_STATUSES : TASK_STATUSES).map(([option, label]) => <option key={option} value={option}>{label}</option>)}
    </Select>
  }
  if (field === 'description') {
    return <textarea rows={2} value={value} disabled={disabled} onChange={event => onChange(event.target.value)} aria-label={FIELD_LABEL[field]}/>
  }
  if (field === 'color') {
    return <input type="color" value={value || '#6d75df'} disabled={disabled} onChange={event => onChange(event.target.value)} aria-label={FIELD_LABEL[field]}/>
  }
  if (field === 'date' || field === 'startDate' || field === 'endDate' || field === 'dueDate') {
    return <input type="date" value={value} disabled={disabled} onChange={event => onChange(event.target.value)} aria-label={FIELD_LABEL[field]}/>
  }
  return <input type="text" value={value} disabled={disabled} onChange={event => onChange(event.target.value)} aria-label={FIELD_LABEL[field]}/>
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
  const [draft, setDraft] = useState<AiActionEditFields>(() => draftOf(view.after,view.fields))
  useEffect(() => {
    setDeleteConfirmed(false)
    setDraft(draftOf(view.after,view.fields))
  }, [view.operationId])

  const expired = status === 'preview' && Date.parse(now ?? new Date().toISOString()) > Date.parse(view.expiresAt)
  const isDanger = view.type.endsWith('.delete') || view.type === 'delete_task'
  const project = view.type.startsWith('project.')
  const editable = candidate.kind!=='transfer' && (status === 'preview' || status === 'failed') && !expired && Boolean(view.after) && !isDanger
  const confirmDisabled = status !== 'preview' || expired || (view.requiresSecondConfirm && !deleteConfirmed)

  function setField(field: string, value: string) {
    setDraft(current => ({ ...current, [field]: ["reminderEnabled","showOnHome","showOnCalendar"].includes(field) ? value === "开启" : value, ...(field === "reminderTime" ? { reminderEnabled: true } : {}) }))
  }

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
        const rawCurrent = draft[field as keyof AiActionEditFields]
        const current = typeof rawCurrent === 'boolean' ? displayValue(field, rawCurrent) : typeof rawCurrent === 'string' ? rawCurrent : ''
        const after = view.after
          ? (editable ? current : displayValue(field, view.after[field]))
          : '—（删除）'
        const changed = Boolean(view.after) && Boolean(view.before) && before !== (editable ? displayValue(field,rawCurrent) : after)
        return <div key={field} className={`ai-op-row ${changed ? 'changed' : ''}`} role="row">
          <span role="cell">{FIELD_LABEL[field] ?? field}</span>
          <span role="cell">{before}</span>
          <span role="cell" className={editable ? 'ai-op-edit-cell' : ''}>
            {editable
              ? <FieldEditor field={field} value={current} project={project} disabled={!editable} onChange={value => setField(field, value)}/>
              : after}
          </span>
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
      <span>{view.type.startsWith('important_day.')?'我确认删除该重要日及其提醒':view.type.startsWith('checkin_task.')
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
        <button type="button" className="primary-btn small" onClick={() => onConfirm(editable ? draft : undefined)}>重试</button>
      </>}
      {status === 'preview' && !expired && <>
        <button type="button" className="secondary-btn small" onClick={onCancel}>取消</button>
        <button
          type="button"
          className={isDanger ? 'danger-btn small' : 'primary-btn small'}
          disabled={confirmDisabled}
          onClick={() => onConfirm(editable ? draft : undefined)}
        >
          {isDanger ? <Trash2 size={14}/> : null} {isDanger ? '确认删除' : '确认应用'}
        </button>
      </>}
    </div>
  </section>
}
