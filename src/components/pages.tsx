import { inboxId } from '../lib/inbox'
import { clearTrace, historyDebugEnabled, toggleTrace, traceText } from '../lib/historyDebug'
import { TaskToggle } from './taskToggle'
import { useMenuDismiss } from '../lib/useMenuDismiss'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  Activity, Archive, ArrowLeft, ArrowRight, BookOpen, CalendarDays, Check, CheckCircle2,
  ChevronDown, ChevronsDownUp, ChevronsUpDown, ChevronRight, Clock3, Cloud, Code2, Database, Download, Eye, FlaskConical, FolderKanban, GraduationCap, HardDrive, Layers, LogIn, LogOut, MoreHorizontal, Pencil, Plane, Plus, RefreshCw, Search, Settings, Trash2,
} from 'lucide-react'
import type { FocusSession, OverdueMark, Project, Review, Stage, Status, Task, TimeEntry } from '../types'
import { AiAssistantMark } from './ai/aiAssistantMark'
import { AiManagementMark } from './ai/aiManagementMark'
import { localDateString } from '../date'
import { isMobileUi } from '../lib/mobileUi'
import { useMobileBackLayer } from '../lib/mobileBackGuard'
import { demoProjects } from '../data'
import {
  allTasks, doneCount, effectiveQuadrant, emptyTask, progress, projectStatusLabel, quadrantLabels,
} from '../lib/plan'
import type { QuadrantKey } from '../lib/plan'
import { periodFor, previousPeriod, nextPeriod, shiftAnchor, recentPeriods } from '../lib/statsPeriod'
import type { StatsPeriod, StatsPeriodKind } from '../lib/statsPeriod'
import { comparePeriods, computePeriodMetrics } from '../lib/statsMetrics'
import type { MetricDelta } from '../lib/statsMetrics'
import { countOverdueMarks } from '../lib/overdue'
import { formatHours } from '../lib/actualHours'
import {
  analyzeLocalStorage, analyzeProjects, formatBytes, formatInt, readStorageEstimate, sizeLevelLabel,
} from '../lib/storageStats'
import type { CloudInfo, LocalStorageStats, StorageEstimateResult } from '../lib/storageStats'
import { downloadJson, getStorage } from '../storage'
import { EmptyState, Modal, Progress, Select } from './common'
import { TaskLine } from './task'
import { StageBlock } from './project'

export type TemplateVisual = 'exam' | 'travel' | 'course' | 'thesis' | 'learning' | 'custom'

export interface PresetTemplate {
  key: string
  title: string
  description: string
  color: string
  visual: TemplateVisual
  stages: { title: string; tasks: string[] }[]
}

export const presetTemplates: PresetTemplate[] = [
  { key: 'exam', title: '考研备考模板', description: '从择校到冲刺的完整备考结构', color: '#6f6bd8', visual: 'exam', stages: [
    { title: '择校与资料准备', tasks: ['确定目标院校和专业', '收集考试大纲和真题', '制定复习时间表'] },
    { title: '基础复习', tasks: ['完成第一轮知识点学习', '整理错题和笔记'] },
    { title: '强化刷题', tasks: ['分题型专项训练', '每周完成一套真题'] },
    { title: '冲刺模拟', tasks: ['全真模拟考试', '复盘薄弱环节', '调整作息和心态'] },
  ] },
  { key: 'travel', title: '旅行准备模板', description: '把一次旅行拆成可执行的准备清单', color: '#2f9e8f', visual: 'travel', stages: [
    { title: '目的地与预算', tasks: ['确定目的地和日期', '制定预算'] },
    { title: '行程规划', tasks: ['列出必去地点', '安排每日路线'] },
    { title: '预订与证件', tasks: ['预订交通和住宿', '检查证件和保险'] },
    { title: '出行准备', tasks: ['整理行李清单', '下载离线地图', '告知家人行程'] },
  ] },
  { key: 'course', title: '课程项目模板', description: '适合课程作业和小组项目', color: '#c87935', visual: 'course', stages: [
    { title: '选题与调研', tasks: ['确定选题', '收集资料和参考文献'] },
    { title: '方案设计', tasks: ['完成方案初稿', '小组评审并修改'] },
    { title: '实施与验证', tasks: ['按计划实施', '记录过程和结果'] },
    { title: '提交与答辩', tasks: ['整理报告', '准备演示材料'] },
  ] },
]

export interface BuiltInTemplate { key: string; title: string; description: string; visual: TemplateVisual; project: Project }

function presetProject(preset: PresetTemplate): Project {
  return {
    id: `builtin-${preset.key}`, title: preset.title, description: preset.description, category: '模板', color: preset.color, priority: 'medium', status: 'active', startDate: localDateString(), endDate: '', isTemplate: true,
    stages: preset.stages.map((stage, stageIndex) => ({ id: `builtin-${preset.key}-s${stageIndex}`, title: stage.title, description: '', startDate: localDateString(), endDate: '', tasks: stage.tasks.map((title, taskIndex) => ({ ...emptyTask(), id: `builtin-${preset.key}-t${stageIndex}-${taskIndex}`, title })) })),
  }
}

export const builtInTemplates: BuiltInTemplate[] = [
  ...presetTemplates.map(preset => ({ key: preset.key, title: preset.title, description: preset.description, visual: preset.visual, project: presetProject(preset) })),
  ...demoProjects.map(project => ({ key: project.id, title: project.id === 'demo-thesis' ? '毕业设计模板' : '技能学习模板', visual: project.id === 'demo-thesis' ? 'thesis' as const : 'learning' as const, description: project.id === 'demo-thesis' ? '来自内置毕业设计示例的完整阶段与任务' : '来自内置前端学习示例的完整阶段与任务', project: JSON.parse(JSON.stringify(project)) as Project })),
]

function TemplateThumb({visual,color}:{visual:TemplateVisual;color:string}) {
  const Icon = visual === 'exam' ? GraduationCap : visual === 'travel' ? Plane : visual === 'course' ? BookOpen : visual === 'thesis' ? FlaskConical : visual === 'learning' ? Code2 : Layers
  return <div className="project-symbol template-thumb" style={{background:`${color}18`,color}}><Icon size={19}/></div>
}

type TaskRef = { p: Project; s: Stage; t: Task }
type ReviewForm = { done: string; unfinished: string; reasons: string; next: string; projectId: string }

export function MobileMorePage({showWidgets=false,userEmail,onNavigate,onLogin,onLogout,aiAssistantEnabled=false}:{showWidgets?:boolean;userEmail:string|null;onNavigate:(page:'important-days'|'inbox'|'schedule'|'templates'|'stats'|'reviews'|'ai'|'assistant'|'widgets'|'settings')=>void;onLogin:()=>void;onLogout:()=>void;aiAssistantEnabled?:boolean}) {
  type MoreLink = ['important-days'|'inbox'|'schedule'|'templates'|'stats'|'reviews'|'ai'|'assistant'|'widgets'|'settings',ReactNode,string,string]
  const links: MoreLink[] = [
    ['important-days',<CalendarDays size={18}/>,'重要日','倒计时与纪念日'],
    ['inbox',<Clock3 size={18}/>,'临时任务','收集和安排临时事务'],
    ['schedule',<Clock3 size={18}/>,'每日计划','按小时安排一天'],
    ['templates',<Layers size={18}/>,'项目模板','从模板快速创建'],
    ['stats',<Activity size={18}/>,'复盘统计','完成率与耗时'],
    ['reviews',<BookOpen size={18}/>,'复盘历史','查看历史复盘'],
    ['ai',<AiManagementMark size={18}/>,'AI 管理','服务、价格与用量'],
    ['settings',<Settings size={18}/>,'设置与数据','账号、同步与备份'],
  ]
  if (showWidgets) links.splice(-1, 0, ['widgets',<Layers size={18}/>,'桌面小组件','添加组件与调整外观'])
  if (aiAssistantEnabled) links.splice(6, 0, ['assistant',<AiAssistantMark size={18}/>,'AI 助手','流式问答与任务操作'])
  return <>
    <div className="page-heading mobile-my-heading"><div><h1>我的</h1></div></div>
    <section className="panel mobile-account-panel"><div className="mobile-account-avatar">{(userEmail?.[0] || 'P').toUpperCase()}</div><div><b>{userEmail || '本地体验模式'}</b><small>{userEmail ? '云端同步已开启' : '数据保存在当前浏览器'}</small></div>{userEmail ? <button type="button" className="secondary-btn small" onClick={onLogout}><LogOut size={14}/> 退出登录</button> : <button type="button" className="primary-btn small" onClick={onLogin}><LogIn size={14}/> 登录</button>}</section>
    <section className="panel mobile-more-list mobile-more-grid">{links.map(([page,icon,title,desc])=><button type="button" key={page} data-page={page} onClick={()=>onNavigate(page)}><span className="mobile-more-icon">{icon}</span><span><b>{title}</b><small>{desc}</small></span><ChevronRight size={15}/></button>)}</section>
  </>
}

