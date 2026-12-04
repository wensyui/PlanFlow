import { useState } from 'react'
import { CalendarDays, ChevronDown, ChevronUp, Clock, GripVertical, Pencil, Plus, Trash2 } from 'lucide-react'
import type { Project, Stage, Task } from '../types'
import { localDateTimeString } from '../date'
import { fmt, statusLabel } from '../lib/plan'
import { EmptyState, Modal } from './common'

type TaskRef = { p: Project; s: Stage; t: Task }
type DragMode = 'move' | 'resize' | 'resize-start' | 'assign'
interface DragPayload { projectId: string; stageId: string; taskId: string; mode: DragMode; start?: string; end?: string; duration?: number }
const HOUR_HEIGHT = 56

function pad(value: number) {
  return String(value).padStart(2, '0')
}

function taskInterval(task: Task): { start: number; end: number } | null {
  if (!task.plannedStart || !task.plannedEnd) return null
  const start = new Date(task.plannedStart).getTime()
  const end = new Date(task.plannedEnd).getTime()
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null
  return { start, end }
}

function dateBounds(date: string) {
  const start = new Date(`${date}T00:00:00`).getTime()
  return { start, end: start + 86400000 }
}

function conflictPairs(refs: TaskRef[]) {
  const result: string[] = []
  for (let i = 0; i < refs.length; i += 1) {
    const left = taskInterval(refs[i].t)
    if (!left) continue
    for (let j = i + 1; j < refs.length; j += 1) {
      const right = taskInterval(refs[j].t)
      if (!right) continue
      if (left.start < right.end && right.start < left.end) result.push(`${refs[i].t.title} ↔ ${refs[j].t.title}`)
    }
  }
  return result
}

function findOverlap(refs: TaskRef[], current: Task, start: string, end: string): Task | null {
  const startMs = new Date(start).getTime()
  const endMs = new Date(end).getTime()
  for (const ref of refs) {
    if (ref.t.id === current.id) continue
    const interval = taskInterval(ref.t)
    if (!interval) continue
    if (startMs < interval.end && interval.start < endMs) return ref.t
  }
  return null
}

function groupByProject(refs: TaskRef[]) {
  const groups = new Map<string, { id: string; title: string; color: string; items: TaskRef[] }>()
  for (const ref of refs) {
    const id = ref.p.id || '__none__'
    if (!groups.has(id)) groups.set(id, { id, title: ref.p.title || '未归属项目', color: ref.p.color || '#6d75df', items: [] })
    groups.get(id)!.items.push(ref)
  }
  return [...groups.values()]
}

