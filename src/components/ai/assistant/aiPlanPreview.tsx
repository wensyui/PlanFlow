import { Select } from '../../common'
import { formatHours } from '../../../lib/actualHours'
import { useEffect, useState } from 'react'
import { AlertTriangle, CalendarDays, CheckCircle2, ListChecks, ListTree, Loader2, ShieldAlert } from 'lucide-react'
import type { AiPlanFields, AiPlanSubtaskInput, AiPlanTaskInput } from '../../../lib/ai/actions'
import type { PlanActionCandidate } from '../../../lib/ai/actions'
import { summarizeAiPlan, validateAiPlan } from '../../../lib/ai/planBuilder'
import type { AiActionPreviewStatus } from './aiActionPreview'

interface AiPlanPreviewProps {
  candidate: PlanActionCandidate
  status: AiActionPreviewStatus
  error?: string
  cloud?: 'local' | 'pending'
  now?: string
  onConfirm: (plan: AiPlanFields, checkin?: PlanActionCandidate['checkin']) => void
  onCancel: () => void
  onReset: () => void
}

function clonePlan(plan: AiPlanFields): AiPlanFields {
  return JSON.parse(JSON.stringify(plan)) as AiPlanFields
}

function updateSubtask(
  nodes: AiPlanSubtaskInput[],
  path: number[],
  value: string,
): AiPlanSubtaskInput[] {
  const [head, ...rest] = path
  return nodes.map((node, index) => {
    if (index !== head) return node
    if (rest.length === 0) return { ...node, title: value }
    return { ...node, subtasks: updateSubtask(node.subtasks ?? [], rest, value) }
  })
}

function SubtaskEditor({
  nodes,
  path,
  label,
  disabled,
  onChange,
}: {
  nodes: AiPlanSubtaskInput[]
  path: number[]
  label: string
  disabled: boolean
  onChange: (path: number[], value: string) => void
}) {
  return <div className="ai-plan-subtasks">
    {nodes.map((node, index) => {
      const current = [...path, index]
      const name = current.map(item => item + 1).join('.')
      return <div className="ai-plan-subtask" key={name}>
        <input
          type="text"
          value={node.title}
          disabled={disabled}
          aria-label={`${label} 子任务 ${name} 标题`}
          onChange={event => onChange(current, event.target.value)}
        />
        {node.subtasks?.length ? <SubtaskEditor
          nodes={node.subtasks}
          path={current}
          label={label}
          disabled={disabled}
          onChange={onChange}
        /> : null}
      </div>
    })}
  </div>
}