export function CalendarPage({hiddenDayCount,renderDays:renderCalendarDays,projects,today,view,cursor,selected,onViewChange,onCursorChange,onSelectedChange,onOpen,onReschedule}:{hiddenDayCount:number;renderDays:(includeHidden:boolean,date:string,display?:'marker'|'multiple',onMarker?:(multiple:boolean)=>void)=>ReactNode;projects:Project[];today:string;view:'month'|'week'|'day';cursor:string;selected:string;onViewChange:(view:'month'|'week'|'day')=>void;onCursorChange:(date:string)=>void;onSelectedChange:(date:string)=>void;onOpen:(p:Project,s:Stage,t:Task)=>void;onReschedule:(p:Project,s:Stage,t:Task,date:string)=>{ok:boolean;error?:string}}) {
  const [mobile,setMobile]=useState(()=>isMobileUi())
  const [sheet,setSheet]=useState('')
  const [expandedDate,setExpandedDate]=useState('')
  const dayList=useRef<HTMLDivElement>(null)
  useEffect(()=>setExpandedDate(''),[view,mobile,cursor.slice(0,7)])
  useEffect(()=>{
    if(expandedDate) dayList.current?.scrollIntoView({block:'nearest'})
  },[expandedDate])
  const [folded,setFolded]=useState<string[]>([])
  const [closedGroups,setClosedGroups]=useState(['已完成'])
  useEffect(()=>{
    const resize=()=>setMobile(isMobileUi())
    window.addEventListener('resize',resize)
    return ()=>window.removeEventListener('resize',resize)
  },[])
  const [mode,setMode]=useState<'calendar'|'quadrant'>('calendar')
  const [reschedule,setReschedule]=useState<{p:Project;s:Stage;t:Task}|null>(null)
  const [rescheduleDate,setRescheduleDate]=useState('')
  const [rescheduleError,setRescheduleError]=useState('')
  const [dragOverDate,setDragOverDate]=useState<string|null>(null)
  const draggingRef=useRef(false)
  const [touchDrag,setTouchDrag]=useState<{x:number;y:number;active:boolean;title:string;taskId:string}|null>(null)
  const [pressedTaskId,setPressedTaskId]=useState<string|null>(null)
  const touchCleanupRef=useRef<(()=>void)|null>(null)
  const suppressClickRef=useRef(false)
  const allItems=projects.flatMap(p=>p.stages.flatMap(s=>s.tasks.map(t=>({p,s,t}))))
  const applyReschedule=(date:string)=>{
    if(!reschedule)return
    const result=onReschedule(reschedule.p,reschedule.s,reschedule.t,date)
    if(!result.ok){setRescheduleError(result.error||'改期失败');return}
    setReschedule(null);setRescheduleError('')
  }
  const openReschedule=(item:{p:Project;s:Stage;t:Task})=>{
    setReschedule(item);setRescheduleDate(item.t.dueDate||today);setRescheduleError('')
  }
  const dragPayload=(item:{p:Project;s:Stage;t:Task})=>JSON.stringify({kind:'calendar-task',projectId:item.p.id,stageId:item.s.id,taskId:item.t.id})
  const onTaskDragStart=(event:React.DragEvent,item:{p:Project;s:Stage;t:Task})=>{
    event.stopPropagation();draggingRef.current=true;event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('text/plain',dragPayload(item))
  }
  const onTaskDragEnd=()=>{
    draggingRef.current=false;setDragOverDate(null)
  }
  const allowDrop=(event:React.DragEvent,date:string)=>{
    event.preventDefault();event.stopPropagation()
    if(event.dataTransfer)event.dataTransfer.dropEffect='move'
    if(dragOverDate!==date)setDragOverDate(date)
  }
  const dropOnDate=(event:React.DragEvent,date:string)=>{
    event.preventDefault();event.stopPropagation()
    setDragOverDate(null)
    try{
      const data=JSON.parse(event.dataTransfer.getData('text/plain')) as {kind?:string;projectId?:string;stageId?:string;taskId?:string}
      if(data.kind!=='calendar-task')return
      const item=allItems.find(entry=>entry.p.id===data.projectId&&entry.s.id===data.stageId&&entry.t.id===data.taskId)
      if(!item)return
      const result=onReschedule(item.p,item.s,item.t,date)
      if(!result.ok)setRescheduleError(result.error||'改期失败')
    }catch{/* ignore foreign drag data */}
  }
  const startTouchDrag=(event:React.PointerEvent,item:{p:Project;s:Stage;t:Task})=>{
    if(event.pointerType==='mouse'||!isMobileUi())return
    touchCleanupRef.current?.()
    const startX=event.clientX,startY=event.clientY
    const pointerId=event.pointerId
    let active=false,cancelled=false
    let timer=0
    const clearTimer=()=>{if(timer){window.clearTimeout(timer);timer=0}}
    const preventScroll=(touchEvent:TouchEvent)=>{if(active)touchEvent.preventDefault()}
    const cleanup=()=>{
      clearTimer()
      window.removeEventListener('pointermove',move)
      window.removeEventListener('pointerup',up)
      window.removeEventListener('pointercancel',cancel)
      window.removeEventListener('scroll',onScroll,true)
      window.removeEventListener('keydown',onKey)
      window.removeEventListener('touchmove',preventScroll)
      document.body.classList.remove('calendar-pointer-dragging')
      setTouchDrag(null);setDragOverDate(null);setPressedTaskId(null)
      if(touchCleanupRef.current===cleanup)touchCleanupRef.current=null
    }
    const activate=()=>{
      if(cancelled)return
      active=true
      setPressedTaskId(null)
      document.body.classList.add('calendar-pointer-dragging')
      window.addEventListener('touchmove',preventScroll,{passive:false})
      if(navigator.vibrate)navigator.vibrate(8)
      setTouchDrag({x:startX,y:startY,active:true,title:item.t.title,taskId:item.t.id})
    }
    const move=(moveEvent:PointerEvent)=>{
      if(cancelled||moveEvent.pointerId!==pointerId)return
      const dx=moveEvent.clientX-startX,dy=moveEvent.clientY-startY
      if(!active){
        if(Math.abs(dx)>8||Math.abs(dy)>8){cancelled=true;cleanup()}
        return
      }
      moveEvent.preventDefault()
      const cell=document.elementFromPoint(moveEvent.clientX,moveEvent.clientY)?.closest<HTMLElement>('[data-calendar-date]')
      setDragOverDate(cell?.dataset.calendarDate||null)
      setTouchDrag({x:moveEvent.clientX,y:moveEvent.clientY,active:true,title:item.t.title,taskId:item.t.id})
    }
    const finish=(target:string)=>{
      if(!active)return
      suppressClickRef.current=true
      window.setTimeout(()=>{suppressClickRef.current=false},350)
      if(target&&target!==item.t.dueDate){
        const result=onReschedule(item.p,item.s,item.t,target)
        if(!result.ok)setRescheduleError(result.error||'改期失败')
        else setRescheduleError('')
      }else if(target===item.t.dueDate){
        setRescheduleError('')
      }else{
        setRescheduleError('已拖出日期格，本次改期未保存')
      }
    }
    const up=(upEvent:PointerEvent)=>{
      if(upEvent.pointerId!==pointerId)return
      if(active){
        const cell=document.elementFromPoint(upEvent.clientX,upEvent.clientY)?.closest<HTMLElement>('[data-calendar-date]')
        finish(cell?.dataset.calendarDate||'')
      }
      cancelled=true
      cleanup()
    }
    const cancel=(cancelEvent:PointerEvent)=>{
      if(cancelEvent.pointerId!==pointerId)return
      if(active)setRescheduleError('已取消本次改期')
      cancelled=true
      cleanup()
    }
    const onScroll=()=>{
      if(active&&view==='week')return
      if(active)setRescheduleError('页面滚动已取消本次改期')
      cancelled=true
      cleanup()
    }
    const onKey=(keyEvent:KeyboardEvent)=>{
      if(keyEvent.key!=='Escape')return
      if(active)setRescheduleError('已取消本次改期')
      cancelled=true
      cleanup()
    }
    touchCleanupRef.current=cleanup
    setPressedTaskId(item.t.id)
    timer=window.setTimeout(activate,280)
    window.addEventListener('pointermove',move,{passive:false})
    window.addEventListener('pointerup',up)
    window.addEventListener('pointercancel',cancel)
    window.addEventListener('scroll',onScroll,true)
    window.addEventListener('keydown',onKey)
  }
  useEffect(()=>()=>{touchCleanupRef.current?.()},[])
  const quadrantItems=allItems.filter(item=>item.t.status!=='done')
  const quadrantGroups=quadrantItems.reduce<Record<QuadrantKey,{p:Project;s:Stage;t:Task}[]>>((result,item)=>{result[effectiveQuadrant(item.t,today)].push(item);return result},{q1:[],q2:[],q3:[],q4:[]})
  const items=allItems.filter(item=>item.t.dueDate).sort((a,b)=>a.t.dueDate.localeCompare(b.t.dueDate))
  const month=new Date(`${cursor}T00:00:00`)
  const shift=(amount:number)=>{
    const next=new Date(month)
    if(view==='month') next.setMonth(next.getMonth()+amount, mobile?1:next.getDate())
    else if(view==='week') next.setDate(next.getDate()+amount*7)
    else next.setDate(next.getDate()+amount)
    const nextDate=localDateString(next)
    onCursorChange(nextDate)
    if(mobile||view!=='month') onSelectedChange(nextDate)
  }
  const weekStartDate=(()=>{const start=new Date(month);start.setDate(start.getDate()-((start.getDay()+6)%7));return start})()
  const weekDays=Array.from({length:7},(_,index)=>{const day=new Date(weekStartDate);day.setDate(weekStartDate.getDate()+index);return day})
  const monthDays=Array.from({length:new Date(month.getFullYear(),month.getMonth()+1,0).getDate()},(_,index)=>new Date(month.getFullYear(),month.getMonth(),index+1))
  const monthOffset=(new Date(month.getFullYear(),month.getMonth(),1).getDay()+6)%7
  const [includeHidden,setIncludeHidden]=useState(false)
  const renderDays=renderCalendarDays.bind(null,includeHidden)
  const selectedItems=items.filter(item=>item.t.dueDate===selected)
  const dates=weekDays.map(day=>localDateString(day))
  const weekdays='一二三四五六日'
  const populated=dates.filter(date=>items.some(({t})=>t.dueDate===date))
  const allClosed=populated.every(date=>folded.includes(date))
  const toggle=(list:string[],key:string)=>list.includes(key)?list.filter(x=>x!==key):[...list,key]
  const selectDate=(date:string)=>{setExpandedDate('');onSelectedChange(date);onCursorChange(date)}
  const showMarker=(date:string,multiple:boolean)=>{
    if(multiple) {
      onSelectedChange(date)
      onCursorChange(date)
    }
    setExpandedDate(multiple&&expandedDate!==date?date:'')
  }
  const weekKey=dates[0]
  useEffect(()=>setFolded([]),[weekKey,view])
  useEffect(()=>setClosedGroups(['已完成']),[selected,view])
  useEffect(()=>{
    if(!mobile)setSheet('')
  },[mobile])
  useEffect(()=>{
    if(!mobile||view!=='week'||!dragOverDate||!folded.includes(dragOverDate))return
    const timer=window.setTimeout(()=>setFolded(prev=>prev.filter(d=>d!==dragOverDate)),500)
    return ()=>window.clearTimeout(timer)
  },[mobile,view,dragOverDate,folded])
  useEffect(()=>{
    if(view!=='week'||!touchDrag?.active)return
    const {x,y}=touchDrag
    const speed=y<100?-7:y>window.innerHeight-115?7:0
    if(!speed)return
    const timer=window.setInterval(()=>{
      window.scrollBy(0,speed)
      const date=document.elementFromPoint(x,y)?.closest<HTMLElement>('[data-calendar-date]')?.dataset.calendarDate
      setDragOverDate(date||null)
    },20)
    return ()=>window.clearInterval(timer)
  },[view,touchDrag])
  const rows=(tasks:typeof items,kind:'week'|'day'|'sheet')=>tasks.map(item=>{
    const {p,s,t}=item
    return <div key={t.id} className={`phone-task ${t.status}`} data-task-id={t.id}>
      <TaskToggle task={t}/>
      <button type="button" className={pressedTaskId===t.id?'phone-task-name pressing':'phone-task-name'}
        onPointerDown={kind==='week'?e=>startTouchDrag(e,item):undefined}
        onClick={()=>{if(!suppressClickRef.current){setSheet('');onOpen(p,s,t)}}}>
        <span>{t.title}</span><small><i style={{background:p.color||'var(--accent)'}}/>{p.title}</small>
      </button>
      {kind==='day'&&<button type="button" className="icon-btn" aria-label="改期" onClick={()=>openReschedule(item)}><CalendarDays size={16}/></button>}
    </div>
  })
  const arrow=(closed:boolean)=>closed?<ChevronRight size={16}/>:<ChevronDown size={16}/>
  const shortDate=(date:string)=>date.slice(5).replace('-','/')
  return <>
    <div className="page-heading"><div><div className="eyebrow">PLAN YOUR TIME</div><h1>{mode==='calendar'?'日历':'四象限'}</h1><p>{mode==='calendar'?(mobile?'':'按月、周、日查看任务截止安排，点击日期查看当天任务。'):'按重要程度和紧急程度查看任务；点击任务可查看详情并编辑。'}</p></div><div className="calendar-heading-actions"><div className="segmented calendar-tabs"><button type="button" className={mode==='calendar'?'active':''} onClick={()=>setMode('calendar')}>日历</button><button type="button" className={mode==='quadrant'?'active':''} onClick={()=>setMode('quadrant')}>四象限</button></div>{mode==='calendar'&&<div className="segmented">{(['month','week','day'] as const).map(value=><button key={value} type="button" className={view===value?'active':''} onClick={()=>{if(mobile)onCursorChange(selected);onViewChange(value)}}>{value==='month'?'月':value==='week'?'周':'日'}</button>)}</div>}</div></div>
    {mode==='quadrant'?<section className="panel quadrant-panel"><div className="panel-heading"><div><h3>任务四象限</h3><p>未显式设置时：中/高优先级视为重要；高优先级或 3 天内到期视为紧急。</p></div><span className="small-count">{quadrantItems.length} 个任务</span></div><div className="quadrant-grid">{([['q1','q2'],['q3','q4']] as QuadrantKey[][]).flat().map(key=>{const tasks=quadrantGroups[key];return <section className={`quadrant-card ${key}`} key={key}><div className="quadrant-head"><b>{quadrantLabels[key].title}</b><span>{tasks.length}</span><small>{quadrantLabels[key].hint}</small></div>{tasks.length===0?<p className="muted-paragraph">这个象限暂时没有任务。</p>:<div className="quadrant-tasks">{tasks.map(({p,s,t})=>{const explicit=Boolean(t.importance||t.urgency);return <div key={t.id} className="live-task-pair"><TaskToggle task={t}/><button type="button" className={`quadrant-task ${t.status}`} onClick={()=>onOpen(p,s,t)}><span className="quadrant-task-title"><i style={{background:p.color||'#6d75df'}}/>{t.title}</span><small>{p.title} · {s.title}{t.dueDate?` · ${t.dueDate} 截止`:''}</small><span className="quadrant-task-meta"><em>{t.priority==='high'?'高优先级':t.priority==='medium'?'中优先级':'低优先级'}</em><em className={explicit?'explicit':''}>{explicit?'手动设置':'默认归类'}</em></span></button></div>})}</div>}</section>})}</div></section>:<section className="panel calendar-panel">
      <div className="calendar-head"><button type="button" className="icon-btn" onClick={()=>shift(-1)} aria-label="上一时间段"><ArrowLeft size={17}/></button><h2>{view==='month'?`${month.getFullYear()}年${month.getMonth()+1}月`:view==='week'&&mobile?`${shortDate(dates[0])} – ${shortDate(dates[6])}`:view==='week'?`${localDateString(weekDays[0])} – ${localDateString(weekDays[6])}`:selected}</h2><button type="button" className="icon-btn" onClick={()=>shift(1)} aria-label="下一时间段"><ArrowRight size={17}/></button><button type="button" className="text-btn" onClick={()=>{selectDate(today)
        if(mobile&&view==='week'){
          setFolded(prev=>prev.filter(d=>d!==today))
          requestAnimationFrame(()=>document.querySelector(`[data-calendar-date="${today}"]`)?.scrollIntoView({block:'center'}))
        }
      }}>今天</button>{mobile&&view==='week'&&populated.length>0&&<button type="button" className="icon-btn" aria-label={allClosed?'全部展开':'全部收起'} onClick={()=>setFolded(allClosed?[]:populated)}>{allClosed?<ChevronsUpDown size={16}/>:<ChevronsDownUp size={16}/>}</button>}</div>
      {hiddenDayCount>0&&<div className="calendar-visibility"><button type="button" className="text-btn" aria-pressed={includeHidden} onClick={()=>setIncludeHidden(value=>!value)}>{includeHidden?'恢复重要日展示设置':`临时显示全部重要日（已隐藏 ${hiddenDayCount} 项）`}</button></div>}
      {view==='month'&&<div className="calendar-grid">{['一','二','三','四','五','六','日'].map(day=><div className="calendar-weekday" key={day}>周{day}</div>)}{Array.from({length:monthOffset},(_,index)=><div className="calendar-cell blank" key={`blank-${index}`}/>)}{monthDays.map(day=>{const date=localDateString(day);const dayItems=items.filter(item=>item.t.dueDate===date);return <div className={`calendar-cell ${date===today?'today':''} ${date===selected?'selected':''} ${dragOverDate===date?'drag-over':''}`} role="button" tabIndex={0} key={date} data-date={date} data-calendar-date={date} onClick={()=>{if(draggingRef.current||suppressClickRef.current)return;if(mobile)selectDate(date);else{onSelectedChange(date);onViewChange('day')}}} onKeyDown={e=>{if(e.target===e.currentTarget&&(e.key==='Enter'||e.key===' ')){e.preventDefault();if(mobile)selectDate(date);else{onSelectedChange(date);onViewChange('day')}}}} onDragOver={e=>allowDrop(e,date)} onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node))setDragOverDate(null)}} onDrop={e=>dropOnDate(e,date)}>{mobile?<span className="month-date-line"><span className="calendar-day">{day.getDate()}</span>{renderDays(date,'marker',multiple=>showMarker(date,multiple))}</span>:<span className="calendar-day">{day.getDate()}</span>}{!mobile&&renderDays(date)}{dayItems.slice(0,2).map(item=><div key={item.t.id} className={`calendar-event ${item.t.status} ${pressedTaskId===item.t.id?'pressing':''}`} draggable data-task-id={item.t.id} data-project-id={item.p.id} onDragStart={e=>onTaskDragStart(e,item)} onDragEnd={onTaskDragEnd} onPointerDown={e=>startTouchDrag(e,item)} onClick={e=>{if(suppressClickRef.current){e.preventDefault();e.stopPropagation();return}if(isMobileUi()){e.stopPropagation();onOpen(item.p,item.s,item.t)}}} style={{...{'--event-ink':item.p.color||'#6d75df'},background:`${item.p.color||'#6d75df'}18`,borderLeft:`3px solid ${item.p.color||'#6d75df'}`,color:'var(--night-text,#4b5065)'}} title={`${item.t.title}（拖动改期）`}><span className="calendar-event-title">{item.t.title}</span></div>)}{dayItems.length>2&&<button type="button" className="calendar-more" onClick={e=>{e.stopPropagation();if(mobile){selectDate(date);setSheet(date)}else{onSelectedChange(date);onViewChange('day')}}}>+{dayItems.length-2} 项</button>}</div>})}</div>}
      {mobile&&view==='month'&&expandedDate===selected&&expandedDate&&<div ref={dayList} className="month-day-list">{renderDays(selected,'multiple')}</div>}
      {mobile&&view==='week'&&dates.map((date,index)=>{
        const tasks=items.filter(({t})=>t.dueDate===date)
        const closed=folded.includes(date)
        return <section key={date} data-calendar-date={date} className={`phone-date ${date===dragOverDate?'drag-over':''}`}>
          <button type="button" className="phone-group" disabled={!tasks.length} aria-expanded={!closed} onClick={()=>setFolded(toggle(folded,date))}>
            周{weekdays[index]} <small>{shortDate(date)}</small>{date===today&&<strong>今天</strong>}
            <small>{tasks.length} 项</small>{tasks.length>0&&arrow(closed)}
          </button>
          {!closed&&renderDays(date)}{!closed&&rows(tasks,'week')}
        </section>
      })}
      {mobile&&view==='day'&&<>
        <div className="phone-dates">{dates.map((date,index)=><button type="button" key={date} aria-pressed={date===selected} onClick={()=>selectDate(date)}>{weekdays[index]}<b>{Number(date.slice(-2))}</b></button>)}</div>
        {renderDays(selected)}{!selectedItems.length&&<p className="muted-paragraph">当天没有截止任务。</p>}
        {['未完成','已完成'].map((label,index)=>{
          const tasks=selectedItems.filter(({t})=>(t.status==='done')===(index===1))
          const closed=closedGroups.includes(label)
          return tasks.length>0&&<section key={label}>
            <button type="button" className="phone-group" aria-expanded={!closed} onClick={()=>setClosedGroups(toggle(closedGroups,label))}>{label}<small>{tasks.length} 项</small>{arrow(closed)}</button>
            {!closed&&rows(tasks,'day')}
          </section>
        })}
      </>}
      {sheet&&mobile&&<Modal title={sheet+' 的任务'} onClose={()=>setSheet('')}>{rows(selectedItems,'sheet')}</Modal>}
      {!mobile&&view==='week'&&<div className="calendar-grid week-grid">{weekDays.map(day=>{const date=localDateString(day);const dayItems=items.filter(item=>item.t.dueDate===date);return <div className={`calendar-cell ${date===today?'today':''} ${dragOverDate===date?'drag-over':''}`} key={date} data-date={date} data-calendar-date={date} onDragOver={e=>allowDrop(e,date)} onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node))setDragOverDate(null)}} onDrop={e=>dropOnDate(e,date)}><span className="calendar-day">{day.getMonth()+1}/{day.getDate()}</span>{renderDays(date)}{dayItems.map(item=><button key={item.t.id} className={`calendar-event ${item.t.status} ${pressedTaskId===item.t.id?'pressing':''}`} draggable data-task-id={item.t.id} data-project-id={item.p.id} onDragStart={e=>onTaskDragStart(e,item)} onDragEnd={onTaskDragEnd} onPointerDown={e=>startTouchDrag(e,item)} style={{...{'--event-ink':item.p.color||'#6d75df'},background:`${item.p.color||'#6d75df'}18`,borderLeft:`3px solid ${item.p.color||'#6d75df'}`,color:'var(--night-text,#4b5065)'}} onClick={()=>{if(suppressClickRef.current)return;onOpen(item.p,item.s,item.t)}} title={`${item.t.title}（拖动改期）`}><span className="calendar-event-title">{item.t.title}</span></button>)}</div>})}</div>}
      {!mobile&&view==='day'&&<div className="day-agenda"><h3>{selected} 的任务</h3>{renderDays(selected)}{selectedItems.length===0?<p className="muted-paragraph">当天没有截止任务。</p>:selectedItems.map(item=><div className="calendar-day-task" key={item.t.id}><TaskLine {...item} today={today} onOpen={()=>onOpen(item.p,item.s,item.t)}/><button type="button" className="text-btn calendar-reschedule-btn" onClick={()=>openReschedule(item)}>改期</button></div>)}</div>}
    </section>}
    {!mobile&&mode==='calendar'&&<section className="panel agenda-panel"><div className="panel-heading"><div><h3>有截止日期的任务</h3><p>按时间顺序排列</p></div></div>{items.slice(0,12).map(item=><TaskLine key={item.t.id} {...item} today={today} onOpen={()=>onOpen(item.p,item.s,item.t)}/>)}</section>}
    {touchDrag?.active&&<div className="calendar-drag-ghost" style={{left:touchDrag.x,top:touchDrag.y}} aria-hidden="true">{touchDrag.title}{dragOverDate?` · 改到 ${dragOverDate}`:''}</div>}
    {rescheduleError&&!reschedule&&<div className="calendar-drag-notice" role="status"><span>{rescheduleError}</span><button type="button" className="text-btn" onClick={()=>setRescheduleError('')}>知道了</button></div>}
    {reschedule&&<Modal title="调整任务截止日期" onClose={()=>{setReschedule(null);setRescheduleError('')}}><div className="form-stack"><p className="form-hint">{reschedule.p.title} · {reschedule.s.title} · {reschedule.t.title}</p><label>新的截止日期<input type="date" value={rescheduleDate} onChange={e=>setRescheduleDate(e.target.value)}/></label>{rescheduleError&&<div className="form-error" role="alert">{rescheduleError}</div>}<div className="modal-actions"><button type="button" className="secondary-btn" onClick={()=>{setReschedule(null);setRescheduleError('')}}>取消</button><button type="button" className="primary-btn" onClick={()=>applyReschedule(rescheduleDate)}>保存改期</button></div></div></Modal>}
  </>
}