export function SchedulePage({projects,today,date,onDateChange,onSchedule,onOpenTask}:{projects:Project[];today:string;date:string;onDateChange:(date:string)=>void;onSchedule:(ref:TaskRef,start:string,end:string)=>{ok:boolean;error?:string};onOpenTask:(ref:TaskRef)=>void}) {
  const [editRef,setEditRef] = useState<TaskRef|null>(null)
  const [warning,setWarning] = useState('')
  const [collapsedGroups,setCollapsedGroups] = useState<string[]>([])
  const [dragMode,setDragMode] = useState<DragMode|null>(null)
  const [dropPreview,setDropPreview] = useState<{ label: string; top: number } | null>(null)
  const all = projects.flatMap(p=>p.stages.flatMap(s=>s.tasks.map(t=>({p,s,t}))))
  const active = all.filter(ref=>ref.t.status!=='done')
  const bounds = dateBounds(date)
  const scheduled = active.filter(ref=>{
    const interval=taskInterval(ref.t)
    return interval && interval.start < bounds.end && interval.end > bounds.start
  })
  const unplanned = active.filter(ref=>!taskInterval(ref.t))
  const groups = groupByProject(unplanned)
  const conflicts = conflictPairs(scheduled)
  const todayNow = new Date()
  const nowMinutes = date === today ? todayNow.getHours() * 60 + todayNow.getMinutes() : null

  const timeAt = (event: React.DragEvent, hour: number) => {
    const rect = event.currentTarget.getBoundingClientRect()
    const fraction = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height))
    const minute = Math.min(45, Math.floor(fraction * 60 / 15) * 15)
    return { value: `${date}T${pad(hour)}:${pad(minute)}`, top: (hour * 60 + minute) / 60 * HOUR_HEIGHT }
  }
  const timeAtY = (event: React.DragEvent) => {
    const rect = event.currentTarget.getBoundingClientRect()
    const fraction = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height))
    const minute = Math.min(23 * 60 + 45, Math.floor(fraction * 1440 / 15) * 15)
    return { value: `${date}T${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`, top: minute / 60 * HOUR_HEIGHT }
  }
  const showPreview = (target: { value: string; top: number }) => {
    if (!dragMode) return
    const labels: Record<DragMode,string> = { move:'移动到', resize:'结束时间', 'resize-start':'开始时间', assign:'安排到' }
    setDropPreview({ label: `${labels[dragMode]} ${target.value.slice(11,16)}`, top: target.top })
  }
  const preview = (event: React.DragEvent, hour: number) => {
    event.preventDefault()
    event.stopPropagation()
    showPreview(timeAt(event, hour))
  }
  const dragEnd = () => { setDragMode(null); setDropPreview(null) }
  const handleDrop = (event: React.DragEvent, target: string) => {
    event.preventDefault()
    event.stopPropagation()
    let data: DragPayload | null = null
    try { data = JSON.parse(event.dataTransfer.getData('text/plain')) } catch { return }
    if (!data) return
    const ref = all.find(item=>item.p.id===data!.projectId && item.s.id===data!.stageId && item.t.id===data!.taskId)
    if (!ref) return
    let start = target
    let end = target
    if (data.mode === 'resize') {
      if (!data.start) { setWarning('无法调整：缺少开始时间'); return }
      start = data.start
      end = localDateTimeString(new Date(new Date(target).getTime() + 15 * 60000))
      if (end <= start) { setWarning('结束时间必须晚于开始时间'); dragEnd(); return }
    } else if (data.mode === 'resize-start') {
      if (!data.end) { setWarning('无法调整：缺少结束时间'); return }
      end = data.end
      if (start >= end) { setWarning('开始时间必须早于结束时间'); dragEnd(); return }
    } else if (data.mode === 'move' && data.start && data.end) {
      const duration = new Date(data.end).getTime() - new Date(data.start).getTime()
      end = localDateTimeString(new Date(new Date(target).getTime() + Math.max(15 * 60000, duration)))
    } else {
      const duration = Math.max(30, Math.min(120, Math.round((ref.t.estimatedHours || 1) * 60 / 15) * 15))
      end = localDateTimeString(new Date(new Date(target).getTime() + duration * 60000))
    }
    const result = onSchedule(ref, start, end)
    setWarning(result.ok ? '' : (result.error || '时间安排失败'))
    dragEnd()
  }
  const drop = (event: React.DragEvent, hour: number) => handleDrop(event, timeAt(event, hour).value)
  const dropAt = (event: React.DragEvent) => handleDrop(event, timeAtY(event).value)

  return <>
    <div className="page-heading schedule-heading"><div><div className="eyebrow">DAILY PLAN</div><h1>每日计划</h1><p>已完成任务默认隐藏；按项目分组安排，拖动任务块上下边界可分别调整开始和结束时间。</p></div><div className="schedule-date-controls"><button className="icon-btn" onClick={()=>onDateChange(localDateTimeString(new Date(new Date(`${date}T00:00:00`).getTime()-86400000)).slice(0,10))} aria-label="前一天">‹</button><input type="date" value={date} onChange={e=>onDateChange(e.target.value)} aria-label="计划日期"/><button className="icon-btn" onClick={()=>{const next=localDateTimeString(new Date(new Date(`${date}T00:00:00`).getTime()+86400000)).slice(0,10);onDateChange(next)}} aria-label="后一天">›</button><button className="secondary-btn small" onClick={()=>onDateChange(today)}>今天</button></div></div>
    {warning&&<div className="conflict-warning">{warning}</div>}
    {conflicts.length>0&&<div className="conflict-warning">检测到 {conflicts.length} 处时间冲突：{conflicts.join('；')}</div>}
    <div className="schedule-layout">
      <section className="panel schedule-panel">
        <div className="panel-heading"><div><h3>{fmt(date)} · 小时安排</h3><p>拖动任务块移动时间；拖动上/下边界分别调整开始和结束时间</p></div><span className="small-count">{scheduled.length} 项</span></div>
        <div className="schedule-grid" onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node))setDropPreview(null)}}>
          {Array.from({length:24},(_,hour)=><div className="schedule-hour" key={hour} onDragOver={e=>preview(e,hour)} onDrop={e=>drop(e,hour)}><span className="schedule-hour-label">{pad(hour)}:00</span><div className="schedule-hour-line"/></div>)}
          {dropPreview&&<div className="schedule-drop-preview" style={{top:`${dropPreview.top}px`}}>{dropPreview.label}</div>}
          <div className="schedule-blocks" onDragOver={e=>{e.preventDefault();showPreview(timeAtY(e))}} onDrop={dropAt}>
            {scheduled.map(ref=>{
              const interval=taskInterval(ref.t)!
              const start=Math.max(interval.start,bounds.start)
              const end=Math.min(interval.end,bounds.end)
              const top=(start-bounds.start)/3600000*HOUR_HEIGHT
              const height=Math.max(28,(end-start)/3600000*HOUR_HEIGHT)
              const payload = (mode: DragMode) => JSON.stringify({projectId:ref.p.id,stageId:ref.s.id,taskId:ref.t.id,mode,start:ref.t.plannedStart,end:ref.t.plannedEnd})
              return <div className={`schedule-block ${ref.t.status}`} key={ref.t.id} style={{top:`${top}px`,height:`${height}px`,borderLeftColor:ref.p.color||'#6d75df'}} draggable onDragStart={e=>{setDragMode('move');e.dataTransfer.setData('text/plain',payload('move'))}} onDragEnd={dragEnd} onClick={()=>onOpenTask(ref)} role="button" tabIndex={0} onKeyDown={e=>e.key==='Enter'&&onOpenTask(ref)}>
                <span className="schedule-resize schedule-resize-start" draggable title="拖动调整开始时间" onClick={e=>e.stopPropagation()} onDragStart={e=>{e.stopPropagation();setDragMode('resize-start');e.dataTransfer.setData('text/plain',payload('resize-start'))}} onDragEnd={dragEnd}><GripVertical size={12}/></span>
                <div className="schedule-block-main"><b>{ref.t.title}</b><small>{ref.t.plannedStart?.slice(11,16)} – {ref.t.plannedEnd?.slice(11,16)}{ref.t.plannedStart&&ref.t.plannedEnd&&ref.t.plannedStart.slice(0,10)!==ref.t.plannedEnd.slice(0,10)?' · 跨天':''} · {ref.p.title}</small></div>
                <span className={`status-pill ${ref.t.status}`}>{statusLabel[ref.t.status]}</span>
                <button type="button" className="icon-btn tiny" onClick={e=>{e.stopPropagation();setEditRef(ref)}} aria-label={`调整 ${ref.t.title} 的时间`}><Pencil size={12}/></button>
                <span className="schedule-resize" draggable title="拖动调整结束时间" onClick={e=>e.stopPropagation()} onDragStart={e=>{e.stopPropagation();setDragMode('resize');e.dataTransfer.setData('text/plain',payload('resize'))}} onDragEnd={dragEnd}><GripVertical size={12}/></span>
              </div>
            })}
            {nowMinutes!==null&&<div className="schedule-now" style={{top:`${nowMinutes/60*HOUR_HEIGHT}px`}}><span>现在</span></div>}
          </div>
        </div>
      </section>
      <section className="panel unscheduled-panel">
        <div className="panel-heading"><div><h3>按项目分组</h3><p>已完成任务不会出现在这里；拖到左侧时间轴，或点击“安排”</p></div><span className="small-count">{unplanned.length} 项</span></div>
        {unplanned.length===0?<EmptyState icon={<CalendarDays/>} title="没有待安排任务" desc="已完成任务默认隐藏；可以在任务编辑中修改计划时间。"/>:groups.map(group=><div className="schedule-group" key={group.id}><button type="button" className="schedule-group-head" aria-expanded={!collapsedGroups.includes(group.id)} onClick={()=>setCollapsedGroups(current=>current.includes(group.id)?current.filter(id=>id!==group.id):[...current,group.id])}><span className="schedule-group-dot" style={{background:group.color}}/><b>{group.title}</b><small>{group.items.length} 项</small>{collapsedGroups.includes(group.id)?<ChevronDown size={14}/>:<ChevronUp size={14}/>}</button>{!collapsedGroups.includes(group.id)&&<div className="schedule-group-body">{group.items.map(ref=><div className="unscheduled-task" key={ref.t.id} draggable onDragStart={e=>{setDragMode('assign');e.dataTransfer.setData('text/plain',JSON.stringify({projectId:ref.p.id,stageId:ref.s.id,taskId:ref.t.id,mode:'assign',duration:Math.max(30,Math.round((ref.t.estimatedHours||1)*60/15)*15)}))}} onDragEnd={dragEnd}><div><b>{ref.t.title}</b><small>{ref.s.title}</small></div><span className={`status-pill ${ref.t.status}`}>{statusLabel[ref.t.status]}</span><button type="button" className="secondary-btn small" onClick={()=>setEditRef(ref)}><Plus size={13}/> 安排</button></div>)}</div>}</div>)}
        <p className="form-hint">提示：手机端直接点击“安排”填写日期、开始时间和时长；跨天任务会显示“跨天”标记。</p>
      </section>
    </div>
    {editRef&&<ScheduleTaskModal refItem={editRef} all={all.filter(ref=>ref.t.status!=='done')} onClose={()=>setEditRef(null)} onSave={(start,end)=>{const result=onSchedule(editRef,start,end);if(!result.ok){setWarning(result.error||'安排失败');return false}setWarning('');setEditRef(null);return true}} onClear={()=>{onSchedule(editRef,'','');setEditRef(null)}}/>}
  </>
}