export function AiPlanPreview({
  candidate,
  status,
  error,
  cloud,
  now,
  onConfirm,
  onCancel,
  onReset,
}: AiPlanPreviewProps) {
  const [checkin, setCheckin] = useState<PlanActionCandidate['checkin']>()
  const [draft, setDraft] = useState<AiPlanFields>(() => clonePlan(candidate.plan))
  useEffect(() => {
    setCheckin(undefined)
    setDraft(clonePlan(candidate.plan))
  }, [candidate.operationId])

  const issue = validateAiPlan(draft)
  const expired = status === 'preview'
    && Date.parse(now ?? new Date().toISOString()) > Date.parse(candidate.expiresAt)
  const editable = status === 'preview' && !expired
  const summary = summarizeAiPlan(draft)
  const total = draft.stages.flatMap(stage => stage.tasks).reduce((sum, task) => sum + (task.estimatedHours ?? 2), 0)

  function setProject(field: 'title' | 'startDate' | 'endDate', value: string) {
    setDraft(current => ({ ...current, [field]: value }))
  }

  function setStageTitle(index: number, value: string) {
    setDraft(current => ({
      ...current,
      stages: current.stages.map((stage, stageIndex) => stageIndex === index ? { ...stage, title: value } : stage),
    }))
  }

  function setTaskField(
    stageIndex: number,
    taskIndex: number,
    field: keyof Pick<AiPlanTaskInput, 'title' | 'dueDate' | 'priority' | 'estimatedHours'>,
    value: string,
  ) {
    setDraft(current => ({
      ...current,
      stages: current.stages.map((stage, si) => si !== stageIndex ? stage : {
        ...stage,
        tasks: stage.tasks.map((task, ti) => {
          if (ti !== taskIndex) return task
          if (field === 'estimatedHours') {
            const hours = value === '' ? undefined : Number(value)
            return { ...task, estimatedHours: hours }
          }
          if (field === 'priority') return { ...task, priority: value as AiPlanTaskInput['priority'] }
          return { ...task, [field]: value }
        }),
      }),
    }))
  }

  function setSubtaskTitle(stageIndex: number, taskIndex: number, path: number[], value: string) {
    setDraft(current => ({
      ...current,
      stages: current.stages.map((stage, si) => si !== stageIndex ? stage : {
        ...stage,
        tasks: stage.tasks.map((task, ti) => ti !== taskIndex
          ? task
          : { ...task, subtasks: updateSubtask(task.subtasks ?? [], path, value) }),
      }),
    }))
  }

  return <section className="panel ai-op-preview ai-plan-preview" data-ai-plan-preview data-ai-plan-status={status}>
    <div className="ai-op-head">
      <div>
        <div className="eyebrow">NEW PROJECT PLAN · CANDIDATE · NOT APPLIED</div>
        <h3>智能任务拆解</h3>
        <p className="ai-op-target">
          <CalendarDays size={14}/> {summary.stages} 个阶段 · {summary.tasks} 个任务 · {summary.subtasks} 个子任务
        </p>
      </div>
      <span className={`ai-op-badge ${expired ? 'danger' : ''}`}>{expired ? '已过期' : '待确认'}</span>
    </div>

    <b>预计总工时 {formatHours(total)} 小时</b>
    <div className="agent-choices" role="group" aria-label="同步创建同名打卡">
      <span>同名打卡</span>
      {([undefined, 'weekdays', 'daily'] as const).map(value =>
        <button type="button" key={value ?? 'none'} disabled={!editable} aria-pressed={checkin === value}
          onClick={() => setCheckin(value)}>{value === 'daily' ? '每天' : value === 'weekdays' ? '周一至周五' : '不创建'}</button>)}
    </div>
    <div className="ai-plan-project">
      <label>
        <span>项目标题</span>
        <input type="text" value={draft.title} disabled={!editable} aria-label="项目标题"
          onChange={event => setProject('title', event.target.value)}/>
      </label>
      <label>
        <span>开始日期</span>
        <input type="date" value={draft.startDate} disabled={!editable} aria-label="项目开始日期"
          onChange={event => setProject('startDate', event.target.value)}/>
      </label>
      <label>
        <span>结束日期</span>
        <input type="date" value={draft.endDate} disabled={!editable} aria-label="项目结束日期"
          onChange={event => setProject('endDate', event.target.value)}/>
      </label>
    </div>

    <div className="ai-plan-tree">
      {draft.stages.map((stage, stageIndex) => <section className="ai-plan-stage" key={stageIndex}>
        <div className="ai-plan-stage-head">
          <span className="ai-plan-index">{stageIndex + 1}</span>
          <input type="text" value={stage.title} disabled={!editable} aria-label={`阶段 ${stageIndex + 1} 标题`}
            onChange={event => setStageTitle(stageIndex, event.target.value)}/>
          <small><ListChecks size={12}/> {stage.tasks.length} 个任务</small>
        </div>

        {stage.tasks.map((task, taskIndex) => <div className="ai-plan-task" key={taskIndex}>
          <div className="ai-plan-task-row">
            <input type="text" value={task.title} disabled={!editable}
              aria-label={`阶段 ${stageIndex + 1} 任务 ${taskIndex + 1} 标题`}
              onChange={event => setTaskField(stageIndex, taskIndex, 'title', event.target.value)}/>
            <input type="date" value={task.dueDate ?? ''} disabled={!editable}
              aria-label={`阶段 ${stageIndex + 1} 任务 ${taskIndex + 1} 截止日期`}
              onChange={event => setTaskField(stageIndex, taskIndex, 'dueDate', event.target.value)}/>
            <Select value={task.priority ?? 'medium'} disabled={!editable}
              aria-label={`阶段 ${stageIndex + 1} 任务 ${taskIndex + 1} 优先级`}
              onChange={event => setTaskField(stageIndex, taskIndex, 'priority', event.target.value)}>
              <option value="high">高优先级</option>
              <option value="medium">中优先级</option>
              <option value="low">低优先级</option>
            </Select>
            <label className="ai-plan-hours">
              <input type="number" min={0} max={1000} step={0.5} value={task.estimatedHours ?? 2}
                disabled={!editable}
                aria-label={`阶段 ${stageIndex + 1} 任务 ${taskIndex + 1} 预计耗时`}
                onChange={event => setTaskField(stageIndex, taskIndex, 'estimatedHours', event.target.value)}/>
              <span>h</span>
            </label>
          </div>
          {task.subtasks?.length ? <div className="ai-plan-task-subtasks">
            <span className="ai-plan-subtask-label"><ListTree size={12}/> 子任务</span>
            <SubtaskEditor
              nodes={task.subtasks}
              path={[]}
              label={`阶段 ${stageIndex + 1} 任务 ${taskIndex + 1}`}
              disabled={!editable}
              onChange={(path, value) => setSubtaskTitle(stageIndex, taskIndex, path, value)}
            />
          </div> : null}
        </div>)}
      </section>)}
    </div>

    <p className="ai-op-note">
      共 {summary.stages} 个阶段、{summary.tasks} 个任务、{summary.subtasks} 个子任务。候选不会自动执行；
      确认时会重新检查字段、日期、数量、数据指纹和 10 分钟有效期，通过后一次性创建新项目{checkin && '和同周期打卡'}。
    </p>

    {issue && editable && <div className="ai-list-error" role="alert"><AlertTriangle size={14}/><span>{issue}</span></div>}
    {expired && <div className="ai-list-error" role="alert"><AlertTriangle size={14}/><span>候选已过期，请重新生成。</span></div>}
    {status === 'failed' && <div className="ai-list-error" role="alert"><AlertTriangle size={14}/><span>{error || '计划创建失败'}</span></div>}
    {status === 'applied' && <div className="ai-op-result success" role="status">
      <CheckCircle2 size={15}/>
      <span>已创建新项目{cloud === 'pending' ? '，云端同步状态见顶部同步指示' : '（本地模式）'}。</span>
    </div>}
    {status === 'cancelled' && <div className="ai-op-result muted" role="status"><ShieldAlert size={15}/><span>已取消，不会写入任何数据。</span></div>}
    {status === 'applying' && <div className="ai-op-result muted" role="status"><Loader2 size={15} className="ai-spinner"/><span>正在应用并重新校验…</span></div>}

    <div className="ai-op-actions">
      {(status === 'applied' || status === 'cancelled' || expired) && <button type="button" className="secondary-btn small" onClick={onReset}>关闭候选</button>}
      {status === 'failed' && <>
        <button type="button" className="secondary-btn small" onClick={onCancel}>取消</button>
        <button type="button" className="primary-btn small" disabled={Boolean(issue)} onClick={() => onConfirm(draft, checkin)}>重试</button>
      </>}
      {status === 'preview' && !expired && <>
        <button type="button" className="secondary-btn small" onClick={onCancel}>取消</button>
        <button type="button" className="primary-btn small" disabled={Boolean(issue)} onClick={() => onConfirm(draft, checkin)}>确认创建</button>
      </>}
    </div>
  </section>
}