function formatPercentValue(value: number | null): string {
  return value === null ? '—' : `${Math.round(value * 10) / 10}%`
}

function formatHoursValue(value: number): string {
  return `${formatHours(value)}h`
}

function formatCountValue(value: number): string {
  return String(value)
}

function shortPeriodLabel(period: StatsPeriod): string {
  return period.kind === 'month' ? period.label : period.start.slice(5)
}

function barPercent(value: number, max: number): number {
  return max > 0 ? Math.max(value > 0 ? 2 : 0, Math.min(100, value / max * 100)) : 0
}

function CompletionDonut({value}:{value:number|null}) {
  const radius=44
  const circumference=2*Math.PI*radius
  const percent=value===null?0:Math.max(0,Math.min(100,value))
  return <div className="stats-donut" role="img" aria-label={value===null?'周期完成率无数据':`周期完成率 ${formatPercentValue(value)}`}>
    <svg viewBox="0 0 120 120" aria-hidden="true">
      <circle className="stats-donut-track" cx="60" cy="60" r={radius}/>
      {value!==null&&<circle className="stats-donut-value" cx="60" cy="60" r={radius} strokeDasharray={circumference} strokeDashoffset={circumference*(1-percent/100)} transform="rotate(-90 60 60)"/>}
    </svg>
    <div className="stats-donut-center"><b>{formatPercentValue(value)}</b><small>周期完成率</small></div>
  </div>
}

