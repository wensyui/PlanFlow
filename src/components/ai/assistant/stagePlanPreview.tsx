import { reviewStage, stageSchedule, type StageRow, type StageOptions } from '../../../lib/ai/actions/stageSchedule'
import type { StageFeedback } from '../../../lib/ai/agent/nextAction'
import { useState } from 'react'
import type { Project, Priority } from '../../../types'
import { formatHours } from '../../../lib/actualHours'
import { stagePlanIssue } from '../../../lib/ai/actions/candidate'
import type { StagePlan } from '../../../lib/ai/actions/protocol'
import { Select } from '../../common'

export function StagePlanPreview({ preferences, feedback, onReview, sending, autoSchedule, plan, projects, today, status, error, onConfirm, onCancel }: {
  preferences?: import('../../../lib/ai/agent/preferences').PlanningPreferences
  feedback?: StageFeedback
  sending: boolean
  onReview?: (feedback: StageFeedback) => void
  autoSchedule: boolean
  plan: StagePlan & { expiresAt: string }
  projects: Project[]
  today: string
  status: string
  error: string
  onConfirm: (tasks: StagePlan['tasks'], options: StageOptions) => void
  onCancel: () => void
}) {
  const [request, setRequest] = useState('')
  const [draftOptions, setOptions] = useState<StageOptions>(feedback?.options ?? { schedule: autoSchedule, reminders: true, weekdays: preferences?.weekdays ?? true, start: preferences?.start ?? '09:00', end: preferences?.end ?? '18:00' })
  const options = { ...draftOptions, breaks: preferences?.breaks }
  const [initial] = useState(() => {
    const original = plan.tasks.map(task => ({ task, checked: true }))
    return { original, ...reviewStage(projects, plan, original, today, options) }
  })
  const [rows, setRows] = useState(initial.rows)
  const [revision, setRevision] = useState<{ before: StageRow[]; notes: string[] } | null>(() =>
    initial.notes.length ? { before: initial.original, notes: initial.notes } : null)
  const review = reviewStage(projects, plan, rows, today, options)
  const tasks = rows.filter(row => row.checked).map(row => row.task)
  const { type, projectId, stageId } = plan
  const project = projects.find(p => p.id === projectId)
  const stage = project?.stages.find(s => s.id === stageId)
  const validation = error || (Date.parse(plan.expiresAt) < Date.now() ? '预览已过期，请重新规划。' :
    stagePlanIssue(projects, { type, projectId, stageId, tasks }, today))
  const schedule = !validation && options.schedule ? stageSchedule(projects, { type, projectId, stageId, tasks }, today, options) : null
  const issue = validation || schedule?.error
  const locked = sending || status !== 'preview'
  const total = tasks.reduce((sum,t) => sum + t.estimatedHours, 0)
  return <section className="panel ai-op-preview ai-batch">
    <div className="ai-batch-heading"><h3>阶段任务规划</h3><span>{tasks.length} 项 · {formatHours(total)}h</span></div>
    <b>{project?.title} / {stage?.title}</b>
    {feedback && <details className="stage-review">
      <summary>复核前后 · {feedback.tasks.length} 项 → {tasks.length} 项 · {formatHours(feedback.tasks.reduce((sum,t) => sum + t.estimatedHours,0))}h → {formatHours(total)}h</summary>
      {feedback.issue && <span>原方案问题 · {feedback.issue}</span>}
      {feedback.tasks.map((t,i) => <span key={i}>{t.title} · {formatHours(t.estimatedHours)}h · {t.dueDate}</span>)}
    </details>}
    <fieldset className="stage-options" disabled={locked}>
      <legend>同时应用</legend>
      <label><input type="checkbox" checked={options.schedule} onChange={e => setOptions({...options, schedule:e.target.checked})}/>自动排程</label>
      <label><input type="checkbox" checked={options.reminders} onChange={e => setOptions({...options, reminders:e.target.checked})}/>到期提醒（按全局设置）</label>
      {options.schedule && <>
        {!!options.breaks?.length && <small>每日避开 {options.breaks.map(b=>b.start+'–'+b.end).join('、')}</small>}
        <label><input type="checkbox" checked={options.weekdays} onChange={e => setOptions({...options, weekdays:e.target.checked})}/>跳过周末</label>
        <div><input type="time" step={900} aria-label="每日开始" value={options.start} onChange={e => setOptions({...options, start:e.target.value})}/>
          至<input type="time" step={900} aria-label="每日结束" value={options.end} onChange={e => setOptions({...options, end:e.target.value})}/></div>
        <small>从明天起最多安排 14 天，优先安排临近截止的任务，按 15 分钟向上取整，避开已有排程。</small>
      </>}
    </fieldset>
    {revision && <div className="stage-review" role="status">
      <b>已修正预览 · 尚未写入</b>
      {revision.notes.map((note,i) => <span key={i}>{note}</span>)}
      <button type="button" className="text-btn" disabled={locked} onClick={() => {
        setRows(revision.before)
        setRevision(null)
      }}>撤销修正</button>
    </div>}
    {!locked && review.notes.length > 0 && <div className="stage-review">
      <b>建议修正</b>
      {review.notes.map((note,i) => <span key={i}>{note}</span>)}
      <button type="button" className="secondary-btn" onClick={() => {
        setRevision({ before: rows, notes: review.notes })
        setRows(review.rows)
      }}>采用建议</button>
    </div>}
    {review.shortage > 0 && <div className="stage-review" role="alert">
      <b>可用时间还差 {formatHours(review.shortage)}h</b>
      即使在项目和阶段期限内顺延至可排的最后一天，未来 14 天的空档仍不够。请扩大可用时间窗或减少勾选项。
    </div>}
    {rows.map(({ task, checked }, i) => {
      const index = tasks.indexOf(task)
      function edit(patch: Partial<typeof task>, include = checked) {
        setRevision(null)
        setRows(current => current.map((row,j) => j === i ? { checked: include, task: { ...row.task, ...patch } } : row))
      }
      return <div className="ai-batch-row ai-stage-proposal" key={i}>
        <label><input type="checkbox" checked={checked} disabled={locked} onChange={e => edit({}, e.target.checked)}/>任务 {i+1} · {task.title}</label>
        {checked && <>
          <small>{task.reason}</small>
          {schedule && <div className="stage-slots">
            {schedule.slots[index].map(slot => <span key={slot.start}>{slot.start.replace('T',' ')} – {slot.end.slice(11)}</span>)}
            {schedule.missing[index] > 0 && <strong>还缺 {formatHours(schedule.missing[index])}h</strong>}
          </div>}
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
    {onReview && <div className="stage-review stage-reflect">
      <input aria-label="复核要求" placeholder="可选，例如把大任务拆成两小时以内的小任务" value={request}
        maxLength={240} disabled={locked} onChange={event => setRequest(event.target.value)}/>
      <button type="button" className="secondary-btn" disabled={locked || !tasks.length || Date.now() > Date.parse(plan.expiresAt)}
        onClick={() => onReview({ tasks, options, issue: issue || '', missingHours: schedule?.missing ?? [],
          shortage: review.shortage, corrections: [...(revision?.notes ?? []), ...review.notes], request: request.trim() })}>AI 复核</button>
      <small>按勾选内容重新规划，调用一次模型并计费。新预览仍需确认。</small>
    </div>}
    <p className="ai-op-note" role="status">{issue || '确认后一起新增勾选的任务，不修改已有任务或日程。'}</p>
    <div className="ai-op-actions">
      <button className="secondary-btn" type="button" disabled={locked} onClick={onCancel}>取消</button>
      <button className="primary-btn" type="button" disabled={locked || !!issue} onClick={() => onConfirm(tasks, options)}>确认新增 {tasks.length} 项</button>
    </div>
  </section>
}
