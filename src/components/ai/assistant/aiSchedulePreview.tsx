import type {Project} from '../../../types'
import {projectShares} from '../../../lib/ai/agent/preferences'
import {useState} from 'react'
import {offset} from '../../../lib/ai/agent/week'
import { CalendarDays, CheckCircle2, Loader2, ShieldAlert, AlertTriangle } from 'lucide-react'
import { formatHours } from '../../../lib/actualHours'
import type { ScheduleActionCandidate } from '../../../lib/ai/actions'
import type { AiActionPreviewStatus } from './aiActionPreview'

interface AiSchedulePreviewProps {
  targets?:Record<string,number>
  projects:Project[]
  readOnly?:boolean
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
  targets,projects,readOnly,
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
  const [selected,setSelected]=useState(0)
  const [all,setAll]=useState(false)
  const days=Array.from({length:candidate.week?7:1},(_,i)=>offset(candidate.date,i))
  const weekday=(date:string)=>'日一二三四五六'[new Date(date+'T00:00:00Z').getUTCDay()]
  const groups=days.map(d=>candidate.blocks.filter(b=>b.start.startsWith(d)).sort((a,b)=>a.start.localeCompare(b.start)))
  const conflict = candidate.blocks.some(block => breaks?.some(b => timeOf(block.start) < b.end && timeOf(block.end) > b.start))
  const expired = status === 'preview'
    && Date.parse(now ?? new Date().toISOString()) > Date.parse(candidate.expiresAt)
  const taskCount = new Set(candidate.blocks.map(block => block.taskId)).size
  const minuteOf = (value: string) => Number(value.slice(11, 13)) * 60 + Number(value.slice(14, 16))
  const duration = (block: ScheduleActionCandidate['blocks'][number]) => (minuteOf(block.end) - minuteOf(block.start)) / 60
  const late = new Map<string,string>()
  for (const block of groups.flat()) {
    if (block.deadline && block.start.slice(0,10)>block.deadline) {
      late.set(block.taskId, block.taskTitle+' · '+block.projectTitle+'，最早期限 '+block.deadline+'，安排至 '+block.end.slice(0,10))
    }
  }
  const allocation=new Map<string,{title:string;hours:number;color:string}>()
  for(const block of candidate.blocks){
    const entry=allocation.get(block.projectId)??{title:block.projectTitle,hours:0,color:block.projectColor||'var(--accent)'}
    entry.hours+=duration(block)
    allocation.set(block.projectId,entry)
  }
  const totalHours = candidate.blocks.reduce((sum, block) => sum + duration(block), 0)

  const ids=Object.keys(targets??{}).filter(id=>targets![id]>0)
  const actual:Record<string,number>={}
  for(const block of candidate.blocks){
    if(!ids.includes(block.projectId)||block.taskId.startsWith('@habit:')) continue
    const project=projects.find(p=>p.id===block.projectId)
    if(project?.stages.some(s=>s.tasks.some(t=>t.id===block.taskId&&t.checkinId))) continue
    actual[block.projectId]=(actual[block.projectId]||0)+duration(block)
  }
  const percentages=projectShares(ids,actual)
  return <section className="panel ai-op-preview" data-ai-schedule-preview data-week={candidate.week||undefined}>
    <div className="ai-op-head">
      <div>

        <h3>{candidate.week ? '一周排程 · 保留已有安排' : candidate.append ? '追加排程（保留已有时间段）' : '智能每日计划'}</h3>
        <p className="ai-op-target">
          <CalendarDays size={14}/> {candidate.date}{candidate.week?' 至 '+days[6].slice(5):''} · 可用 {candidate.windows.map(window => `${window.start}–${window.end}`).join('、')}
        </p>
      </div>
      <span className={`ai-op-badge ${expired ? 'danger' : ''}`}>{readOnly?'本地预览':expired?'已过期':status==='applied'?'已排期':status==='cancelled'?'已取消':'待确认'}</span>
    </div>