function comparisonText(delta: MetricDelta, format: (value: number) => string, inProgress: boolean): string {
  if (inProgress) return `上期 ${delta.previous === null ? '—' : format(delta.previous)}`
  if (delta.absolute === null) return '—'
  if (delta.absolute === 0) return '持平'
  if (delta.unit === 'percentage-point') {
    const points = Math.round(delta.absolute * 10) / 10
    return `较上期 ${points > 0 ? '+' : ''}${points} 个百分点`
  }
  const absolute = Math.abs(delta.absolute)
  const sign = delta.absolute > 0 ? '+' : '-'
  const percentValue = delta.percent === null ? null : Math.round(delta.percent * 10) / 10
  const percent = percentValue === null ? '' : `（${percentValue > 0 ? '+' : ''}${percentValue}%）`
  return `较上期 ${sign}${format(absolute)}${percent}`
}

function hasPeriodData(metrics: { completedCount: number; dueCount: number; plannedHours: number; timerHours: number; focusHours: number }): boolean {
  return metrics.completedCount > 0 || metrics.dueCount > 0 || metrics.plannedHours > 0 || metrics.timerHours > 0 || metrics.focusHours > 0
}

function StatsTrendPanel({projects,timeEntries,focusSessions,today,overdue}:{projects:Project[];timeEntries:TimeEntry[];focusSessions:FocusSession[];today:string;overdue:number}) {
  const [periodKind,setPeriodKind]=useState<StatsPeriodKind>('week')
  const [periodAnchor,setPeriodAnchor]=useState(today)
  const period=useMemo(()=>periodFor(periodKind,periodAnchor,today),[periodKind,periodAnchor,today])
  const previous=useMemo(()=>previousPeriod(period,today),[period,today])
  const metrics=useMemo(()=>computePeriodMetrics(projects,timeEntries,focusSessions,period),[projects,timeEntries,focusSessions,period])
  const previousMetrics=useMemo(()=>computePeriodMetrics(projects,timeEntries,focusSessions,previous),[projects,timeEntries,focusSessions,previous])
  const comparison=useMemo(()=>comparePeriods(metrics,previousMetrics,period,previous),[metrics,previousMetrics,period,previous])
  const recent=useMemo(()=>recentPeriods(periodKind,period.start,6,today),[periodKind,period.start,today])
  const rows=useMemo(()=>recent.map(item=>({period:item,metrics:computePeriodMetrics(projects,timeEntries,focusSessions,item)})),[recent,projects,timeEntries,focusSessions])
  const canGoNext=nextPeriod(period,today).start<=today
  const switchKind=(kind:StatsPeriodKind)=>{setPeriodKind(kind);setPeriodAnchor(today)}
  const movePeriod=(delta:number)=>setPeriodAnchor(shiftAnchor(periodKind,period.start,delta))
  const hourMax=Math.max(metrics.plannedHours,metrics.timerHours,metrics.focusHours)
  const completedMax=Math.max(...rows.map(row=>row.metrics.completedCount),0)
  const hasTrendData=rows.some(row=>row.metrics.completedCount>0)
  const hours=[
    {label:'计划',value:metrics.plannedHours,className:'planned'},
    {label:'计时',value:metrics.timerHours,className:'timer'},
    {label:'专注',value:metrics.focusHours,className:'focus'},
  ]
  return <section className="stats-trend-panel" data-stats-trend>
    <div className="stats-trend-head">
      <div><h3>周期趋势</h3></div>
      <div className="stats-period-controls">
        <div className="segmented stats-period-kind">
          {(['week','month'] as const).map(kind=><button key={kind} type="button" className={periodKind===kind?'active':''} onClick={()=>switchKind(kind)}>{kind==='week'?'周':'月'}</button>)}
        </div>
        <button type="button" className="icon-btn stats-period-nav" onClick={()=>movePeriod(-1)} aria-label="上一周期"><ArrowLeft size={14}/></button>
        <b className="stats-period-label" title={period.label}>{period.label}</b>
        {period.isCurrent&&<span className="small-count">进行中</span>}
        <button type="button" className="icon-btn stats-period-nav" onClick={()=>movePeriod(1)} disabled={!canGoNext} aria-label="下一周期"><ArrowRight size={14}/></button>
        {!period.isCurrent&&<button type="button" className="text-btn" onClick={()=>setPeriodAnchor(today)}>回到当前</button>}
      </div>
    </div>
    <div className="panel stats-completion-card">
      <div className="stats-completion-side stats-completion-left">
        <div className="stats-completion-metric"><span>当前逾期</span><b className={overdue>0?'danger-number':''}>{overdue}</b></div>
      </div>
      <div className="stats-completion-ring">
        <CompletionDonut value={metrics.completionRate}/>
        <small>{comparisonText(comparison.metrics.completionRate,formatPercentValue,comparison.currentInProgress)}</small>
      </div>
      <div className="stats-completion-side stats-completion-right">
        <div className="stats-completion-metric"><span>本周期完成</span><b>{metrics.completionDenominator>0?`${metrics.completedCount}/${metrics.completionDenominator}`:'—'}</b><small>{comparisonText(comparison.metrics.completedCount,formatCountValue,comparison.currentInProgress)}</small></div>
      </div>
      <p className="stats-completion-note">分母 = 本周期完成任务 + 本周期到期未完成任务</p>
    </div>
    {!hasPeriodData(metrics)&&<p className="stats-trend-empty">本期暂无完成或工时记录。</p>}
    <div className="stats-viz-row">
      <div className="panel stats-viz-card">
        <div className="stats-viz-card-head"><h3>本周期工时构成</h3><small>实际 {formatHoursValue(metrics.actualHours)} · {comparisonText(comparison.metrics.actualHours,formatHoursValue,comparison.currentInProgress)}</small></div>
        <div className="stats-hour-list">
          {hours.map(item=><div className="stats-hour-row" key={item.label} data-hour-metric={item.label}>
            <span className="stats-hour-name">{item.label}</span>
            <div className="stats-hour-track"><div className={`stats-hour-fill ${item.className}`} style={{width:`${barPercent(item.value,hourMax)}%`}}/></div>
            <b className="stats-hour-value">{formatHoursValue(item.value)}</b>
          </div>)}
        </div>
      </div>
      <div className="panel stats-viz-card">
        <div className="stats-viz-card-head"><h3>最近 6 个周期</h3>{hasTrendData&&<small>最高 {completedMax} 项</small>}</div>
        {!hasTrendData&&hasPeriodData(metrics)&&<p className="stats-trend-empty">最近 6 个周期暂无完成记录。</p>}
        <div className="stats-trend-bars">
          {rows.map(row=><button type="button" key={`${row.period.kind}-${row.period.start}`} className={`stats-trend-bar ${row.period.start===period.start?'active':''} ${row.period.isCurrent?'current':''}`} onClick={()=>setPeriodAnchor(row.period.start)} title={`${row.period.label}：完成 ${row.metrics.completedCount} 项`} aria-label={`${row.period.label}，完成 ${row.metrics.completedCount} 项`} data-period-start={row.period.start}>
            <span className="stats-trend-bar-value">{row.metrics.completedCount}</span>
            <span className="stats-trend-bar-track"><span className="stats-trend-bar-fill" style={{height:`${barPercent(row.metrics.completedCount,completedMax)}%`}}/></span>
            <span className="stats-trend-bar-label">{shortPeriodLabel(row.period)}</span>
          </button>)}
        </div>
      </div>
    </div>
    <p className="stats-note">趋势由当前项目数据重建，不是历史快照；删除或重开任务、修改截止日期、清理计时/专注记录会改变历史结果。</p>
  </section>
}

