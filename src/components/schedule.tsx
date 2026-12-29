import { CheckinButton } from './checkinButton'
import { PhonePlanDate, usePlanPinch } from './phonePlan'
import { FlexBudget, useFlexBudget } from './flexBudget'
import { TaskToggle } from './taskToggle'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { CalendarDays, ChevronDown, ChevronRight, ChevronUp, Clock, LockKeyhole, GripVertical, MoreHorizontal, Pencil, Plus, Trash2 } from 'lucide-react'
import type { CheckinRecord, CheckinTask, PlannedSlot, Project, Stage, Task } from '../types'
import { dateFromDayNumber, dateToDayNumber, localDateTimeString } from '../date'
import { samePlannedSlot, statusLabel, taskSlots } from '../lib/plan'
import { isCheckinActive } from '../lib/checkin'
import { formatHours } from '../lib/actualHours'
import { ConfirmDialog, Modal } from './common'
import { isMobileUi } from '../lib/mobileUi'
import { useMobileBackLayer } from '../lib/mobileBackGuard'

const scales = [{label:'紧凑',height:64},{label:'标准',height:112},{label:'宽松',height:160}]
const phoneScaleKey='planflow-phone-hour-height'
function readPhoneScale(){
  try{
    const stored=Number(localStorage.getItem(phoneScaleKey))
    if(stored>=64&&stored<=200)return stored
    const old=localStorage.getItem('planflow-schedule-zoom-phone')
    return old==='0'?64:old==='2'?160:112
  }catch{return 112}
}
function readZoom(){
  try {
    const value=localStorage.getItem('planflow-schedule-zoom-desktop')
    return value==='0'||value==='2'?Number(value):1
  } catch {return 1}
}

type TaskRef = { p: Project; s: Stage; t: Task }
type EditTarget = { ref: TaskRef; slot?: PlannedSlot; baseSlot?: PlannedSlot }
type DragMode = 'move' | 'resize' | 'resize-start' | 'assign'
type PointerMode = 'assign' | 'move' | 'resize-start' | 'resize-end'
interface DragPayload { projectId: string; stageId: string; taskId: string; mode: DragMode; start?: string; end?: string }
interface PointerDrag {
  ref: TaskRef
  mode: PointerMode
  slot?: PlannedSlot
  startX: number
  startY: number
  pointerId: number
  active: boolean
  timer: number
}
interface DragPreview { minutes: number; top: number; label: string; inside: boolean }
interface DragGhost { taskId: string; title: string; x: number; y: number }

function pad(value: number) {
  return String(value).padStart(2, '0')
}

function taskIntervals(task: Task): { start: number; end: number; slot: { start: string; end: string } }[] {
  return taskSlots(task).flatMap(slot => {
    const start = new Date(slot.start).getTime()
    const end = new Date(slot.end).getTime()
    return Number.isFinite(start) && Number.isFinite(end) && end > start ? [{ start, end, slot }] : []
  })
}

function dateBounds(date: string) {
  const start = new Date(`${date}T00:00:00`).getTime()
  return { start, end: start + 86400000 }
}

function conflictPairs(entries: { ref: TaskRef; start: number; end: number }[]) {
  const result: string[] = []
  for (let i = 0; i < entries.length; i += 1) {
    const left = entries[i]
    for (let j = i + 1; j < entries.length; j += 1) {
      const right = entries[j]
      if (left.start < right.end && right.start < left.end) result.push(`${left.ref.t.title} ↔ ${right.ref.t.title}`)
    }
  }
  return result
}

