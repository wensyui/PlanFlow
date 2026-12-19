import { ListChecks } from 'lucide-react'
import { useState } from 'react'
import { Select } from '../../common'
import type { Project, Priority } from '../../../types'
import { dateFromDayNumber, dateToDayNumber } from '../../../date'
import { projectTaskRefs, readProjects } from '../../../lib/ai/commands/selectors'
import type { AiActionProposal, TaskBatch } from '../../../lib/ai/actions/protocol'

function activeTasks(projects: readonly Project[]) {
  return projectTaskRefs(readProjects({ projects }, false)).filter(({ project, task }) =>
    ['active', 'todo'].includes(project.status) && ['doing', 'todo'].includes(task.status))
}

export function suggestTaskBatch(projects: readonly Project[], today: string, overdue: boolean): TaskBatch {
  const tomorrow = dateFromDayNumber(dateToDayNumber(today)! + 1)
  const tasks = activeTasks(projects).filter(({ task }) => task.dueDate && (!overdue || task.dueDate < today))
    .sort((a, b) => a.task.dueDate.localeCompare(b.task.dueDate)).slice(0, 8)
  return { type: 'task.batch', actions: tasks.map(({ project, stage, task }) => ({
    type: 'task.update', target: { projectId: project.id, stageId: stage.id, taskId: task.id },
    changes: { dueDate: task.dueDate <= today ? tomorrow : dateFromDayNumber(dateToDayNumber(task.dueDate)! + 1) },
  })) }
}

const priorities = { high: '高', medium: '中', low: '低' }
export function TaskBatchPreview({ projects, batch, status, error, onConfirm, onCancel }: {
  projects: readonly Project[]
  batch: TaskBatch & { expiresAt: string }
  status: string
  error: string
  onConfirm: (actions: AiActionProposal[]) => void
  onCancel: () => void
}) {
  const [rows, setRows] = useState(() => {
    const refs = activeTasks(projects)
    return batch.actions.map(action => ({ action, checked: true, ref: refs.find(({ task, project, stage }) =>
      task.id === action.target.taskId && project.id === action.target.projectId && stage.id === action.target.stageId) }))
  })
  const expired = Date.now() > Date.parse(batch.expiresAt)
  const disabled = status !== 'preview' || expired
  const selected = rows.filter(row => row.checked)
  const invalid = selected.some(row => !row.ref || !row.action.changes.dueDate)
  return <section className="panel ai-op-preview ai-batch">
    <div className="ai-batch-heading">
      <ListChecks size={20}/><h3>批量调整任务</h3>
      <span aria-live="polite">已选 {selected.length} / {rows.length}</span>
      <button type="button" className="text-btn" disabled={disabled} onClick={() =>
        setRows(rows.map(row => ({ ...row, checked: selected.length !== rows.length })))}>
        {selected.length === rows.length ? '全不选' : '全选'}
      </button>
    </div>
    <p className="ai-op-note">按截止日从早到晚选取，最多 8 项。到期和逾期任务建议改到明天，其余顺延一天。可逐项修改或取消勾选。</p>
    {rows.map(({ action, checked, ref }, index) => {
      const update = (changes: AiActionProposal['changes'], include = checked) => setRows(current =>
        current.map((row, i) => i !== index ? row : { ...row, checked: include, action: { ...action, changes: { ...action.changes, ...changes } } }))
      return <div key={action.target.taskId} className="ai-batch-row">
        <label><input type="checkbox" disabled={disabled} checked={checked} onChange={e => update({}, e.target.checked)}/>
          {ref ? <span><b>{ref.task.title}</b><small>{ref.project.title} · {ref.stage.title}</small></span> : '目标不可用，请取消勾选'}</label>
        {ref && checked && <>
          <div><small>截止日期 · 原 {ref.task.dueDate || '未设'}</small>
          <input type="date" aria-label={ref.task.title + ' 新截止日期'} value={action.changes.dueDate ?? ''} disabled={disabled}
            onChange={e => update({ dueDate: e.target.value })}/>
          </div>
          <div><small>优先级 · 原{priorities[ref.task.priority]}</small>
          <Select aria-label={ref.task.title + ' 新优先级'} value={action.changes.priority ?? ref.task.priority} disabled={disabled}
            onChange={e => update({ priority: e.target.value as Priority })}>
            <option value="high">高优先级</option><option value="medium">中优先级</option><option value="low">低优先级</option>
          </Select></div>
        </>}
      </div>
    })}
    <p className="ai-op-note">{error || (expired ? '预览已过期，请重新生成。' : invalid ? '请补全日期或移除无效任务。' : '10 分钟内有效，任一项校验失败则整组不写入。')}</p>
    <div className="ai-op-actions">
      <button type="button" className="secondary-btn" disabled={status !== 'preview'} onClick={onCancel}>取消</button>
      <button type="button" className="primary-btn" disabled={disabled || invalid || !selected.length}
        onClick={() => onConfirm(selected.map(row => row.action))}>确认应用 {selected.length} 项</button>
    </div>
  </section>
}