interface StatsPageProps {
  projects: Project[]
  trendProjects: Project[]
  timeEntries: TimeEntry[]
  focusSessions: FocusSession[]
  overdueMarks: OverdueMark[]
  totals: { tasks: number; done: number }
  today: string
  reviewForm: ReviewForm
  setReviewForm: (form: ReviewForm) => void
  onSaveReview: () => void
  onAutoSummary: () => void
  onOpenHistory: () => void
}

export function StatsPage({projects,trendProjects,timeEntries,focusSessions,overdueMarks,totals,today,reviewForm,setReviewForm,onSaveReview,onAutoSummary,onOpenHistory}:StatsPageProps) {
  const pct=totals.tasks?Math.round(totals.done/totals.tasks*100):0
  const all=projects.flatMap(p=>p.stages.flatMap(s=>s.tasks.map(t=>({p,s,t}))))
  const weekPeriod=periodFor('week',today,today)
  const captured=trendProjects.flatMap(p=>p.stages.flatMap(s=>s.tasks.filter(t=>p.id===inboxId||t.capturedOn)))
  const weekCaptures=captured.filter(t=>t.capturedOn&&t.capturedOn>=weekPeriod.start&&t.capturedOn<=today)
  const interrupts=weekCaptures.filter(t=>t.interruptedOn)
  const inboxWeek=computePeriodMetrics([],timeEntries.filter(e=>e.projectId===inboxId),focusSessions.filter(e=>e.projectId===inboxId),weekPeriod)
  const totalWeek=computePeriodMetrics([],timeEntries,focusSessions,weekPeriod)
  const weekStartDate=weekPeriod.start
  const cumulativeDone=projects.reduce((sum,project)=>sum+doneCount(project),0)
  const currentOverdue=all.filter(item=>item.t.status!=='done'&&item.t.dueDate&&item.t.dueDate<today).length
  const cumulativeOverdue=countOverdueMarks(overdueMarks)
  const plannedHours=all.reduce((sum,item)=>sum+item.t.estimatedHours,0)
  const actualHours=all.reduce((sum,item)=>sum+(item.t.actualHours??0),0)
  const recent=all.filter(item=>item.t.completedAt).sort((a,b)=>(b.t.completedAt||'').localeCompare(a.t.completedAt||'')).slice(0,6)
  return <>
    <div className="page-heading"><div><div className="eyebrow">YOUR PROGRESS</div><h1>复盘统计</h1><p>回顾当前规划进度，填写本周复盘。</p></div><div className="page-actions"><button type="button" className="secondary-btn" onClick={onOpenHistory}>查看历史复盘</button></div></div>
    <div className="stats-grid"><div className="panel stat-large"><span>当前任务完成率</span><b>{pct}%</b><Progress value={pct}/><small>已完成 {totals.done} 项 / 共 {totals.tasks} 项 · 不含归档项目</small></div><div className="panel stat-large"><span>累计完成任务</span><b>{cumulativeDone}</b><small>当前状态为已完成 · 不含归档项目</small></div><div className="panel stat-large"><span>累计逾期任务</span><b className={cumulativeOverdue>0?'danger-number':''}>{cumulativeOverdue}</b><small>历史首次逾期 · 同一任务只计一次</small></div><div className="panel stat-large"><span>当前累计计划 / 实际耗时</span><b>{formatHours(plannedHours)} / {formatHours(actualHours)}<small> h</small></b><small>预计 {formatHours(plannedHours)}h · 实际 {formatHours(actualHours)}h（含手工、计时、专注）</small></div></div>
    <section className="panel stats-projects"><div className="panel-heading"><h3>本周临时事务</h3><span className="small-count">{weekPeriod.start} 至 {today}</span></div>
      <p className="criteria-box">新增 {weekCaptures.length} 项 · 其中已完成 {weekCaptures.filter(t=>t.status==='done').length} 项 · 紧急插入 {interrupts.length} 次 · 顺延 {interrupts.reduce((n,t)=>n+(t.shiftedTasks||0),0)} 项次</p>
      <p className="form-hint">临时任务计时与专注 {formatHours(inboxWeek.actualHours)} 小时 · 占本周已记录工时 {totalWeek.actualHours?Math.round(100*inboxWeek.actualHours/totalWeek.actualHours)+'%':'—'}。新增统计从启用记录起计算，保留已转入项目的任务，不含已删除任务。</p>
    </section>
    <StatsTrendPanel projects={trendProjects} timeEntries={timeEntries} focusSessions={focusSessions} today={today} overdue={currentOverdue}/>
    <section className="panel stats-projects"><div className="panel-heading"><div><h3>项目进度</h3><p>每个项目的当前完成情况</p></div></div>{projects.filter(p=>!p.isSystem).map(project=><div className="stat-project-row" key={project.id}><div><b>{project.title}</b><small>{doneCount(project)} / {allTasks(project).length} 个任务 · {projectStatusLabel[project.status]}</small></div><Progress value={progress(project)} color={project.color}/><strong>{progress(project)}%</strong></div>)}</section>
    {recent.length>0&&<section className="panel"><div className="panel-heading"><div><h3>最近完成任务</h3><p>按完成日期排列</p></div></div><div className="recent-list">{recent.map(item=><div key={item.t.id}><TaskToggle task={item.t}/><span><b>{item.t.title}</b><small>{item.p.title} · {item.t.completedAt}</small></span></div>)}</div></section>}
    <section className="panel review-panel"><div className="panel-heading"><div><h3>写本周复盘</h3><p>每次保存都会生成独立记录 · 复盘随项目数据同步</p></div><span className="muted-label">本周从 {weekStartDate} 开始</span></div><div className="review-form"><label>关联项目（可选）<Select value={reviewForm.projectId} onChange={e=>setReviewForm({...reviewForm,projectId:e.target.value})}><option value="">不关联具体项目</option>{projects.map(project=><option key={project.id} value={project.id}>{project.title}</option>)}</Select></label><label>本周完成了什么<textarea rows={2} value={reviewForm.done} onChange={e=>setReviewForm({...reviewForm,done:e.target.value})} placeholder="列出已经完成的关键任务"/></label><label>哪些任务没有完成<textarea rows={2} value={reviewForm.unfinished} onChange={e=>setReviewForm({...reviewForm,unfinished:e.target.value})} placeholder="列出未完成的任务"/></label><label>未完成的原因<textarea rows={2} value={reviewForm.reasons} onChange={e=>setReviewForm({...reviewForm,reasons:e.target.value})} placeholder="分析阻碍和原因"/></label><label>下周准备完成什么<textarea rows={2} value={reviewForm.next} onChange={e=>setReviewForm({...reviewForm,next:e.target.value})} placeholder="制定下周重点"/></label><div className="review-form-actions"><button className="primary-btn" onClick={onSaveReview}><Check size={15}/> {isMobileUi()?'保存':'保存本周复盘'}</button><button className="secondary-btn" onClick={onAutoSummary}>{isMobileUi()?'自动汇总':'自动汇总本周'}</button><button className="secondary-btn" onClick={onOpenHistory}>{isMobileUi()?'历史':'查看历史'}</button></div></div></section>
  </>
}

function weekStartFromInput(value:string) {
  const [year,week]=value.split('-W').map(Number)
  const jan4=new Date(year,0,4)
  const monday=new Date(year,0,4-((jan4.getDay()+6)%7)+(week-1)*7)
  return localDateString(monday)
}