function findOverlap(refs: TaskRef[], current: Task, start: string, end: string, ignoreSlot?: PlannedSlot): Task | null {
  const startMs = new Date(start).getTime()
  const endMs = new Date(end).getTime()
  for (const ref of refs) {
    for (const interval of taskIntervals(ref.t)) {
      if (ref.t.id === current.id && ignoreSlot && samePlannedSlot(interval.slot, ignoreSlot)) continue
      if (startMs < interval.end && interval.start < endMs) return ref.t
    }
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

function slotDuration(start: number, end: number) {
  return `（${Math.round((end-start)/60000)}分钟）`
}

function resizeSlot(slot: PlannedSlot, fromStart: boolean, target: string) {
  const start = new Date(slot.start).getTime()
  const end = new Date(slot.end).getTime()
  const time = new Date(target).getTime()
  return fromStart ? {start:Math.min(time,end-15*60000),end} : {start,end:Math.max(time,start+15*60000)}
}

function estimateMinutes(task: Task): number {
  const hours = Number.isFinite(task.estimatedHours) && task.estimatedHours > 0 ? task.estimatedHours : 1
  return Math.max(15, Math.min(240, Math.round(hours * 60 / 15) * 15))
}

const boardWidthKey = 'planflow-schedule-board-width'
function readBoardWidth() {
  try {
    const width = Number(localStorage.getItem(boardWidthKey))
    if (Number.isInteger(width) && width >= 240 && width <= 520) return width
  } catch { /* Storage may be disabled. */ }
  return 310
}

export function SchedulePage({undo,projects,today,date,onDateChange,onSchedule,onOpenTask,checkinTasks,checkinRecords,onCheckIn}:{undo?:()=>void;projects:Project[];today:string;date:string;onDateChange:(date:string)=>void;onSchedule:(ref:TaskRef,start:string,end:string,slot?:PlannedSlot,locked?:boolean)=>{ok:boolean;error?:string};onOpenTask:(ref:TaskRef)=>void;checkinTasks:CheckinTask[];checkinRecords:CheckinRecord[];onCheckIn:(task:CheckinTask)=>void}) {
  const [mobile,setMobile]=useState(isMobileUi)
  const [more,setMore]=useState(false)
  const budget=useFlexBudget(projects,date)
  const [zoom,setZoom]=useState(readZoom)
  const [agenda,setAgenda]=useState(false)
  const [phoneHeight,setPhoneHeight]=useState(readPhoneScale)
  const pinchTop=useRef<number|null>(null)
  const hourHeight=mobile?phoneHeight:scales[zoom].height
  useEffect(()=>{
    if(!mobile)return
    const timer=window.setTimeout(()=>{try{localStorage.setItem(phoneScaleKey,String(phoneHeight))}catch{/* session only */}},100)
    return ()=>window.clearTimeout(timer)
  },[mobile,phoneHeight])
  const oldHeight=useRef(hourHeight)
  useLayoutEffect(()=>{
    const grid=gridRef.current
    if(grid&&mobile&&pinchTop.current!==null) grid.scrollTop=pinchTop.current
    else if(grid&&oldHeight.current!==hourHeight) grid.scrollTop=grid.scrollTop/oldHeight.current*hourHeight
    pinchTop.current=null
    oldHeight.current=hourHeight
  },[mobile,hourHeight])
  useEffect(()=>{
    const media=window.matchMedia('(max-width: 767px)')
    const sync=()=>{setMobile(isMobileUi());setMore(false);cleanupPointerDrag()}
    media.addEventListener('change',sync)
    return ()=>media.removeEventListener('change',sync)
  },[])
  function changeZoom(next:number){
    setZoom(next)
    try{localStorage.setItem('planflow-schedule-zoom-desktop',String(next))}catch{/* this session only */}
  }
  const [editRef,setEditRef] = useState<EditTarget|null>(null)
  const [warning,setWarning] = useState('')
  const [collapsedGroups,setCollapsedGroups] = useState<string[]>([])
  const [repeatOpen,setRepeatOpen] = useState(true)
  const [boardWidth,setBoardWidth] = useState(readBoardWidth)
  const [phoneCollapsed,setPhoneCollapsed]=useState(true)
  const [desktopCollapsed,setDesktopCollapsed]=useState(false)
  const boardCollapsed=mobile?phoneCollapsed:desktopCollapsed
  const setBoardCollapsed=mobile?setPhoneCollapsed:setDesktopCollapsed
  const [boardResizing,setBoardResizing] = useState(false)
  const [dragMode,setDragMode] = useState<DragMode|null>(null)
  const [dropPreview,setDropPreview] = useState<{ label: string; top: number; value:string } | null>(null)
  const [menuTaskId,setMenuTaskId] = useState<string|null>(null)
  useMobileBackLayer(menuTaskId !== null, () => setMenuTaskId(null))
  const [dragGhost,setDragGhost] = useState<DragGhost|null>(null)
  const [pressingTaskId,setPressingTaskId] = useState<string|null>(null)
  const [pointerPreview,setPointerPreview] = useState<DragPreview|null>(null)
  const [panelHeight,setPanelHeight] = useState<number|null>(null)
  const gridRef = useRef<HTMLDivElement|null>(null)
  const boardRef = useRef<HTMLElement|null>(null)
  const layoutRef = useRef<HTMLDivElement|null>(null)
  const dragRef = useRef<PointerDrag|null>(null)
  const previewRef = useRef<DragPreview|null>(null)
  const handlersRef = useRef<{ move:(event:PointerEvent)=>void; up:(event:PointerEvent)=>void; cancel:(event:PointerEvent)=>void; scroll:()=>void; key:(event:KeyboardEvent)=>void; touch:(event:TouchEvent)=>void }|null>(null)
  const lastDropAtRef = useRef(0)
  usePlanPinch(gridRef,mobile,()=>{
    cleanupPointerDrag()
    lastDropAtRef.current=Date.now()
  },(height,top)=>{
    if(height===phoneHeight&&gridRef.current){
      gridRef.current.scrollTop=top
      return
    }
    pinchTop.current=top
    setPhoneHeight(height)
  })
  const dragInfoRef = useRef<{ ref: TaskRef; mode: DragMode; slot?: PlannedSlot } | null>(null)
  const dragDroppedRef = useRef(false)
  const dragOutsideRef = useRef(false)
  const dragCanceledRef = useRef(false)

  const all = projects.flatMap(p=>p.stages.flatMap(s=>s.tasks.map(t=>({p,s,t}))))
  const active = all.filter(ref=>ref.t.status!=='done')
  const bounds = dateBounds(date)
  const scheduledEntries = all.flatMap(ref => taskIntervals(ref.t)
    .filter(interval => interval.start < bounds.end && interval.end > bounds.start)
    .map(interval => ({ ref, start: interval.start, end: interval.end, slot: interval.slot })))
  const unplanned = active.filter(ref=>taskIntervals(ref.t).length === 0)
  const scheduledTasks = active.filter(ref=>taskIntervals(ref.t).length > 0)
  const groups = groupByProject(unplanned)
  const conflicts = conflictPairs(scheduledEntries)
  const todayNow = new Date()
  const nowMinutes = date === today ? todayNow.getHours() * 60 + todayNow.getMinutes() : null
  function checkinControl(task: Task) {
    if (!task.checkinId) return null
    const checkin = checkinTasks.find(item => item.id === task.checkinId)
    if (!checkin) return <span className="schedule-checkin-missing">关联打卡已删除</span>
    const active = isCheckinActive(checkin, today)
    const count = checkinRecords.filter(record => record.taskId === checkin.id && record.date === today).length
    return <CheckinButton task={checkin} count={count} active={active} onRecord={onCheckIn} className="schedule-checkin-btn"/>
  }
  const dateSummary = new Date(`${date}T00:00:00`).toLocaleDateString('zh-CN',{month:'numeric',day:'numeric',weekday:'short'})
  const offset = dateToDayNumber(date)! - dateToDayNumber(today)!
  const relativeDate = ['（昨天）','（今天）','（明天）'][offset+1] ?? ''
  function changeDate(next: string) {
    if(next) onDateChange(next)
  }
  function shiftDate(days: number) {
    const next = dateFromDayNumber(dateToDayNumber(date)! + days)
    changeDate(next)
  }
  function startBoardResize(event: React.PointerEvent) {
    if (event.button !== 0) return
    event.preventDefault()
    const startX = event.clientX
    const startWidth = boardRef.current?.getBoundingClientRect().width ?? boardWidth
    let width = boardWidth
    setBoardResizing(true)
    const move = (moveEvent: PointerEvent) => {
      const next = Math.round(startWidth - (moveEvent.clientX - startX))
      width = Math.max(240, Math.min(520, next))
      setBoardWidth(width)
    }
    const stop = () => {
      setBoardResizing(false)
      try { localStorage.setItem(boardWidthKey, String(width)) } catch { /* Keep the in-memory width. */ }
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stop)
      window.removeEventListener('pointercancel', stop)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop)
    window.addEventListener('pointercancel', stop)
  }

  useEffect(() => {
    const grid = gridRef.current
    if (!grid) return
    const firstHour = scheduledEntries.length
      ? Math.max(0, Math.min(...scheduledEntries.map(entry => new Date(Math.max(entry.start,bounds.start)).getHours())) - 1)
      : 7
    grid.scrollTop = Math.max(0, firstHour * hourHeight)
  }, [date])

  function atMinute(minute: number) {
    return minute === 1440 ? dateFromDayNumber(dateToDayNumber(date)!+1)+'T00:00' : `${date}T${pad(Math.floor(minute/60))}:${pad(minute%60)}`
  }
  function timeAt(event: React.DragEvent, hour?: number) {
    const rect = event.currentTarget.getBoundingClientRect()
    const fraction = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height))
    const raw = hour === undefined ? fraction*1440 : (hour+fraction)*60
    const mode = dragInfoRef.current?.mode
    const minute = mode==='resize' || mode==='resize-start'
      ? Math.min(mode==='resize'?1440:1425,Math.round(raw/15)*15)
      : Math.min(1425,Math.floor(raw/15)*15)
    return { value: atMinute(minute), top: minute/60*hourHeight }
  }
  function showPreview(target: { value: string; top: number }) {
    if (!dragMode) return
    const labels: Record<DragMode,string> = { move:'移动到', resize:'结束时间', 'resize-start':'开始时间', assign:'安排到' }
    setDropPreview({ value:target.value, label: `${labels[dragMode]} ${target.value.slice(11,16)}`, top: target.top })
  }
  function dragPreview(event: React.DragEvent, hour: number) {
    event.preventDefault()
    event.stopPropagation()
    showPreview(timeAt(event, hour))
  }
  function dragEnd() {
    const info = dragInfoRef.current
    const dropped = dragDroppedRef.current
    const outside = dragOutsideRef.current
    const canceled = dragCanceledRef.current
    dragInfoRef.current = null
    dragDroppedRef.current = false
    dragOutsideRef.current = false
    dragCanceledRef.current = false
    setDragMode(null)
    setDropPreview(null)
    if (info && !dropped && !canceled && outside && info.mode === 'move' && info.slot) {
      cancelScheduledTask(info.ref, info.slot)
    }
  }

  function cancelScheduledTask(ref: TaskRef, slot?: PlannedSlot) {
    const result = onSchedule(ref, '', '', slot)
    setWarning(result.ok ? '' : (result.error || '取消安排失败'))
    return result.ok
  }

  useEffect(() => {
    const onDragOver = (event: DragEvent) => {
      if (!dragInfoRef.current) return
      const grid = gridRef.current
      if (!grid) { dragOutsideRef.current = false; return }
      const rect = grid.getBoundingClientRect()
      dragOutsideRef.current = !(event.clientX >= rect.left - 16 && event.clientX <= rect.right + 16
        && event.clientY >= rect.top - 16 && event.clientY <= rect.bottom + 16)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && dragInfoRef.current) dragCanceledRef.current = true
    }
    window.addEventListener('dragover', onDragOver)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('dragover', onDragOver)
      window.removeEventListener('keydown', onKey)
    }
  }, [])
  function handleDrop(event: React.DragEvent, target: string) {
    event.preventDefault()
    event.stopPropagation()
    dragDroppedRef.current = true
    let data: DragPayload | null = null
    try { data = JSON.parse(event.dataTransfer.getData('text/plain')) } catch { return }
    if (!data) return
    const ref = all.find(item=>item.p.id===data!.projectId && item.s.id===data!.stageId && item.t.id===data!.taskId)
    if (!ref) return
    let start = target
    let end = target
    if (data.mode === 'resize' || data.mode === 'resize-start') {
      if (!data.start || !data.end) { setWarning('无法调整：缺少时间段'); return }
      const range = resizeSlot({start:data.start,end:data.end},data.mode==='resize-start',target)
      start = localDateTimeString(new Date(range.start))
      end = localDateTimeString(new Date(range.end))
    } else if (data.mode === 'move' && data.start && data.end) {
      const duration = new Date(data.end).getTime() - new Date(data.start).getTime()
      end = localDateTimeString(new Date(new Date(target).getTime() + Math.max(15 * 60000, duration)))
    } else {
      const duration = estimateMinutes(ref.t)
      end = localDateTimeString(new Date(new Date(target).getTime() + duration * 60000))
    }
    const result = onSchedule(ref, start, end, data.start && data.end ? { start: data.start, end: data.end } : undefined)
    setWarning(result.ok ? '' : (result.error || '时间安排失败'))
    dragEnd()
  }

  function computePreview(clientX: number, clientY: number): DragPreview | null {
    const grid = gridRef.current
    if (!grid) return null
    const rect = grid.getBoundingClientRect()
    const contentHeight = hourHeight * 24
    const inside = clientX >= rect.left - 16 && clientX <= rect.right + 16 && clientY >= rect.top && clientY <= rect.bottom
    const y = clientY - rect.top + grid.scrollTop
    const fraction = Math.max(0, Math.min(1, y / contentHeight))
    const minutes = Math.min(dragRef.current?.mode==='resize-end'?1440:1425, Math.max(0, Math.round(fraction * 1440 / 15) * 15))
    return {
      minutes,
      top: (minutes / 1440) * contentHeight,
      label: `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`,
      inside,
    }
  }

  function cleanupPointerDrag() {
    const handlers = handlersRef.current
    if (handlers) {
      window.removeEventListener('pointermove', handlers.move)
      window.removeEventListener('pointerup', handlers.up)
      window.removeEventListener('pointercancel', handlers.cancel)
      window.removeEventListener('scroll', handlers.scroll, true)
      window.removeEventListener('keydown', handlers.key)
      window.removeEventListener('touchmove', handlers.touch)
    }
    const drag = dragRef.current
    if (drag?.timer) window.clearTimeout(drag.timer)
    handlersRef.current = null
    dragRef.current = null
    previewRef.current = null
    setDragGhost(null)
    setPointerPreview(null)
    setPressingTaskId(null)
    document.body.classList.remove('schedule-pointer-dragging')
  }

  function startPointerDrag(event: React.PointerEvent, ref: TaskRef, mode: PointerMode, fromEdge = false, slot?: PlannedSlot) {
    if (event.pointerType === 'mouse' || (mobile && !event.isPrimary)) return
    const target = event.target as HTMLElement
    const blocked = mode === 'resize-start' || mode === 'resize-end'
      ? 'button, a, input, select, .menu-wrap, .mini-menu'
      : 'button:not(.schedule-block-add), a, input, select, .menu-wrap, .schedule-resize, .mini-menu'
    if (!fromEdge && target.closest(blocked)) return
    if (dragRef.current) cleanupPointerDrag()
    const preventScroll = (touchEvent: TouchEvent) => {
      if (dragRef.current?.active) touchEvent.preventDefault()
    }
    const activate = () => {
      const current = dragRef.current
      if (!current || current !== drag || current.active) return
      current.active = true
      setPressingTaskId(null)
      document.body.classList.add('schedule-pointer-dragging')
      window.addEventListener('touchmove', preventScroll, { passive: false })
      const preview = computePreview(current.startX, current.startY)
      previewRef.current = preview
      setPointerPreview(preview?.inside ? preview : null)
      setDragGhost({ taskId: current.ref.t.id, title: current.ref.t.title, x: current.startX, y: current.startY })
      if (navigator.vibrate) navigator.vibrate(8)
    }
    const drag: PointerDrag = {
      ref, mode, slot,
      startX: event.clientX, startY: event.clientY,
      pointerId: event.pointerId, active: false,
      timer: window.setTimeout(activate, 280),
    }
    dragRef.current = drag
    setPressingTaskId(ref.t.id)

    const move = (moveEvent: PointerEvent) => {
      const current = dragRef.current
      if (!current || moveEvent.pointerId !== current.pointerId) return
      const dx = moveEvent.clientX - current.startX
      const dy = moveEvent.clientY - current.startY
      if (!current.active) {
        if (Math.abs(dx) > 8 || Math.abs(dy) > 8) {
          window.clearTimeout(current.timer)
          current.timer = 0
          cleanupPointerDrag()
        }
        return
      }
      moveEvent.preventDefault()
      const preview = computePreview(moveEvent.clientX, moveEvent.clientY)
      previewRef.current = preview
      setPointerPreview(preview)
      let ghostTitle = current.ref.t.title
      if (preview && (current.mode === 'resize-start' || current.mode === 'resize-end') && current.slot) {
        const {start,end} = resizeSlot(current.slot,current.mode==='resize-start',atMinute(preview.minutes))
        const format = (ms: number) => { const value = new Date(ms); return `${pad(value.getHours())}:${pad(value.getMinutes())}` }
        ghostTitle = `${current.mode === 'resize-start' ? '开始' : '结束'} ${format(current.mode === 'resize-start' ? start : end)} · ${format(start)}–${format(end)}${slotDuration(start,end)}`
      }
      setDragGhost({ taskId: current.ref.t.id, title: ghostTitle, x: moveEvent.clientX, y: moveEvent.clientY })
    }

    const up = (upEvent: PointerEvent) => {
      const current = dragRef.current
      if (!current || upEvent.pointerId !== current.pointerId) return
      const wasActive = current.active
      const preview = wasActive ? computePreview(upEvent.clientX, upEvent.clientY) : null
      if (wasActive && preview?.inside) {
        if ((current.mode === 'resize-start' || current.mode === 'resize-end') && current.slot) {
          const {start,end} = resizeSlot(current.slot,current.mode==='resize-start',atMinute(preview.minutes))
          if (start >= end) {
            setWarning('开始时间必须早于结束时间')
          } else {
            const result = onSchedule(current.ref, localDateTimeString(new Date(start)), localDateTimeString(new Date(end)), current.slot)
            setWarning(result.ok ? '' : (result.error || '时间安排失败'))
          }
        } else {
          const duration = current.mode === 'move' && current.slot
            ? Math.max(15, Math.round((new Date(current.slot.end).getTime() - new Date(current.slot.start).getTime()) / 60000))
            : estimateMinutes(current.ref.t)
          const start = `${date}T${pad(Math.floor(preview.minutes / 60))}:${pad(preview.minutes % 60)}`
          const end = localDateTimeString(new Date(new Date(start).getTime() + duration * 60000))
          const result = onSchedule(current.ref, start, end, current.slot)
          setWarning(result.ok ? '' : (result.error || '时间安排失败'))
        }
      }
      if (wasActive && preview && !preview.inside) {
        if (current.mode === 'move' && current.slot) {
          cancelScheduledTask(current.ref, current.slot)
        } else {
          setWarning('已拖出时间轴，本次调整未保存')
        }
      } else if (wasActive && !preview) {
        setWarning('已拖出时间轴，本次调整未保存')
      }
      if (wasActive) lastDropAtRef.current = Date.now()
      cleanupPointerDrag()
    }

    const cancel = (cancelEvent: PointerEvent) => {
      if (cancelEvent.pointerId !== drag.pointerId) return
      if (dragRef.current?.active) setWarning('已取消本次调整')
      lastDropAtRef.current = Date.now()
      cleanupPointerDrag()
    }
    const scroll = () => {
      if (dragRef.current?.active) setWarning('已取消本次调整')
      cleanupPointerDrag()
    }
    const key = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key === 'Escape') {
        if (dragRef.current?.active) setWarning('已取消本次调整')
        lastDropAtRef.current = Date.now()
        cleanupPointerDrag()
      }
    }

    handlersRef.current = { move, up, cancel, scroll, key, touch: preventScroll }
    window.addEventListener('pointermove', move, { passive: false })
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('scroll', scroll, true)
    window.addEventListener('keydown', key)
  }

  useEffect(() => cleanupPointerDrag, [])
  useEffect(() => {
    if (!menuTaskId) return
    const close = (event: PointerEvent) => {
      const target = event.target as HTMLElement
      if (!target.closest('.schedule-task-menu') && !target.closest('.schedule-task-menu-btn')) setMenuTaskId(null)
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [menuTaskId])

  useEffect(() => {
    const measure = () => {
      const layout = layoutRef.current
      if (!layout) return
      const rect = layout.getBoundingClientRect()
      const topDocument = rect.top + window.scrollY
      const style = getComputedStyle(layout)
      const chrome = ['paddingTop', 'paddingBottom', 'borderTopWidth', 'borderBottomWidth']
        .reduce((sum, key) => sum + (Number.parseFloat(style[key as 'paddingTop']) || 0), 0)
      const nav = document.querySelector<HTMLElement>('.mobile-bottom-nav')?.getBoundingClientRect().height ?? 0
      const probe = document.createElement('div')
      probe.style.cssText = 'position:fixed;left:0;bottom:0;width:0;height:env(safe-area-inset-bottom,0px);visibility:hidden;pointer-events:none'
      document.body.appendChild(probe)
      const safeBottom = probe.getBoundingClientRect().height
      probe.remove()
      const available = window.innerHeight - topDocument - Math.max(nav, 0) - 24 - safeBottom - chrome
      const next = Math.max(240, Math.round(available))
      setPanelHeight(current => current === next ? current : next)
    }
    const frame = window.requestAnimationFrame(measure)
    window.addEventListener('resize', measure)
    return () => {
      window.cancelAnimationFrame(frame)
      window.removeEventListener('resize', measure)
    }
  }, [mobile, boardCollapsed, date, unplanned.length, collapsedGroups.join(','), menuTaskId, warning, conflicts.length])

  function openTask(ref: TaskRef) {
    if (Date.now() - lastDropAtRef.current < 250) return
    setMenuTaskId(null)
    onOpenTask(ref)
  }

  function openBoardTask(ref: TaskRef) {
    if (Date.now() - lastDropAtRef.current < 250) return
    if (isMobileUi()) {
      setMenuTaskId(null)
      setEditRef({ ref })
      return
    }
    openTask(ref)
  }

  return <>
    {mobile?<PhonePlanDate date={date} summary={dateSummary+relativeDate} low={budget.total>0&&budget.free<budget.target}
      shift={shiftDate} change={changeDate} options={()=>setMore(true)}/>:<>
    <div className="page-heading schedule-heading"><div><div className="eyebrow">DAILY PLAN</div><h1>每日计划</h1><p>左侧时间轴，右侧按项目分组的待安排任务。</p></div></div>
    <div className="schedule-tools">
      <div className="schedule-date-controls"><button className="icon-btn" onClick={()=>shiftDate(-1)} aria-label="前一天">‹</button><div className="schedule-date-current"><span className="schedule-date-summary"><CalendarDays size={13}/>{dateSummary}</span><input className="schedule-date-input" type="date" value={date} onChange={e=>changeDate(e.target.value)} aria-label="计划日期"/></div><button className="icon-btn" onClick={()=>shiftDate(1)} aria-label="后一天">›</button><button className="secondary-btn small schedule-today-btn" onClick={()=>changeDate(today)}>今天</button></div>
      <FlexBudget budget={budget} undo={undo}/>
      <div className="schedule-scale" role="group" aria-label="时间轴缩放">
        <button type="button" aria-label="缩小时间轴" disabled={zoom===0} onClick={()=>changeZoom(zoom-1)}>−</button>
        <span aria-live="polite">{scales[zoom].label}</span>
        <button type="button" aria-label="放大时间轴" disabled={zoom===2} onClick={()=>changeZoom(zoom+1)}>＋</button>
      </div>
      <button className="secondary-btn small" onClick={()=>setAgenda(true)}>时段清单<span> · {scheduledEntries.length}</span></button>
    </div>
    </>}
    {mobile&&more&&<Modal title={dateSummary+" · 每日计划"} onClose={()=>setMore(false)}>
      <div className="phone-plan-options">
        <button type="button" className="secondary-btn" onClick={()=>{setMore(false);setAgenda(true)}}>时段清单 · {scheduledEntries.length}</button>
        <FlexBudget budget={budget} undo={undo?()=>{setMore(false);undo()}:undefined}/>
        <span>时间轴缩放 · 每小时 {phoneHeight}px</span>
        <div role="group" aria-label="时间轴缩放">{scales.map(scale=><button key={scale.label} type="button" className={phoneHeight===scale.height?'primary-btn':'secondary-btn'} aria-pressed={phoneHeight===scale.height} onClick={()=>setPhoneHeight(scale.height)}>{scale.label}</button>)}</div>
        <button className="secondary-btn" onClick={()=>setMore(false)}>关闭面板</button>
      </div>
    </Modal>}
    {agenda&&<Modal title="已安排时段" onClose={()=>setAgenda(false)}>
      {!scheduledEntries.length&&<p className="form-hint">当天还没有安排</p>}
      {[...scheduledEntries].sort((a,b)=>a.start-b.start).map(({ref,slot})=><div className="task-line schedule-agenda-row" key={ref.t.id+slot.start}>
        <TaskToggle task={ref.t}/>
        <button className="task-line-main" onClick={()=>{setAgenda(false);openTask(ref)}}><b>{ref.t.title}</b><span>{slot.start.slice(11)} – {slot.end.slice(11)}{slot.start.slice(0,10)!==slot.end.slice(0,10)?' · 跨天':''}</span></button>
        {checkinControl(ref.t)}
        {ref.t.status==='done'?<span className="status-pill done">已完成</span>:<button className="text-btn" onClick={()=>{setAgenda(false);setEditRef({ref,slot})}}>调整</button>}
      </div>)}
    </Modal>}
    {warning&&<div className="conflict-warning">{warning}</div>}
    {conflicts.length>0&&<div className="conflict-warning">检测到 {conflicts.length} 处时间冲突：{conflicts.join('；')}</div>}
    <div ref={layoutRef} className={`schedule-layout ${boardCollapsed?'board-collapsed':''} ${boardResizing?'board-resizing':''}`} style={{...(panelHeight ? ({ '--schedule-height': `${panelHeight}px` } as React.CSSProperties) : {}), '--schedule-board-width': `${boardWidth}px`} as React.CSSProperties}>
      <section className="panel schedule-panel">
        {!mobile&&<div className="panel-heading schedule-timeline-head"><div><h3>时间轴</h3></div><div className="schedule-timeline-actions"><span className="small-count">{scheduledEntries.length} 项</span><button type="button" className="secondary-btn small schedule-board-toggle" aria-expanded={!boardCollapsed} onClick={()=>setBoardCollapsed(current=>!current)}>{boardCollapsed?'展开待排':'收起待排'}</button>{boardCollapsed&&<button type="button" className="schedule-board-expand" aria-label="展开待安排任务" onClick={()=>setBoardCollapsed(false)}><ChevronRight size={19}/></button>}</div></div>}
        <div className="schedule-grid" style={{"--hour-height":hourHeight+"px"} as React.CSSProperties} ref={gridRef} data-schedule-grid onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node))setDropPreview(null)}}>
          {Array.from({length:24},(_,hour)=><div className={`schedule-hour ${pointerPreview&&pointerPreview.inside&&Math.floor(pointerPreview.minutes/60)===hour?'drag-target':''}`} key={hour} onDragOver={e=>dragPreview(e,hour)} onDrop={e=>handleDrop(e,timeAt(e,hour).value)}><span className="schedule-hour-label">{pad(hour)}:00</span><div className="schedule-hour-line"/></div>)}
          {dropPreview&&<div className="schedule-drop-preview" style={{top:`${dropPreview.top}px`}}>{dropPreview.label}</div>}
          <div className="schedule-blocks" onDragOver={e=>{e.preventDefault();showPreview(timeAt(e))}} onDrop={e=>handleDrop(e,timeAt(e).value)}>
            {scheduledEntries.map(entry=>{
              const { ref, slot } = entry
              const start=Math.max(entry.start,bounds.start)
              const end=Math.min(entry.end,bounds.end)
              const topHours=(start-bounds.start)/3600000
              const durationHours=(end-start)/3600000
              const pixels=hourHeight*durationHours
              const checkinBelow=mobile && pixels>=58
              const density=pixels<15?'marker':pixels<42?'short':pixels<74?'compact':'full'
              const drag = pointerPreview?.inside ? dragRef.current : dragInfoRef.current
              const target = pointerPreview?.inside ? atMinute(pointerPreview.minutes) : dropPreview?.value
              const range = target && drag?.slot && drag.ref.t.id===ref.t.id && samePlannedSlot(drag.slot,slot) && drag.mode.startsWith('resize')
                ? resizeSlot(slot,drag.mode==='resize-start',target) : entry
              const duration = slotDuration(range.start,range.end)
              const label=slot.start.slice(11)+' – '+slot.end.slice(11)+' · '+ref.t.title+duration
              const done=ref.t.status==='done'
              const inspect=()=>{if(Date.now()-lastDropAtRef.current>=250){if(!done&&density==='marker') setEditRef({ref,slot});else openTask(ref)}}
              const key = `${ref.t.id}-${slot.start}-${slot.end}`
              const payload = (mode: DragMode) => JSON.stringify({projectId:ref.p.id,stageId:ref.s.id,taskId:ref.t.id,mode,start:slot.start,end:slot.end})
              return <div className={`schedule-block ${ref.t.status} ${ref.t.checkinId?'has-checkin':''} ${dragGhost?.taskId===ref.t.id?'dragging':''} ${pressingTaskId===ref.t.id?'pressing':''}`} key={key} data-density={density} data-single-line={pixels<32||undefined} title={label} aria-label={label} style={{top:`calc(var(--hour-height) * ${topHours})`,height:`calc(var(--hour-height) * ${durationHours})`,borderLeftColor:ref.p.color||'#6d75df','--checkin-color':ref.p.color||'#6d75df'} as React.CSSProperties} onClick={inspect} onPointerDown={done?undefined:event=>startPointerDrag(event,ref,'move',false,slot)} draggable={!done} onDragStart={done?undefined:e=>{dragInfoRef.current={ref,mode:'move',slot};dragDroppedRef.current=false;dragOutsideRef.current=false;dragCanceledRef.current=false;setDragMode('move');e.dataTransfer.setData('text/plain',payload('move'))}} onDragEnd={dragEnd} role="button" tabIndex={0} onKeyDown={e=>e.target===e.currentTarget&&e.key==='Enter'&&inspect()} data-schedule-task={ref.t.id} data-schedule-slot-start={slot.start}>
                {!done&&<span className="schedule-resize schedule-resize-start" draggable title="拖动调整开始时间" onClick={e=>e.stopPropagation()} onPointerDown={e=>{e.stopPropagation();const r=e.currentTarget.getBoundingClientRect();const near=e.clientY>=r.top&&e.clientY<=r.bottom;startPointerDrag(e,ref,near?'resize-start':'move',true,slot)}} onDragStart={e=>{e.stopPropagation();dragInfoRef.current={ref,mode:'resize-start',slot};dragDroppedRef.current=false;dragOutsideRef.current=false;dragCanceledRef.current=false;setDragMode('resize-start');e.dataTransfer.setData('text/plain',payload('resize-start'))}} onDragEnd={dragEnd}><GripVertical size={12}/></span>}
                <TaskToggle task={ref.t}/><div className="schedule-block-main"><b><span>{ref.t.timeLocked&&<LockKeyhole size={11} aria-label="固定时间"/>}{ref.t.title}</span><span className="slot-duration">{duration}</span></b><small className="schedule-block-time">{slot.start.slice(11,16)} – {slot.end.slice(11,16)}{slot.start.slice(0,10)!==slot.end.slice(0,10)?' · 跨天':''}</small><small className="schedule-block-project">{ref.p.title}</small>{checkinBelow&&checkinControl(ref.t)}</div>{!checkinBelow&&checkinControl(ref.t)}
                <span className={`status-pill ${ref.t.status}`}>{statusLabel[ref.t.status]}</span>
                {!done&&<button type="button" className="icon-btn tiny schedule-block-add" onClick={e=>{e.stopPropagation();setEditRef({ref,baseSlot:slot})}} aria-label={`为 ${ref.t.title} 新增时间段`} title="新增时间段"><Plus size={12}/></button>}
                {!done&&<button type="button" className="icon-btn tiny schedule-block-edit" onClick={e=>{e.stopPropagation();setEditRef({ref,slot})}} aria-label={`调整 ${ref.t.title} ${slot.start.slice(11,16)}–${slot.end.slice(11,16)} 的时间`}><Pencil size={12}/></button>}
                {!done&&<span className="schedule-resize" draggable title="拖动调整结束时间" onClick={e=>e.stopPropagation()} onPointerDown={e=>{e.stopPropagation();const r=e.currentTarget.getBoundingClientRect();const near=e.clientY>=r.top&&e.clientY<=r.bottom;startPointerDrag(e,ref,near?'resize-end':'move',true,slot)}} onDragStart={e=>{e.stopPropagation();dragInfoRef.current={ref,mode:'resize',slot};dragDroppedRef.current=false;dragOutsideRef.current=false;dragCanceledRef.current=false;setDragMode('resize');e.dataTransfer.setData('text/plain',payload('resize'))}} onDragEnd={dragEnd}><GripVertical size={12}/></span>}
              </div>
            })}
            {pointerPreview&&pointerPreview.inside&&<div className="schedule-pointer-preview" style={{top:`calc(var(--hour-height) * ${pointerPreview.minutes/60})`}}><span>{pointerPreview.label}</span></div>}
            {nowMinutes!==null&&<div className="schedule-now" style={{top:`calc(var(--hour-height) * ${nowMinutes/60})`}}><span>现在</span></div>}
          </div>
        </div>
      </section>
      {mobile&&<div className="plan-rail">
        <button type="button" aria-controls="schedule-board" aria-expanded={!boardCollapsed}
          aria-label={boardCollapsed?'展开待安排任务':'收起待安排任务'} onClick={()=>setBoardCollapsed(v=>!v)}>
          <span className={unplanned.length?'has-pending':''}><ChevronRight size={12}/>
            {unplanned.some(({t})=>t.urgency==='high'||t.priority==='high')&&<i className="plan-alert-dot"/>}
          </span>
        </button>
      </div>}
      <div className="schedule-splitter" role="separator" aria-orientation="vertical" aria-label="调整时间轴和待排任务宽度" onPointerDown={startBoardResize}/>
      <section id="schedule-board" className="panel unscheduled-panel" ref={boardRef} onDragOver={e=>{if(dragInfoRef.current?.mode==='move')e.preventDefault()}} onDrop={e=>{
        if(dragInfoRef.current?.mode!=='move'){dragEnd();return}
        e.preventDefault();e.stopPropagation()
        dragDroppedRef.current=true
        let data:DragPayload|null=null
        try{data=JSON.parse(e.dataTransfer.getData('text/plain')) as DragPayload}catch{data=null}
        const ref=data?all.find(item=>item.p.id===data!.projectId&&item.s.id===data!.stageId&&item.t.id===data!.taskId):null
        if(ref)cancelScheduledTask(ref,data?.start&&data?.end?{start:data.start,end:data.end}:undefined)
        dragEnd()
      }}>
        <div className="panel-heading"><div><h3>{isMobileUi()?'未安排':'待安排任务'}</h3><p>按项目分组，拖到左侧时间轴安排</p></div><span className="small-count">{unplanned.length} 项</span><button type="button" className="schedule-board-collapse" aria-label="收起待安排任务" onClick={()=>setBoardCollapsed(true)}><ChevronRight size={19}/></button></div>
        {unplanned.length===0?<div className="schedule-board-empty"><CalendarDays size={20}/><span>没有待安排任务</span></div>:groups.map(group=><div className="schedule-group" key={group.id}><button type="button" className="schedule-group-head" aria-expanded={!collapsedGroups.includes(group.id)} onClick={()=>setCollapsedGroups(current=>current.includes(group.id)?current.filter(id=>id!==group.id):[...current,group.id])}><span className="schedule-group-dot" style={{background:group.color}}/><b>{group.title}</b><small>{group.items.length} 项</small>{collapsedGroups.includes(group.id)?<ChevronDown size={14}/>:<ChevronUp size={14}/>}</button>{!collapsedGroups.includes(group.id)&&<div className="schedule-group-body">{group.items.map(ref=><div className={`schedule-task-card unscheduled-task ${ref.t.checkinId?'has-checkin':''} ${dragGhost?.taskId===ref.t.id&&dragGhost?'dragging':''} ${pressingTaskId===ref.t.id?'pressing':''}`} key={ref.t.id} style={{'--checkin-color':ref.p.color||'#6d75df'} as React.CSSProperties} data-schedule-task={ref.t.id} onPointerDown={event=>startPointerDrag(event,ref,'assign')} draggable onDragStart={e=>{dragInfoRef.current={ref,mode:'assign'};dragDroppedRef.current=false;dragOutsideRef.current=false;dragCanceledRef.current=false;setDragMode('assign');e.dataTransfer.setData('text/plain',JSON.stringify({projectId:ref.p.id,stageId:ref.s.id,taskId:ref.t.id,mode:'assign'}))}} onDragEnd={dragEnd} onClick={()=>openBoardTask(ref)} role="button" tabIndex={0} onKeyDown={e=>e.key==='Enter'&&openBoardTask(ref)}><TaskToggle task={ref.t}/><span className="schedule-task-grip" aria-hidden="true"><GripVertical size={14}/></span><div className="schedule-task-main"><b>{ref.t.title}</b><small>{ref.s.title}</small>{mobile&&checkinControl(ref.t)}</div><span className={`status-pill ${ref.t.status}`}>{statusLabel[ref.t.status]}</span>{!mobile&&checkinControl(ref.t)}{!isMobileUi()&&<div className="menu-wrap"><button type="button" className="icon-btn tiny schedule-task-menu-btn" aria-label={`${ref.t.title} 的更多操作`} aria-expanded={menuTaskId===ref.t.id} onClick={e=>{e.stopPropagation();setMenuTaskId(menuTaskId===ref.t.id?null:ref.t.id)}} onPointerDown={e=>e.stopPropagation()}><MoreHorizontal size={15}/></button>{menuTaskId===ref.t.id&&<div className="mini-menu schedule-task-menu"><button type="button" onClick={e=>{e.stopPropagation();setMenuTaskId(null);setEditRef({ref})}}><Clock size={13}/> 精确安排</button><button type="button" onClick={e=>{e.stopPropagation();setMenuTaskId(null);onOpenTask(ref)}}><Pencil size={13}/> 打开任务</button></div>}</div>}</div>)}</div>}</div>)}
        {scheduledTasks.length>0&&<div className="schedule-repeat-section">
          <button type="button" className="schedule-repeat-head" aria-expanded={repeatOpen} onClick={()=>setRepeatOpen(current=>!current)}><span>{isMobileUi()?'已安排':'已排期任务'}</span><small>{scheduledTasks.length} 项 · 可再次拖入</small>{repeatOpen?<ChevronUp size={14}/>:<ChevronDown size={14}/>}</button>
          {repeatOpen&&<div className="schedule-repeat-list">{scheduledTasks.map(ref=><div className={`schedule-task-card scheduled-repeat-task ${ref.t.checkinId?'has-checkin':''} ${dragGhost?.taskId===ref.t.id&&dragGhost?'dragging':''} ${pressingTaskId===ref.t.id?'pressing':''}`} key={ref.t.id} style={{'--checkin-color':ref.p.color||'#6d75df'} as React.CSSProperties} data-schedule-task={ref.t.id} onPointerDown={event=>startPointerDrag(event,ref,'assign')} draggable onDragStart={e=>{dragInfoRef.current={ref,mode:'assign'};dragDroppedRef.current=false;dragOutsideRef.current=false;dragCanceledRef.current=false;setDragMode('assign');e.dataTransfer.setData('text/plain',JSON.stringify({projectId:ref.p.id,stageId:ref.s.id,taskId:ref.t.id,mode:'assign'}))}} onDragEnd={dragEnd} onClick={()=>openTask(ref)} role="button" tabIndex={0} onKeyDown={e=>e.key==='Enter'&&openTask(ref)}><TaskToggle task={ref.t}/><span className="schedule-task-grip" aria-hidden="true"><GripVertical size={14}/></span><div className="schedule-task-main"><b>{ref.t.title}</b><small>{ref.p.title} · {taskSlots(ref.t).length} 个时间段</small>{mobile&&checkinControl(ref.t)}</div><span className={`status-pill ${ref.t.status}`}>{statusLabel[ref.t.status]}</span></div>)}</div>}
        </div>}
      </section>
    </div>
    {dragGhost&&<div className="schedule-drag-ghost" style={{left:`${dragGhost.x}px`,top:`${dragGhost.y}px`}}>{dragGhost.title}</div>}
    {editRef&&<ScheduleTaskModal refItem={editRef.ref} slot={editRef.slot} baseSlot={editRef.baseSlot} all={all.filter(ref=>ref.t.status!=='done')} onClose={()=>setEditRef(null)} onSave={(start,end,locked)=>{const result=onSchedule(editRef.ref,start,end,editRef.slot,locked);if(!result.ok){setWarning(result.error||'安排失败');return false}setWarning('');setEditRef(null);return true}} onClear={()=>{onSchedule(editRef.ref,'','',editRef.slot);setEditRef(null)}}/>}
  </>
}