    <div className="agenda">
      <strong>{candidate.week&&<span className="week-desktop">{allocation.size} 个项目 · </span>}{taskCount} 项任务 · 预计 {formatHours(totalHours)} 小时</strong>
      {candidate.week&&<div className="week-allocation">
        <div className="week-stack" aria-hidden="true">{Array.from(allocation,([id,p])=><i key={id} style={{backgroundColor:p.color,flex:p.hours}}/>)}</div>
        <div className="week-legend">{Array.from(allocation,([id,p])=><div key={id}>
          <i style={{backgroundColor:p.color}}/><span title={p.title}>{p.title}</span><b>{formatHours(p.hours)}h</b>
          <span className="week-desktop">{Math.round(p.hours/totalHours*100)}%</span>
        </div>)}</div>
      </div>}
      {candidate.week&&ids.length>0&&<details className="ai-op-note">
        <summary>目标与实际占比 · 不含打卡</summary>
        {ids.map(id=><div key={id}>{projects.find(p=>p.id===id)?.title??'项目'} · 目标 {targets![id]}% · 实际 {percentages[id]}%</div>)}
        {ids.some(id=>percentages[id]!==targets![id])&&<small>可用时段、任务顺序、每日上限和剩余工时会影响实际占比。具体限制见排程说明。</small>}
      </details>}
      {candidate.week&&<div className="agenda-days">{days.map((date,i)=><button type="button" key={date} aria-pressed={!all&&selected===i}
        aria-label={date+' 周'+weekday(date)} onClick={()=>{setSelected(i);setAll(false)}}>
        <small>{weekday(date)}</small><b>{date.slice(-2)}</b><small>{formatHours(groups[i].reduce((n,b)=>n+duration(b),0))}h</small></button>)}</div>}
      {days.map((d,i)=>(all||i===selected)&&<section key={d}>
        <header><strong>{d.slice(5)}　周{weekday(d)}</strong><span>{groups[i].length} 个时段</span></header>
        {!groups[i].length&&<p>当天没有新增安排</p>}
        {groups[i].map(b=><div key={b.taskId+b.start} className={candidate.week?"agenda-slot":"agenda-slot single-day"}>
          <time>{candidate.week?<>{timeOf(b.start)}<small>{timeOf(b.end)}</small></>:timeOf(b.start)+'–'+timeOf(b.end)}</time>
          <div><strong>{b.taskTitle}</strong><small title={b.projectTitle+' · '+b.stageTitle}>{b.projectTitle}{candidate.week&&b.stageTitle&&<span className="week-desktop"> · {b.stageTitle}</span>}</small></div>
          <span>{formatHours(duration(b))}h</span>
        </div>)}
      </section>)}
      {candidate.week&&<button type="button" className="text-btn" onClick={()=>setAll(!all)}>{all?'只看选中日期':'查看全部七天'}</button>}
      {candidate.blocks.some(b=>b.taskId.startsWith('@habit:'))&&<p>未关联任务的打卡将创建关联的收集箱任务。</p>}
    </div>
    {!readOnly&&status==='preview'&&<p className="ai-op-note">确认后写入，预览 10 分钟内有效。</p>}

    {late.size > 0 && <details className="ai-op-note">
      <summary>{late.size} 项任务晚于任务、阶段或项目期限</summary>
      <ul>{Array.from(late,([id,note])=><li key={id}>{note}</li>)}</ul>
    </details>}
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

    {!readOnly&&<div className="ai-op-actions">
      {(status === 'applied' || status === 'cancelled' || expired) && <button type="button" className="secondary-btn small" onClick={onReset}>关闭候选</button>}
      {status === 'failed' && <>
        <button type="button" className="secondary-btn small" onClick={onCancel}>取消</button>
        <button type="button" className="primary-btn small" disabled={conflict} onClick={onConfirm}>重试</button>
      </>}
      {status === 'preview' && !expired && <>
        <button type="button" className="secondary-btn small" onClick={onCancel}>取消</button>
        <button type="button" className="primary-btn small" disabled={conflict} onClick={onConfirm}>确认排期</button>
      </>}
    </div>}
  </section>
}