export function ReviewHistoryPage({reviews,projects,onBack,onUpdateReview,onDeleteReview}:{reviews:Review[];projects:Project[];onBack:()=>void;onUpdateReview:(id:string,form:ReviewForm)=>void;onDeleteReview:(id:string)=>void}) {
  const [keyword,setKeyword]=useState('')
  const [reviewFilter,setReviewFilter]=useState('')
  const [weekFilter,setWeekFilter]=useState('')
  const [projectFilter,setProjectFilter]=useState('')
  const [exportNotice,setExportNotice]=useState('')
  const [editing,setEditing]=useState<Review|null>(null)
  const [form,setForm]=useState<ReviewForm>({done:'',unfinished:'',reasons:'',next:'',projectId:''})
  const projectOptions=[...new Map(reviews.filter(review=>review.projectId).map(review=>[review.projectId,review.projectTitle||projects.find(project=>project.id===review.projectId)?.title||'项目已删除'])).entries()]
  const hasFilters=Boolean(keyword.trim()||reviewFilter||weekFilter||projectFilter)
  const visibleReviews=hasFilters?reviews.filter(review=>{
    if(projectFilter==='__none__'&&review.projectId)return false
    if(projectFilter&&projectFilter!=='__none__'&&review.projectId!==projectFilter)return false
    if(weekFilter&&review.weekStart!==weekStartFromInput(weekFilter))return false
    if(keyword.trim()){
      const haystack=`${review.done} ${review.unfinished} ${review.reasons} ${review.next} ${review.projectTitle||''} ${projects.find(project=>project.id===review.projectId)?.title||''}`.toLowerCase()
      if(!haystack.includes(keyword.trim().toLowerCase()))return false
    }
    if(!reviewFilter)return true
    const [year,month]=reviewFilter.split('-').map(Number)
    const first=`${reviewFilter}-01`
    const last=new Date(year,month,0)
    const weekEnd=new Date(`${review.weekStart}T00:00:00`)
    weekEnd.setDate(weekEnd.getDate()+6)
    return review.weekStart<=`${year}-${String(month).padStart(2,'0')}-${String(last.getDate()).padStart(2,'0')}`&&localDateString(weekEnd)>=first
  }):reviews
  const openEdit=(review:Review)=>{setEditing(review);setForm({done:review.done,unfinished:review.unfinished,reasons:review.reasons,next:review.next,projectId:review.projectId||''})}
  return <>
    <div className="page-heading"><div><div className="eyebrow">REVIEW HISTORY</div><h1>复盘历史</h1><p>独立查看、筛选和编辑历史复盘记录。</p></div><div className="page-actions"><button type="button" className="secondary-btn" onClick={()=>{const ok=downloadJson({version:1,exportedAt:new Date().toISOString(),reviews:visibleReviews},`planflow-reviews-${localDateString()}.json`);setExportNotice(ok?'已导出当前筛选的复盘':'导出失败，请检查浏览器下载权限')}}>导出复盘</button><button type="button" className="secondary-btn" onClick={onBack}>去写本周复盘</button></div></div>
    {exportNotice&&<p className="form-hint" role="status">{exportNotice}</p>}
    <section className="panel review-history-panel"><div className="review-history-head"><div className="review-history-title-row"><h3>全部复盘 <span className="small-count">{reviews.length}</span></h3><span className="review-count">显示 {visibleReviews.length} 条</span></div><div className="review-filters"><label className="review-filter review-search"><Search size={14}/><input value={keyword} onChange={e=>setKeyword(e.target.value)} placeholder="搜索复盘内容" aria-label="搜索复盘内容"/></label><label className="review-filter review-project-filter">按项目<Select value={projectFilter} onChange={e=>setProjectFilter(e.target.value)}><option value="">全部项目</option><option value="__none__">未关联项目</option>{projectOptions.map(([id,title])=><option key={id} value={id}>{title}</option>)}</Select></label><label className="review-filter review-month-filter">按月份<input type="month" value={reviewFilter} onChange={e=>setReviewFilter(e.target.value)}/></label><label className="review-filter review-week-filter">按周<input type="week" value={weekFilter} onChange={e=>setWeekFilter(e.target.value)}/></label>{hasFilters&&<button className="text-btn review-clear" onClick={()=>{setKeyword('');setReviewFilter('');setWeekFilter('');setProjectFilter('')}}>清除筛选</button>}</div></div>{visibleReviews.length===0?<EmptyState icon={<Archive/>} title="没有匹配的复盘" desc="修改筛选条件，或先去填写一条复盘。"/>:<div className="review-history-list">{visibleReviews.map(review=><article key={review.id}><div className="review-history-title"><b>{review.weekStart} 起的一周{review.copiedFrom&&<span className="copied-badge">冲突副本</span>}{review.projectId&&<span className="review-project-badge">{projects.find(project=>project.id===review.projectId)?.title||review.projectTitle||'项目已删除'}</span>}</b><div className="review-actions"><button type="button" className="icon-btn tiny" onClick={()=>openEdit(review)} title="编辑复盘" aria-label="编辑复盘"><Pencil size={13}/></button><button type="button" className="icon-btn tiny" onClick={()=>onDeleteReview(review.id)} title="删除复盘" aria-label="删除复盘"><Trash2 size={13}/></button></div></div>{review.done&&<p><strong>完成：</strong>{review.done}</p>}{review.unfinished&&<p><strong>未完成：</strong>{review.unfinished}</p>}{review.reasons&&<p><strong>原因：</strong>{review.reasons}</p>}{review.next&&<p><strong>下周：</strong>{review.next}</p>}{review.updatedAt&&<small className="review-updated">更新于 {new Date(review.updatedAt).toLocaleString('zh-CN')}</small>}</article>)}</div>}</section>
    {editing&&<Modal title={`编辑复盘 · ${editing.weekStart}`} onClose={()=>setEditing(null)}><div className="form-stack"><div className="review-form"><label>关联项目（可选）<Select value={form.projectId} onChange={e=>setForm({...form,projectId:e.target.value})}><option value="">不关联具体项目</option>{projects.map(project=><option key={project.id} value={project.id}>{project.title}</option>)}{form.projectId&&!projects.some(project=>project.id===form.projectId)&&<option value={form.projectId}>{editing?.projectTitle||'项目已删除'}</option>}</Select></label><label>本周完成了什么<textarea rows={2} value={form.done} onChange={e=>setForm({...form,done:e.target.value})}/></label><label>哪些任务没有完成<textarea rows={2} value={form.unfinished} onChange={e=>setForm({...form,unfinished:e.target.value})}/></label><label>未完成的原因<textarea rows={2} value={form.reasons} onChange={e=>setForm({...form,reasons:e.target.value})}/></label><label>下周准备完成什么<textarea rows={2} value={form.next} onChange={e=>setForm({...form,next:e.target.value})}/></label></div><div className="modal-actions"><button type="button" className="secondary-btn" onClick={()=>setEditing(null)}>取消</button><button type="button" className="primary-btn" onClick={()=>{onUpdateReview(editing.id,form);setEditing(null)}}><Check size={15}/> 保存修改</button></div></div></Modal>}
  </>
}

function formatStorageTime(value: string | null): string {
  if (!value) return '不可用'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN')
}

const penChoices = {kai:'楷体', song:'宋体', hand:'手写体', system:'系统默认'}
function PenPreview() {
  const root = document.documentElement
  const [pen,setPen] = useState(() => root.dataset.pen || 'kai')
  return <fieldset className="pen-preview">
    <legend>手账标题字体</legend>
    <small>预览使用本机字体。若两行看起来相同，可能是系统用了同一种替代字体。</small>
    {Object.entries(penChoices).map(([key,label])=><label key={key}>
      <input type="radio" name="pen" checked={pen===key} onChange={()=>{
        setPen(key)
        root.dataset.pen=key
        try { localStorage.setItem('planflow-pen',key) } catch { /* Keep the current session. */ }
      }}/>
      {label}<span data-pen={key}>今日计划 · 早起读书</span>
    </label>)}
  </fieldset>
}

function ThemeSetting() {
  const [style, setStyle] = useState(() => document.documentElement.dataset.style || 'flow')
  const [mode, setMode] = useState(() => document.documentElement.dataset.preference || 'system')
  function choose(next: string) {
    setMode(next)
    window.dispatchEvent(new CustomEvent('planflow-theme', { detail: next }))
  }
  return <section className="panel theme-setting">
    <div><h3>外观</h3><small>主题偏好保存在此设备上</small></div>
    <div role="group" aria-label="界面风格">
      {Object.entries({ flow: '科技极简', sketch: '治愈手账' }).map(([value, label]) =>
        <button key={value} type="button" aria-pressed={style === value} onClick={() => {
          setStyle(value)
          window.dispatchEvent(new CustomEvent('planflow-style', { detail: value }))
        }}>{label}</button>)}
    </div>
    <div role="group" aria-label="主题模式">
      {Object.entries({ system: '跟随系统', light: '浅色', dark: '深色' }).map(([value, label]) =>
        <button key={value} type="button" aria-pressed={mode === value} onClick={() => choose(value)}>{label}</button>)}
    </div>
    {style==='sketch'&&<PenPreview/>}
  </section>
}

