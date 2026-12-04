import { useEffect, useMemo, useRef, useState } from 'react'
import { CalendarDays, Minus, Plus, X } from 'lucide-react'
import type { Project, Stage, Task } from '../types'
import { dateFromDayNumber, dateToDayNumber } from '../date'
import { fmt, progress, stageProgress, statusLabel } from '../lib/plan'
import { EmptyState } from './common'
import { countSubtasks } from '../lib/checklist'

interface GanttInfo {
  title: string
  start: string
  end: string
  status: string
  stage?: string
  progress: number
  task?: Task
  stageRef?: Stage
}

const ZOOM_MULTIPLIERS = [1, 1.5, 2.5, 4]
const LABEL_WIDTH = 172

export function ProjectGantt({project,today,onOpenTask}:{project:Project;today:string;onOpenTask:(stage:Stage,task:Task)=>void}) {
  const [zoom,setZoom] = useState(0)
  const [info,setInfo] = useState<GanttInfo|null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const [availableWidth,setAvailableWidth] = useState(0)
  useEffect(()=>{const node=scrollRef.current;if(!node)return;const update=()=>setAvailableWidth(node.clientWidth);update();const observer=new ResizeObserver(update);observer.observe(node);return()=>observer.disconnect()},[])
  const range = useMemo(() => {
    const days: number[] = []
    const add = (value: string) => { const day = dateToDayNumber(value); if (day !== null) days.push(day) }
    add(project.startDate); add(project.endDate); add(today)
    project.stages.forEach(stage => {
      add(stage.startDate); add(stage.endDate)
      stage.tasks.forEach(task => { add(task.startDate); add(task.dueDate) })
    })
    if (days.length === 0) return null
    const min = Math.min(...days)
    const max = Math.max(...days)
    return { min, max, total: max - min + 1 }
  }, [project, today])

  if (!range) return <section className="panel gantt-panel"><EmptyState icon={<CalendarDays/>} title="还没有时间安排" desc="给阶段或任务设置日期后，这里会显示项目时间轴。"/></section>
  const { min, max, total } = range
  const fitPx = Math.max(3, availableWidth > LABEL_WIDTH + 100 ? (availableWidth - LABEL_WIDTH) / total : 4)
  const pxPerDay = fitPx * ZOOM_MULTIPLIERS[zoom]
  const width = Math.max(total * pxPerDay, 300)
  const dayLeft = (day: number) => (day - min) * pxPerDay
  const bar = (startValue: string, endValue: string) => {
    const start = dateToDayNumber(startValue) ?? dateToDayNumber(endValue) ?? min
    const end = dateToDayNumber(endValue) ?? start
    return { left: dayLeft(start), width: Math.max(pxPerDay * 0.9, (end - start + 1) * pxPerDay) }
  }
  const spanOf = (stage: Stage) => {
    const dates: number[] = []
    const add = (value: string) => { const day = dateToDayNumber(value); if (day !== null) dates.push(day) }
    add(stage.startDate); add(stage.endDate)
    stage.tasks.forEach(task => { add(task.startDate); add(task.dueDate) })
    if (dates.length === 0) return null
    return { start: dateFromDayNumber(Math.min(...dates)), end: dateFromDayNumber(Math.max(...dates)) }
  }

  const months: { label: string; left: number; width: number }[] = []
  let cursor = min
  while (cursor <= max) {
    const date = new Date(cursor * 86400000)
    const year = date.getUTCFullYear()
    const month = date.getUTCMonth()
    const monthStart = cursor
    let monthEnd = cursor
    while (true) {
      const next = new Date(monthEnd * 86400000 + 86400000)
      if (next.getUTCFullYear() !== year || next.getUTCMonth() !== month) break
      monthEnd += 1
      if (monthEnd > max) break
    }
    months.push({ label: month === 0 ? `${year}年1月` : `${month + 1}月`, left: dayLeft(monthStart), width: (monthEnd - monthStart + 1) * pxPerDay })
    cursor = monthEnd + 1
  }
  const weeks: number[] = []
  for (let day = min; day <= max; day += 1) {
    const weekday = new Date(day * 86400000).getUTCDay()
    if (weekday === 1) weeks.push(day)
  }
  const todayDay = dateToDayNumber(today)

  return <section className="panel gantt-panel">
    <div className="panel-heading gantt-heading"><div><h3>项目时间轴</h3><p>按天精确对齐；点击任务时间条直接打开任务详情</p></div><div className="gantt-controls"><button className="icon-btn tiny" onClick={()=>setZoom(value=>Math.max(0,value-1))} disabled={zoom===0} aria-label="缩小时间轴"><Minus size={14}/></button><span>{zoom===0?'适应宽度':`${ZOOM_MULTIPLIERS[zoom]}×`} · {pxPerDay.toFixed(1)}px/天</span><button className="icon-btn tiny" onClick={()=>setZoom(value=>Math.min(ZOOM_MULTIPLIERS.length-1,value+1))} disabled={zoom===ZOOM_MULTIPLIERS.length-1} aria-label="放大时间轴"><Plus size={14}/></button></div></div>
    {info&&<div className="gantt-tooltip"><div><b>{info.title}</b><small>{info.stage ? `${info.stage} · ` : ''}{info.start||'未设置'} – {info.end||'未设置'} · {info.status} · {info.progress}%</small></div>{info.task&&info.stageRef&&<button className="secondary-btn small" onClick={()=>onOpenTask(info.stageRef!,info.task!)}>打开任务</button>}<button className="icon-btn tiny" onClick={()=>setInfo(null)} aria-label="关闭时间轴详情"><X size={14}/></button></div>}
    <div className="gantt-scroll" ref={scrollRef}>
      <div className="gantt-chart" style={{width:`${LABEL_WIDTH+width}px`}}>
        <div className="gantt-axis-row"><div className="gantt-label gantt-axis-label">阶段 / 任务</div><div className="gantt-axis" style={{width:`${width}px`}}>{months.map(month=><span className="gantt-month" key={`${month.label}-${month.left}`} style={{left:`${month.left}px`,width:`${month.width}px`}}>{month.label}</span>)}</div></div>
        <div className="gantt-rows">
          <div className="gantt-row project-row"><div className="gantt-label"><b>{project.title}</b><small>{fmt(project.startDate)} – {fmt(project.endDate)}</small></div><div className="gantt-track" style={{width:`${width}px`}}>{weeks.map(day=><span className="gantt-week-line" key={day} style={{left:`${dayLeft(day)}px`}}/>)}{todayDay!==null&&todayDay>=min&&todayDay<=max&&<span className="gantt-today-line" style={{left:`${dayLeft(todayDay)+pxPerDay/2}px`}}/>}<button className="gantt-bar project" style={{...bar(project.startDate||dateFromDayNumber(min),project.endDate||dateFromDayNumber(max)),background:project.color}} title={`${project.title} · ${fmt(project.startDate)} – ${fmt(project.endDate)} · ${progress(project)}%`} onMouseEnter={()=>setInfo({title:project.title,start:project.startDate,end:project.endDate,status:projectStatusLabel(project),progress:progress(project)})} onFocus={()=>setInfo({title:project.title,start:project.startDate,end:project.endDate,status:projectStatusLabel(project),progress:progress(project)})} onClick={()=>setInfo({title:project.title,start:project.startDate,end:project.endDate,status:projectStatusLabel(project),progress:progress(project)})}><span style={{width:`${progress(project)}%`}}/></button></div></div>
          {project.stages.map(stage=>{
            const span = spanOf(stage)
            const stageProgressValue = stageProgress(stage)
            return <div className="gantt-stage-group" key={stage.id}>
              <div className="gantt-row stage-row"><div className="gantt-label"><b>{stage.title}</b><small>{fmt(stage.startDate)} – {fmt(stage.endDate)}</small></div><div className="gantt-track" style={{width:`${width}px`}}>{weeks.map(day=><span className="gantt-week-line" key={day} style={{left:`${dayLeft(day)}px`}}/>)}{span&&<button className="gantt-bar stage" style={{...bar(span.start,span.end),borderColor:project.color}} title={`${stage.title} · ${span?.start||'未设置'} – ${span?.end||'未设置'} · ${stageProgressValue}%`} onMouseEnter={()=>setInfo({title:stage.title,start:span?.start||'',end:span?.end||'',status:'阶段',stage:undefined,progress:stageProgressValue})} onFocus={()=>setInfo({title:stage.title,start:span?.start||'',end:span?.end||'',status:'阶段',progress:stageProgressValue})} onClick={()=>setInfo({title:stage.title,start:span?.start||'',end:span?.end||'',status:'阶段',progress:stageProgressValue})}><span style={{width:`${stageProgressValue}%`,background:project.color}}/></button>}</div></div>
              {stage.tasks.map(task=><div className="gantt-row task-row" key={task.id}><div className="gantt-label"><span>{task.title}</span><small>{task.startDate||task.dueDate ? `${fmt(task.startDate||task.dueDate)} – ${fmt(task.dueDate||task.startDate)}` : '未设置日期'}</small></div><div className="gantt-track" style={{width:`${width}px`}}>{weeks.map(day=><span className="gantt-week-line" key={day} style={{left:`${dayLeft(day)}px`}}/>)}{(task.startDate||task.dueDate)&&<button className={`gantt-bar task ${task.status}`} style={bar(task.startDate||task.dueDate,task.dueDate||task.startDate)} title={`${task.title} · ${task.startDate||'未设置'} – ${task.dueDate||'未设置'} · ${statusLabel[task.status]}`} onClick={()=>onOpenTask(stage,task)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();onOpenTask(stage,task)}}} aria-label={`${task.title}，${task.startDate||'未设置'} 至 ${task.dueDate||'未设置'}，${statusLabel[task.status]}，打开任务详情`}><span style={{width:`${taskProgress(task)}%`}}/></button>}</div></div>)}
            </div>
          })}
        </div>
      </div>
    </div>
  </section>
}

function taskProgress(task: Task): number {
  if (task.status === 'done') return 100
  const counts = countSubtasks(task.subtasks)
  if (counts.total === 0) return task.status === 'doing' ? 50 : 0
  return Math.round(counts.done / counts.total * 100)
}

function projectStatusLabel(project: Project): string {
  return project.status === 'active' ? '进行中' : project.status === 'archived' ? '已归档' : project.status === 'done' ? '已完成' : project.status === 'paused' ? '已暂停' : '未开始'
}
