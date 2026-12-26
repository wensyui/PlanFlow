import { CalendarDays, CheckCircle2, Loader2, ShieldAlert, AlertTriangle } from 'lucide-react'
import { formatHours } from '../../../lib/actualHours'
import type { ScheduleActionCandidate } from '../../../lib/ai/actions'
import type { AiActionPreviewStatus } from './aiActionPreview'

interface AiSchedulePreviewProps {
  shortfalls: string[]
  breaks?: import('../../../lib/ai/agent/preferences').DailyBreak[]
  candidate: ScheduleActionCandidate
  status: AiActionPreviewStatus
  error?: string
  cloud?: 'local' | 'pending'
  now?: string
  onConfirm: () => void
  onCancel: () => void
  onReset: () => void
}

function timeOf(value: string): string {
  return value.slice(11, 16)
}

export function AiSchedulePreview({
  shortfalls,
  breaks,
  candidate,
  status,
  error,
  cloud,
  now,
  onConfirm,
  onCancel,
  onReset,
}: AiSchedulePreviewProps) {
  const conflict = candidate.blocks.some(block => breaks?.some(b => timeOf(block.start) < b.end && timeOf(block.end) > b.start))
  const expired = status === 'preview'
    && Date.parse(now ?? new Date().toISOString()) > Date.parse(candidate.expiresAt)
  const taskCount = new Set(candidate.blocks.map(block => block.taskId)).size
  const minuteOf = (value: string) => Number(value.slice(11, 13)) * 60 + Number(value.slice(14, 16))
  const duration = (block: ScheduleActionCandidate['blocks'][number]) => (minuteOf(block.end) - minuteOf(block.start)) / 60
  const totalHours = candidate.blocks.reduce((sum, block) => sum + duration(block), 0)

  return <section className="panel ai-op-preview" data-ai-schedule-preview>
    <div className="ai-op-head">
      <div>
        <div className="eyebrow">DAILY PLAN · CANDIDATE · NOT APPLIED</div>
        <h3>{candidate.week ? '一周排程 · 保留已有安排' : candidate.append ? '追加排程（保留已有时间段）' : '智能每日计划'}</h3>
        <p className="ai-op-target">
          <CalendarDays size={14}/> {candidate.date} · 可用 {candidate.windows.map(window => `${window.start}–${window.end}`).join('、')}
        </p>
      </div>
      <span className={`ai-op-badge ${expired ? 'danger' : ''}`}>{expired ? '已过期' : '待确认'}</span>
    </div>

    <div className="ai-op-grid" role="table" aria-label="排期预览">
      <div className="ai-op-grid-head" role="row">
        <span role="columnheader">任务</span>
        <span role="columnheader">时间</span>
        <span role="columnheader">预计</span>
      </div>
      {candidate.blocks.map(block => <div className="ai-op-row" role="row" key={block.taskId + block.start}>
        <span role="cell">
          <b>{block.taskTitle}</b>
          <small className="muted-paragraph">{block.projectTitle} · {block.stageTitle}</small>
        </span>
        <span role="cell">{candidate.week && block.start.slice(5,10) + " "}{timeOf(block.start)}–{timeOf(block.end)}</span>
        <span role="cell">{formatHours(duration(block))}h</span>
      </div>)}
    </div>

    <p className="ai-op-note">
      共 {taskCount} 个任务、{candidate.blocks.length} 个时间块，预计安排 {formatHours(totalHours)}h。候选不会自动执行；
      确认时会重新检查任务状态、时间冲突、数据指纹和 10 分钟有效期。
    </p>

    {shortfalls.length > 0 && <details className="ai-op-note">
      <summary>未排入或未排满的任务（{shortfalls.length}）</summary>
      <ul>{shortfalls.map((note, index) => <li key={index}>{note}</li>)}</ul>
    </details>}
    {conflict && <div className="ai-list-error" role="alert">排期与每日固定休息冲突，请重新生成。</div>}
    {expired && <div className="ai-list-error" role="alert"><AlertTriangle size={14}/><span>候选已过期，请重新生成。</span></div>}
    {status === 'failed' && <div className="ai-list-error" role="alert"><AlertTriangle size={14}/><span>{error || '排期应用失败'}</span></div>}
    {status === 'applied' && <div className="ai-op-result success" role="status">
      <CheckCircle2 size={15}/>
      <span>已写入每日计划{cloud === 'pending' ? '，云端同步状态见顶部同步指示' : '（本地模式）'}。</span>
    </div>}
    {status === 'cancelled' && <div className="ai-op-result muted" role="status"><ShieldAlert size={15}/><span>已取消，不会写入任何数据。</span></div>}
    {status === 'applying' && <div className="ai-op-result muted" role="status"><Loader2 size={15} className="ai-spinner"/><span>正在应用并重新校验…</span></div>}

    <div className="ai-op-actions">
      {(status === 'applied' || status === 'cancelled' || expired) && <button type="button" className="secondary-btn small" onClick={onReset}>关闭候选</button>}
      {status === 'failed' && <>
        <button type="button" className="secondary-btn small" onClick={onCancel}>取消</button>
        <button type="button" className="primary-btn small" disabled={conflict} onClick={onConfirm}>重试</button>
      </>}
      {status === 'preview' && !expired && <>
        <button type="button" className="secondary-btn small" onClick={onCancel}>取消</button>
        <button type="button" className="primary-btn small" disabled={conflict} onClick={onConfirm}>确认排期</button>
      </>}
    </div>
  </section>
}