export function SettingsPage({userEmail,projects,cloudInfo,onOpenDataManagement,onLogin,onExport,onImport,onReset,webPush}:{userEmail:string|null;projects:Project[];cloudInfo:CloudInfo;onOpenDataManagement:()=>void;onLogin:()=>void;onExport:()=>void;onImport:(e:React.ChangeEvent<HTMLInputElement>)=>void;onReset:()=>void;webPush?:ReactNode}) {
  const dataStats = useMemo(() => analyzeProjects(projects), [projects])
  const [localStats, setLocalStats] = useState<LocalStorageStats | null>(null)
  const [estimate, setEstimate] = useState<StorageEstimateResult>({ status: 'loading', usage: null, quota: null })
  const refreshStorage = () => {
    setLocalStats(analyzeLocalStorage(getStorage()))
    setEstimate({ status: 'loading', usage: null, quota: null })
    void readStorageEstimate().then(setEstimate)
  }
  useEffect(() => {
    setLocalStats(analyzeLocalStorage(getStorage()))
    void readStorageEstimate().then(setEstimate)
  }, [])
  const cards = [
    { key: 'projects', label: '项目总数', value: dataStats.projects },
    { key: 'stages', label: '阶段', value: dataStats.stages },
    { key: 'tasks', label: '任务', value: dataStats.tasks },
    { key: 'subtasks', label: '执行清单项', value: dataStats.subtasks },
    { key: 'timeEntries', label: '计时记录', value: dataStats.timeEntries },
    { key: 'focusSessions', label: '专注记录', value: dataStats.focusSessions },
    { key: 'checkinTasks', label: '打卡任务', value: dataStats.checkinTasks },
    { key: 'checkinRecords', label: '打卡记录', value: dataStats.checkinRecords },
    { key: 'reviews', label: '复盘', value: dataStats.reviews },
    { key: 'templates', label: '模板', value: dataStats.templates },
    { key: 'archived', label: '归档项目', value: dataStats.archived },
  ]
  const levelHint = dataStats.level === 'danger'
    ? '高风险：已接近 Realtime 约 1 MB 上限，建议尽快归档或清理历史'
    : dataStats.level === 'warning'
      ? '警告：已超过 512 KB，请关注全量同步与本地副本体积'
      : dataStats.level === 'notice'
        ? '提醒：已超过 256 KB，仍在安全范围'
        : '正常：低于 256 KB'
  const percent = Math.min(100, dataStats.bytes / (1024 * 1024) * 100)
  return <>
    <div className="page-heading settings-heading"><div><div className="eyebrow">SETTINGS</div><h1>设置与数据</h1><p>管理账号、云端同步和数据备份。</p></div></div>
    <ThemeSetting/>
    <section className="panel settings-panel"><div className="panel-heading"><div><h3>数据与账号</h3><p>管理数据备份和云端同步</p></div></div><div className="setting-row"><div className="setting-icon"><Cloud size={18}/></div><div><b>云端同步</b><small>{userEmail?`当前账号：${userEmail}`:'当前使用本地模式。配置 Supabase 并登录后可开启多端同步。'}</small></div>{userEmail?null:<button type="button" className="secondary-btn small" onClick={onLogin}>登录账号</button>}</div><div className="setting-row"><div className="setting-icon"><Download size={18}/></div><div><b>导出数据备份</b><small>将项目、阶段、任务和执行记录导出为 JSON 文件。</small></div><button type="button" className="secondary-btn small" onClick={onExport}>导出 JSON</button></div><div className="setting-row"><div className="setting-icon"><Archive size={18}/></div><div><b>导入数据备份</b><small>从之前导出的 PlanFlow JSON 文件恢复数据。</small></div><label className="secondary-btn small file-button">选择文件<input type="file" accept="application/json,.json" onChange={onImport}/></label></div><div className="setting-row"><div className="setting-icon"><RefreshCw size={18}/></div><div><b>恢复示例数据</b><small>重新载入内置毕业设计和学习计划示例。当前修改将被覆盖。</small></div><button type="button" className="secondary-btn small" onClick={onReset}>恢复示例</button></div></section>
    {isMobileUi()&&<section className="panel settings-panel"><h3>返回行为诊断</h3>
      <label><input type="checkbox" defaultChecked={historyDebugEnabled()} onChange={e=>toggleTrace(e.target.checked)}/> 在此设备保留最近 150 条返回记录</label>
      <div className="page-actions"><button className="secondary-btn" onClick={()=>{
        const link=document.createElement('a')
        link.href=URL.createObjectURL(new Blob([traceText()],{type:'application/json'}))
        link.download='planflow-navigation.json';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000)
      }}>导出记录</button><button className="text-btn" onClick={clearTrace}>清除记录</button></div>
    </section>}
    {webPush&&<section className="panel settings-panel" data-settings="web-push"><div className="panel-heading"><div><h3>系统通知</h3><p>离开页面后仍能收到任务提醒</p></div></div>{webPush}</section>}
    <section className="panel settings-panel storage-panel" data-storage="panel">
      <div className="panel-heading"><div><h3><Database size={17}/> 数据与存储</h3><p>只读统计，不会修改、清理或上传任何数据。</p></div><button type="button" className="secondary-btn small" onClick={refreshStorage}><RefreshCw size={14}/> 刷新统计</button></div>

      <div className="setting-row storage-manage-row"><div className="setting-icon"><Database size={18}/></div><div><b>管理数据</b><small>归档、历史记录、数据副本和清理记录集中在独立页面。</small></div><button type="button" className="primary-btn small" onClick={onOpenDataManagement}>管理数据</button></div>

      <div className={`storage-size-banner ${dataStats.level}`} data-storage="size">
        <div className="storage-size-main"><span>JSONB 文档大小</span><b>{dataStats.ok?`${formatBytes(dataStats.bytes)} · ${formatInt(dataStats.bytes)} 字节`:'不可用'}</b><small>{dataStats.ok?levelHint:`JSON 序列化失败：${dataStats.error||'未知错误'}。原始数据未被修改。`}</small></div>
        <div className="storage-meter" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percent)}><i style={{width:`${percent}%`}}/></div>
        <span className={`storage-level ${dataStats.level}`} data-storage="level">{sizeLevelLabel(dataStats.level)}</span>
      </div>
      <p className="storage-thresholds">阈值：256 KB 提醒 · 512 KB 警告 · 900 KB 高风险（接近 Realtime 约 1 MB 上限）</p>
      <p className="storage-note">统计范围：全部非系统项目（含模板与归档）；系统 meta 记录单独计入计时、专注、打卡和复盘。</p>

      <div className="storage-cards">{cards.map(card=><div className="storage-card" key={card.key} data-stat={card.key}><span>{card.label}</span><b>{formatInt(card.value)}</b></div>)}</div>

      <div className="storage-top-grid">
        <div className="storage-subpanel"><h4>最大项目 Top 5</h4>{dataStats.largestProjects.length===0?<p className="storage-empty">没有项目数据。</p>:<div className="storage-list">{dataStats.largestProjects.map(item=><div className="storage-list-row" key={item.id}><b>{item.title}</b><small>{item.stages} 阶段 · {item.tasks} 任务{item.template?' · 模板':''}{item.archived?' · 归档':''}</small><span>{formatBytes(item.bytes)}</span></div>)}</div>}</div>
        <div className="storage-subpanel"><h4>最大任务 Top 5</h4>{dataStats.largestTasks.length===0?<p className="storage-empty">没有任务数据。</p>:<div className="storage-list">{dataStats.largestTasks.map(item=><div className="storage-list-row" key={item.id}><b>{item.title}</b><small>{item.projectTitle} · {item.stageTitle}</small><span>{formatBytes(item.bytes)}</span></div>)}</div>}</div>
      </div>

      <div className="storage-subpanel" data-storage="local">
        <div className="storage-subhead"><h4><HardDrive size={15}/> localStorage 逐项估算</h4>{localStats&&<span>{localStats.keyCount} 个 key · 合计 {formatBytes(localStats.totalBytes)}</span>}</div>
        {!localStats?<p className="storage-empty">统计中…</p>:!localStats.available?<p className="storage-unavailable">localStorage 不可用：{localStats.reason||'浏览器拒绝访问'}</p>:localStats.keys.length===0?<p className="storage-empty">当前没有可枚举的 localStorage key。</p>:<div className="storage-table-wrap"><table className="storage-key-table"><thead><tr><th>Key</th><th>类型</th><th>估算大小</th><th>标记</th></tr></thead><tbody>{[...localStats.keys].sort((a,b)=>b.bytes-a.bytes).map(item=><tr key={item.key}><td><code>{item.key}</code></td><td>{item.label}</td><td>{formatBytes(item.bytes)}</td><td>{item.duplicateGroup?<span className="storage-tag duplicate">疑似重复</span>:item.backup?<span className="storage-tag backup">备份</span>:item.fullCopy?<span className="storage-tag copy">全量副本</span>:<span className="storage-tag normal">普通</span>}</td></tr>)}</tbody></table></div>}
        {localStats?.available&&localStats.duplicateGroups.length>0&&<div className="storage-duplicates"><b>疑似重复内容</b>{localStats.duplicateGroups.map(group=><p key={group.fingerprint}><code>{group.keys.join('、')}</code> · {formatBytes(group.bytes)}</p>)}</div>}
        <p className="storage-note">按当前可枚举 key 的 UTF-8 字节逐项估算；浏览器配额计量方式不同，这里不是配额占用。</p>
      </div>

      <div className="storage-subpanel" data-storage="estimate">
        <h4>浏览器整体存储估算</h4>
        {estimate.status==='loading'?<p className="storage-empty">读取中…</p>:estimate.status==='unsupported'||estimate.status==='error'?<p className="storage-unavailable">不可用：{estimate.reason||'浏览器未提供估算值'}</p>:estimate.usage===null||estimate.quota===null?<p className="storage-unavailable">不可用：浏览器未返回数值。</p>:<div className="storage-estimate"><div><span>已用</span><b>{formatBytes(estimate.usage)}</b></div><div><span>配额</span><b>{formatBytes(estimate.quota)}</b></div><div><span>占用比例</span><b>{estimate.quota>0?`${((estimate.usage/estimate.quota)*100).toFixed(1)}%`:'—'}</b></div></div>}
        <p className="storage-note">来源：navigator.storage.estimate()。这是浏览器估算值，包含同源所有存储类型（IndexedDB、Cache 等），不等于 localStorage 精确占用。</p>
      </div>

      <div className="storage-subpanel" data-storage="cloud">
        <h4>云端同步状态</h4>
        <div className={`storage-cloud-grid ${cloudInfo.session ? '' : 'local-only'}`}>
          <div><span>账号</span><b>{userEmail||'本地模式'}</b></div>
          <div><span>云端版本</span><b data-cloud="version">{cloudInfo.session&&cloudInfo.version!==null?cloudInfo.version:'不可用'}</b></div>
          <div><span>待同步</span><b data-cloud="pending">{cloudInfo.session?(cloudInfo.pending?'是':'否'):'不可用'}</b></div>
          {cloudInfo.session&&<div><span>最近同步</span><b data-cloud="updated">{formatStorageTime(cloudInfo.updatedAt)}</b></div>}
        </div>
        <p className="storage-note">{cloudInfo.session?`同步状态：${cloudInfo.statusLabel} · 最近同步时间取最近一次云端确认快照的 updated_at。`:'本地模式不会上传数据；登录后开启云端同步。'}</p>
      </div>
    </section>
  </>
}

