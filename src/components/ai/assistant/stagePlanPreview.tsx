import { useState } from 'react'
import type { Project, Priority } from '../../../types'
import { formatHours } from '../../../lib/actualHours'
import { stagePlanIssue } from '../../../lib/ai/actions/candidate'
import type { StagePlan } from '../../../lib/ai/actions/protocol'
import { Select } from '../../common'

export function StagePlanPreview({ plan, projects, today, status, error, onConfirm, onCancel }: {
  plan: StagePlan & { expiresAt: string }
  projects: Project[]
  today: string
  status: string
  error: string
  onConfirm: (tasks: StagePlan['tasks']) => void
  onCancel: () => void
}) {
  const [rows, setRows] = useState(() => plan.tasks.map(task => ({ task, checked: true })))
  const tasks = rows.filter(row => row.checked).map(row => row.task)
  const { type, projectId, stageId } = plan
  const project = projects.find(p => p.id === projectId)
  const stage = project?.stages.find(s => s.id === stageId)
  const issue = error || (Date.parse(plan.expiresAt) < Date.now() ? '预览已过期，请重新规划。' :
    stagePlanIssue(projects, { type, projectId, stageId, tasks }, today))
  const locked = status !== 'preview'
  return <section className="panel ai-op-preview ai-batch">
    <div className="ai-batch-heading"><h3>阶段任务规划</h3><span>{tasks.length} 项 · {formatHours(tasks.reduce((sum,t) => sum + t.estimatedHours, 0))}h</span></div>
    <b>{project?.title} / {stage?.title}</b>
    {rows.map(({ task, checked }, i) => {
      function edit(patch: Partial<typeof task>, include = checked) {
        setRows(current => current.map((row,j) => j === i ? { checked: include, task: { ...row.task, ...patch } } : row))
      }
      return <div className="ai-batch-row ai-stage-proposal" key={i}>
        <label><input type="checkbox" checked={checked} disabled={locked} onChange={e => edit({}, e.target.checked)}/>任务 {i+1} · {task.title}</label>
        {checked && <>
          <small>{task.reason}</small>
          <input type="text" aria-label="任务名称" value={task.title} disabled={locked} maxLength={100} onChange={e => edit({title:e.target.value})}/>
          <div><small>预计工时（小时）</small><input type="number" aria-label="预计工时" min="0" step="any" disabled={locked}
            value={task.estimatedHours || ''} onChange={e => edit({estimatedHours:Number(e.target.value)})}/></div>
          <div><small>截止日期</small><input type="date" aria-label="截止日期" value={task.dueDate} disabled={locked} onChange={e => edit({dueDate:e.target.value})}/></div>
          <Select aria-label="优先级" value={task.priority} disabled={locked} onChange={e => edit({priority:e.target.value as Priority})}>
            <option value="high">高优先级</option><option value="medium">中优先级</option><option value="low">低优先级</option>
          </Select>
        </>}
      </div>
    })}
    <p className="ai-op-note" role="status">{issue || '确认后一起新增勾选的任务，不修改已有任务或日程。'}</p>
    <div className="ai-op-actions">
      <button className="secondary-btn" type="button" disabled={locked} onClick={onCancel}>取消</button>
      <button className="primary-btn" type="button" disabled={locked || !!issue} onClick={() => onConfirm(tasks)}>确认新增 {tasks.length} 项</button>
    </div>
  </section>
}