function ScheduleTaskModal({refItem,all,onClose,onSave,onClear}:{refItem:TaskRef;all:TaskRef[];onClose:()=>void;onSave:(start:string,end:string)=>boolean;onClear:()=>void}) {
  const initialStart = refItem.t.plannedStart || `${localDateTimeString().slice(0,10)}T09:00`
  const initialEnd = refItem.t.plannedEnd || localDateTimeString(new Date(new Date(initialStart).getTime() + 60*60000))
  const [date,setDate] = useState(initialStart.slice(0,10))
  const [time,setTime] = useState(initialStart.slice(11,16))
  const [duration,setDuration] = useState(Math.max(15,Math.round((new Date(initialEnd).getTime()-new Date(initialStart).getTime())/60000)))
  const [error,setError] = useState('')
  const [confirmClear,setConfirmClear] = useState(false)
  const start = `${date}T${time}`
  const end = localDateTimeString(new Date(new Date(start).getTime()+duration*60000))
  const conflict = findOverlap(all,refItem.t,start,end)
  return <Modal title={`安排任务：${refItem.t.title}`} onClose={onClose}><div className="form-stack">
    <p className="form-hint">{refItem.p.title} · {refItem.s.title} · 预计 {refItem.t.estimatedHours}h</p>
    {conflict&&<div className="conflict-warning">与「{conflict.title}」时间冲突；保存将被拒绝，请调整时间。</div>}
    {error&&<div className="conflict-warning">{error}</div>}
    <div className="form-two"><label>日期<input type="date" value={date} onChange={e=>setDate(e.target.value)}/></label><label>开始时间<input type="time" value={time} step="900" onChange={e=>setTime(e.target.value)}/></label></div>
    <label>持续时长（分钟）<input type="number" min="15" step="15" value={duration} onChange={e=>setDuration(Math.max(15,Number(e.target.value)||15))}/></label>
    <div className="schedule-preview"><Clock size={15}/> {start.replace('T',' ')} → {end.replace('T',' ')}</div>
    <div className="modal-actions">{refItem.t.plannedStart&&<button type="button" className={confirmClear?'danger-btn':'danger-text'} onClick={()=>{if(confirmClear)onClear();else setConfirmClear(true)}}><Trash2 size={14}/> {confirmClear?'确认清除计划':'清除计划'}</button>}<button type="button" className="secondary-btn" onClick={onClose}>取消</button><button type="button" className="primary-btn" onClick={()=>{if(conflict){setError('该时间与已有任务冲突');return}if(end<=start){setError('结束时间必须晚于开始时间');return}if(!onSave(start,end))setError('保存失败')}}>保存安排</button></div>
  </div></Modal>
}