function TemplateMenu({builtIn,onPreview,onEdit,onDelete}:{builtIn:boolean;onPreview:()=>void;onEdit:()=>void;onDelete?:()=>void}) {
  const [open,setOpen] = useState(false)
  const menuPanel=useMenuDismiss(open,setOpen)
  useMobileBackLayer(open, () => setOpen(false))
  const choose = (action:()=>void) => { setOpen(false); action() }
  return <div className="menu-wrap template-menu-wrap"><button type="button" className="icon-btn tiny template-menu-btn" aria-label="模板操作" aria-expanded={open} onClick={e=>{e.stopPropagation();setOpen(value=>!value)}}><MoreHorizontal size={16}/></button>{open&&<div ref={menuPanel} className="mini-menu template-menu"><button type="button" onClick={()=>choose(onPreview)}><Eye size={14}/> 预览</button><button type="button" onClick={()=>choose(onEdit)}><Pencil size={14}/> {builtIn?'编辑副本':'编辑'}</button>{onDelete&&<button type="button" className="danger-option" onClick={()=>choose(onDelete)}><Trash2 size={14}/> 删除</button>}</div>}</div>
}

export function TemplatesPage({templates,builtIns,onNewTemplate,onApply,onEditTemplate,onEditCopy,onDelete,onBack}:{templates:Project[];builtIns:BuiltInTemplate[];onNewTemplate:()=>void;onApply:(project:Project)=>void;onEditTemplate:(template:Project)=>void;onEditCopy:(project:Project)=>void;onDelete:(id:string)=>void;onBack:()=>void}) {
  const [preview,setPreview] = useState<{project:Project;builtIn:boolean}|null>(null)
  return <>
    <div className="page-heading"><div><div className="eyebrow">START FASTER</div><h1>模板中心</h1><p>预览结构后直接应用，或复制一份结构并继续编辑；修改模板不会影响已创建项目。</p></div><div className="page-actions"><button type="button" className="secondary-btn template-back-btn" onClick={onBack}><FolderKanban size={15}/> 返回项目</button><button type="button" className="primary-btn" onClick={onNewTemplate}><Plus size={15}/> 新建模板</button></div></div>
    <section className="template-section"><div className="section-heading"><div><h2>内置模板</h2><p>先预览，再应用或编辑副本</p></div></div><div className="project-grid">{builtIns.map(item=><article className="project-card template-card" key={item.key}><div className="project-card-top"><TemplateThumb visual={item.visual} color={item.project.color}/><div className="template-card-meta"><span className="project-status">{item.project.stages.length} 阶段</span><TemplateMenu builtIn onPreview={()=>setPreview({project:item.project,builtIn:true})} onEdit={()=>onEditCopy(item.project)}/></div></div><div className="project-card-title">{item.title}</div><p>{item.description}</p><div className="template-meta">{item.project.stages.slice(0,4).map(stage=><span key={stage.id}>{stage.title} · {stage.tasks.length} 任务</span>)}</div><div className="template-actions"><button type="button" className="primary-btn small" onClick={()=>onApply(item.project)}><Plus size={14}/> 直接应用</button></div></article>)}</div></section>
    <section className="template-section"><div className="section-heading"><div><h2>我的模板</h2><p>预览、编辑或删除自己的模板</p></div><span className="small-count">{templates.length} 个</span></div>{templates.length===0?<EmptyState icon={<Layers/>} title="还没有自己的模板" desc="新建空白模板，或在项目页点击「保存为模板」。"/>:<div className="project-grid">{templates.map(template=><article className="project-card template-card" key={template.id}><div className="project-card-top"><TemplateThumb visual="custom" color={template.color}/><div className="template-card-meta"><span className="project-status">{template.stages.length} 阶段</span><TemplateMenu builtIn={false} onPreview={()=>setPreview({project:template,builtIn:false})} onEdit={()=>onEditTemplate(template)} onDelete={()=>onDelete(template.id)}/></div></div><div className="project-card-title">{template.title}</div><p>{template.description||'可复用的项目结构'}</p><div className="template-meta">{template.stages.slice(0,4).map(stage=><span key={stage.id}>{stage.title} · {stage.tasks.length} 任务</span>)}</div><div className="template-actions"><button type="button" className="primary-btn small" onClick={()=>onApply(template)}><Plus size={14}/> 使用模板</button></div></article>)}</div>}</section>
    {preview&&<Modal title={preview.builtIn?'预览内置模板':'预览模板'} onClose={()=>setPreview(null)}><div className="template-preview"><h3>{preview.project.title}</h3><p>{preview.project.description||'可复用的项目结构'}</p><div className="template-preview-stages">{preview.project.stages.map(stage=><section key={stage.id}><b>{stage.title}</b><span>{stage.tasks.length} 个任务</span>{stage.tasks.slice(0,8).map(task=><small key={task.id}>· {task.title}</small>)}{stage.tasks.length>8&&<small>… 还有 {stage.tasks.length-8} 个任务</small>}</section>)}</div><div className="template-preview-note">直接应用只读取模板并生成新的项目 ID；之后修改模板不会影响这个项目。</div><div className="modal-actions"><button type="button" className="secondary-btn" onClick={()=>setPreview(null)}>关闭</button><button type="button" className="secondary-btn" onClick={()=>{if(preview.builtIn)onEditCopy(preview.project);else onEditTemplate(preview.project);setPreview(null)}}><Pencil size={14}/> {preview.builtIn?'编辑副本':'编辑模板'}</button><button type="button" className="primary-btn" onClick={()=>{onApply(preview.project);setPreview(null)}}><Plus size={14}/> 使用模板</button></div></div></Modal>}
  </>
}

export function TemplateEditorPage({template,draftMode,expandedStages,onBack,onSaveDraft,onEditInfo,onApply,onAddStage,onToggleStage,onEditStage,onDeleteStage,onMoveStage,onReorderStage,onReorderTask,onMoveTask,onToggleStageDone,onAddTask,onOpenTask,onEditTask,onDeleteTask,onTaskStatus,onToggleTaskStatus}:{template:Project;expandedStages:string[];onBack:()=>void;onEditInfo:()=>void;onApply:()=>void;onAddStage:()=>void;onToggleStage:(stageId:string)=>void;onEditStage:(stage:Stage)=>void;onDeleteStage:(stageId:string)=>void;onMoveStage:(stageId:string,direction:-1|1)=>void;onReorderStage:(draggedId:string,targetId:string,after:boolean)=>void;onReorderTask:(stageId:string,draggedId:string,targetId:string,after:boolean)=>void;onMoveTask:(stageId:string,taskId:string,direction:-1|1)=>void;onToggleStageDone:(stage:Stage)=>void;onAddTask:(stageId:string)=>void;onOpenTask:(stageId:string,taskId:string)=>void;onEditTask:(stage:Stage,task:Task)=>void;onDeleteTask:(stage:Stage,task:Task)=>void;onTaskStatus:(stage:Stage,task:Task,status:Status)=>void;onToggleTaskStatus:(stage:Stage,task:Task)=>void;draftMode:boolean;onSaveDraft:()=>void}) {
  return <>
    <div className="page-heading"><div><div className="eyebrow">TEMPLATE EDITOR</div><h1>{template.title}</h1><p>{draftMode?'内置模板编辑副本：只有点击“保存到我的模板”且内容发生变化，才会创建模板。':'编辑模板结构；这里不会修改任何已创建项目。'}</p></div><div className="page-actions"><button type="button" className="secondary-btn" onClick={onBack}>{draftMode?'放弃副本':'返回模板中心'}</button><button type="button" className="secondary-btn" onClick={onEditInfo}><Pencil size={14}/> 编辑信息</button>{draftMode?<button type="button" className="primary-btn" onClick={onSaveDraft}><Check size={14}/> 保存到我的模板</button>:<button type="button" className="primary-btn" onClick={onApply}><Plus size={14}/> 使用模板</button>}</div></div>
    <div className="template-editor-meta"><span className="template-color-dot" style={{background:template.color}}/><span>{template.stages.length} 个阶段</span><span>{template.stages.reduce((sum,stage)=>sum+stage.tasks.length,0)} 个任务</span></div>
    <div className="section-heading stage-heading"><div><h2>模板结构</h2><p>添加阶段和任务，修改会保存到模板本身</p></div><button type="button" className="primary-btn small" onClick={onAddStage}><Plus size={14}/> 添加阶段</button></div>
    {template.stages.length===0?<EmptyState icon={<Layers/>} title="模板还没有阶段" desc="添加阶段和任务后再应用到项目。" action={<button className="primary-btn" onClick={onAddStage}>添加阶段</button>}/>:<div className="stage-list">{template.stages.map((stage,index)=><StageBlock key={stage.id} stage={stage} index={index} project={template} expanded={expandedStages.includes(stage.id)} onToggle={()=>onToggleStage(stage.id)} onAddTask={()=>onAddTask(stage.id)} onEditStage={()=>onEditStage(stage)} onDeleteStage={()=>onDeleteStage(stage.id)} onMoveStage={direction=>onMoveStage(stage.id,direction)} onReorderStage={(draggedId,targetId,after)=>onReorderStage(draggedId,targetId,after)} onReorderTask={(draggedId,targetId,after)=>onReorderTask(stage.id,draggedId,targetId,after)} onMoveTask={(taskId,direction)=>onMoveTask(stage.id,taskId,direction)} onToggleDone={()=>onToggleStageDone(stage)} onOpenTask={task=>onOpenTask(stage.id,task.id)} onEditTask={task=>onEditTask(stage,task)} onDeleteTask={task=>onDeleteTask(stage,task)} onToggleStatus={(task)=>onToggleTaskStatus(stage,task)}/>)}</div>}
  </>
}