function ScheduleTaskModal({refItem,slot,baseSlot,all,onClose,onSave,onClear}:{refItem:TaskRef;slot?:PlannedSlot;baseSlot?:PlannedSlot;all:TaskRef[];onClose:()=>void;onSave:(start:string,end:string,locked:boolean)=>boolean;onClear:()=>void}) {
  const [locked,setLocked]=useState(Boolean(refItem.t.timeLocked))
  const existingSlots = taskSlots(refItem.t)
  const suggestedStart = baseSlot
    ? localDateTimeString(new Date(new Date(baseSlot.end).getTime() + 30 * 60000))
    : existingSlots.length
      ? localDateTimeString(new Date(new Date(existingSlots[existingSlots.length - 1].end).getTime() + 30 * 60000))
      : `${localDateTimeString().slice(0,10)}T09:00`
  const initialStart = slot?.start || (existingSlots.length ? suggestedStart : refItem.t.plannedStart || suggestedStart)
  const initialEnd = slot?.end || (existingSlots.length
    ? localDateTimeString(new Date(new Date(initialStart).getTime() + 60*60000))
    : refItem.t.plannedEnd || localDateTimeString(new Date(new Date(initialStart).getTime() + 60*60000)))
  const [date,setDate] = useState(initialStart.slice(0,10))
  const [time,setTime] = useState(initialStart.slice(11,16))
  const [duration,setDuration] = useState(Math.max(1,Math.round((new Date(initialEnd).getTime()-new Date(initialStart).getTime())/60000)))
  const [error,setError] = useState('')
  const [confirmClear,setConfirmClear] = useState(false)
  const [confirmClose,setConfirmClose] = useState(false)
  const initialDraft = useRef({ date: initialStart.slice(0,10), time: initialStart.slice(11,16), duration: Math.max(1,Math.round((new Date(initialEnd).getTime()-new Date(initialStart).getTime())/60000)) })
  const requestClose=()=>{
    const base=initialDraft.current
    if(isMobileUi()&&(date!==base.date||time!==base.time||locked!==Boolean(refItem.t.timeLocked)||duration!==base.duration)){setConfirmClose(true);return}
    onClose()
  }
  const start = `${date}T${time}`
  const end = localDateTimeString(new Date(new Date(start).getTime()+duration*60000))
  const conflict = findOverlap(all,refItem.t,start,end,slot)
  return <Modal title={`${slot ? '编辑' : existingSlots.length ? '新增' : '安排'}任务时间段：${refItem.t.title}`} onClose={requestClose}><div className="form-stack">
    <p className="form-hint">{refItem.p.title} · {refItem.s.title} · 预计 {formatHours(refItem.t.estimatedHours)}h</p>
    {conflict&&<div className="conflict-warning">与「{conflict.title}」时间冲突；保存将被拒绝，请调整时间。</div>}
    {error&&<div className="conflict-warning">{error}</div>}
    <div className="form-two"><label>日期<input type="date" value={date} onChange={e=>setDate(e.target.value)}/></label><label>开始时间<input type="time" value={time} step="900" onChange={e=>setTime(e.target.value)}/></label></div>
    <label>持续时长（分钟）<input type="number" min="1" step="1" value={duration} onChange={e=>setDuration(Math.max(1,Number(e.target.value)||1))}/></label>
    <button type="button" aria-pressed={locked} className="secondary-btn" onClick={()=>setLocked(!locked)}>{locked?"已固定 · 紧急插入时保留本任务所有时段":"固定本任务所有时段"}</button>
    <div className="schedule-preview"><Clock size={15}/> {start.replace('T',' ')} → {end.replace('T',' ')}</div>
    <div className="modal-actions">{slot&&<button type="button" className={confirmClear?'danger-btn':'danger-text'} onClick={()=>{if(confirmClear)onClear();else setConfirmClear(true)}}><Trash2 size={14}/> {confirmClear?'确认清除计划':'清除该时间段'}</button>}<button type="button" className="secondary-btn" onClick={requestClose}>取消</button><button type="button" className="primary-btn" onClick={()=>{if(conflict){setError('该时间与已有任务冲突');return}if(end<=start){setError('结束时间必须晚于开始时间');return}if(!onSave(start,end,locked))setError('保存失败')}}>保存安排</button></div>
  </div>{confirmClose&&<ConfirmDialog title="放弃时间安排？" message="日期、时间或时长已经改动，关闭后不会保存。" confirmLabel="放弃修改" danger onClose={()=>setConfirmClose(false)} onConfirm={()=>{setConfirmClose(false);onClose()}}/>}</Modal>
}
