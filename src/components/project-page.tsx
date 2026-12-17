import { TaskToggle } from './taskToggle'
import { useMenuDismiss } from '../lib/useMenuDismiss'
import { useEffect, useRef, useState } from 'react'
import { Archive, ArchiveRestore, ArrowLeft, Bookmark, Copy, Flag, FolderKanban, MoreHorizontal, Pencil, Pin, PinOff, Plus, Tag, Trash2, Zap } from 'lucide-react'
import type { Priority, Project, ProjectStatus, Stage, Status, Task } from '../types'
import { allTasks, doneCount, fmt, priorityLabel, progress, projectStatusLabel, statusLabel } from '../lib/plan'
import { EmptyState, Progress, Select } from './common'
import { StageBlock } from './project'
import { ProjectGantt } from './gantt'
import { isMobileUi } from '../lib/mobileUi'
import { useMobileBackLayer } from '../lib/mobileBackGuard'

export type ProjectView = 'list' | 'kanban' | 'timeline'
export type TaskFilter = { status: 'all' | Status; priority: 'all' | Priority; tag: string }

export function ProjectPage({activeProject,workProjects,displayStages,filteredActiveTasks,projectView,taskFilter,expandedStages,today,onNewProject,onBack,onEditProject,onAddStage,onPin,onStatusChange,onSaveTemplate,onDuplicate,onDeleteProject,onArchiveProject,onViewChange,onFilterChange,onToggleStage,onEditStage,onDeleteStage,onMoveStage,onReorderStage,onReorderTask,onMoveTask,onToggleStageDone,onAddTask,onOpenTask,onEditTask,onDeleteTask,onTaskStatus,onToggleTaskStatus,onSelectProject}:{activeProject:Project|null;workProjects:Project[];displayStages:Stage[];filteredActiveTasks:{stage:Stage;task:Task}[];projectView:ProjectView;taskFilter:TaskFilter;expandedStages:string[];onNewProject:()=>void;onBack:()=>void;onEditProject:(project:Project)=>void;onAddStage:()=>void;onPin:(id:string)=>void;onStatusChange:(status:ProjectStatus)=>void;onSaveTemplate:(project:Project)=>void;onDuplicate:(project:Project)=>void;onDeleteProject:(project:Project)=>void;onArchiveProject:(project:Project)=>void;onViewChange:(view:ProjectView)=>void;onFilterChange:(filter:TaskFilter)=>void;onToggleStage:(stageId:string)=>void;onEditStage:(stage:Stage)=>void;onDeleteStage:(stageId:string)=>void;onMoveStage:(stageId:string,direction:-1|1)=>void;onReorderStage:(draggedId:string,targetId:string,after:boolean)=>void;onReorderTask:(stageId:string,draggedId:string,targetId:string,after:boolean)=>void;onMoveTask:(stageId:string,taskId:string,direction:-1|1)=>void;onToggleStageDone:(stage:Stage)=>void;onAddTask:(stageId:string)=>void;onOpenTask:(stageId:string,taskId:string)=>void;onEditTask:(stage:Stage,task:Task)=>void;onDeleteTask:(stage:Stage,task:Task)=>void;onTaskStatus:(stage:Stage,task:Task,status:Status)=>void;onToggleTaskStatus:(stage:Stage,task:Task)=>void;onSelectProject:(id:string)=>void;today:string}) {
  const mobileUi=isMobileUi()
  const [mobileDrag,setMobileDrag]=useState<{x:number;y:number;taskId:string;title:string}|null>(null)
  const [mobileDrop,setMobileDrop]=useState<{status:Status;taskId:string;after:boolean}|null>(null)
  const [boardNotice,setBoardNotice]=useState('')
  const mobileCleanupRef=useRef<(()=>void)|null>(null)
  const mobileDropRef=useRef<{status:Status;taskId:string;after:boolean}|null>(null)
  const suppressClickRef=useRef(false)

  const startMobileDrag=(event:React.PointerEvent,stage:Stage,task:Task)=>{
    if(event.pointerType==='mouse'||!isMobileUi())return
    mobileCleanupRef.current?.()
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
      window.removeEventListener('keydown',onKey)
      window.removeEventListener('touchmove',preventScroll)
      document.body.classList.remove('kanban-pointer-dragging')
      setMobileDrag(null);setMobileDrop(null);mobileDropRef.current=null
      if(mobileCleanupRef.current===cleanup)mobileCleanupRef.current=null
    }
    const activate=()=>{
      if(cancelled)return
      active=true
      setBoardNotice('')
      document.body.classList.add('kanban-pointer-dragging')
      window.addEventListener('touchmove',preventScroll,{passive:false})
      setMobileDrag({x:startX,y:startY,taskId:task.id,title:task.title})
      if(navigator.vibrate)navigator.vibrate(8)
    }
    const move=(moveEvent:PointerEvent)=>{
      if(cancelled||moveEvent.pointerId!==pointerId)return
      if(!active){
        if(Math.abs(moveEvent.clientX-startX)>8||Math.abs(moveEvent.clientY-startY)>8){cancelled=true;cleanup()}
        return
      }
      moveEvent.preventDefault()
      const margin=64
      if(moveEvent.clientY<margin)window.scrollBy(0,-10)
      else if(moveEvent.clientY>window.innerHeight-margin)window.scrollBy(0,10)
      const element=document.elementFromPoint(moveEvent.clientX,moveEvent.clientY)
      const column=element?.closest<HTMLElement>('[data-kanban-status]')
      const card=element?.closest<HTMLElement>('[data-kanban-task-id]')
      const status=column?.dataset.kanbanStatus as Status|undefined
      let target:{status:Status;taskId:string;after:boolean}|null=null
      if(status&&card){
        const rect=card.getBoundingClientRect()
        target={status,taskId:card.dataset.kanbanTaskId||'',after:moveEvent.clientY>rect.top+rect.height/2}
      }else if(status){
        target={status,taskId:'',after:false}
      }
      mobileDropRef.current=target
      setMobileDrop(target)
      setMobileDrag({x:moveEvent.clientX,y:moveEvent.clientY,taskId:task.id,title:task.title})
    }
    const up=(upEvent:PointerEvent)=>{
      if(upEvent.pointerId!==pointerId)return
      if(active){
        suppressClickRef.current=true
        window.setTimeout(()=>{suppressClickRef.current=false},350)
        const target=mobileDropRef.current
        if(!target){
          setBoardNotice('已拖出看板，本次操作未保存')
        }else if(target.status!==task.status){
          onTaskStatus(stage,task,target.status)
        }else if(target.taskId&&target.taskId!==task.id){
          const targetCard=document.querySelector<HTMLElement>('[data-kanban-task-id="'+target.taskId+'"]')
          const targetStageId=targetCard?.dataset.kanbanStageId
          if(targetStageId===stage.id)onReorderTask(stage.id,task.id,target.taskId,target.after)
          else setBoardNotice('同一列内暂不支持跨阶段排序')
        }
      }
      cancelled=true
      cleanup()
    }
    const cancel=(cancelEvent:PointerEvent)=>{
      if(cancelEvent.pointerId!==pointerId)return
      if(active)setBoardNotice('已取消本次拖动')
      cancelled=true
      cleanup()
    }
    const onKey=(keyEvent:KeyboardEvent)=>{
      if(keyEvent.key!=='Escape')return
      if(active)setBoardNotice('已取消本次拖动')
      cancelled=true
      cleanup()
    }
    mobileCleanupRef.current=cleanup
    timer=window.setTimeout(activate,260)
    window.addEventListener('pointermove',move,{passive:false})
    window.addEventListener('pointerup',up)
    window.addEventListener('pointercancel',cancel)
    window.addEventListener('keydown',onKey)
  }
  useEffect(()=>()=>{mobileCleanupRef.current?.()},[])
  return <>
    {!activeProject ? <EmptyState icon={<FolderKanban/>} title="还没有项目" desc="创建一个项目，把大目标拆成可以执行的小步骤。" action={<button className="primary-btn" onClick={onNewProject}><Plus size={16}/> 新建项目</button>}/> : <>
      <div className="project-page-title"><button className="back-link" onClick={onBack}><ArrowLeft size={16}/> 项目</button><div className="project-title-row"><div><div className="eyebrow">{activeProject.category} · 项目详情{activeProject.isDemo&&<span className="demo-badge">示例项目</span>}</div><h1>{activeProject.title}</h1><p>{activeProject.description}</p></div><div className="title-actions"><label className="project-switch-label"><span>切换项目</span><Select value={activeProject.id} onChange={e=>onSelectProject(e.target.value)}><option value={activeProject.id}>{activeProject.title}</option>{[...workProjects].filter(project=>project.id!==activeProject.id).sort((a,b)=>Number(Boolean(b.pinned))-Number(Boolean(a.pinned))).map(project=><option key={project.id} value={project.id}>{project.pinned?'★ ':''}{project.title}{project.status==='archived'?'（已归档）':''}</option>)}</Select></label><button className="secondary-btn project-edit-btn" onClick={()=>onEditProject(activeProject)}><Pencil size={15}/> 编辑项目</button><button className="primary-btn project-add-stage-btn" onClick={onAddStage}><Plus size={16}/> 添加阶段</button><ProjectActionsMenu onEdit={()=>onEditProject(activeProject)} pinned={Boolean(activeProject.pinned)} archived={activeProject.status==='archived'} onPin={()=>onPin(activeProject.id)} onCopy={()=>onDuplicate(activeProject)} onTemplate={()=>onSaveTemplate(activeProject)} onArchive={()=>onArchiveProject(activeProject)} onDelete={()=>onDeleteProject(activeProject)}/></div></div></div>
      <div className="project-overview panel" style={{borderLeftColor:activeProject.color,background:`linear-gradient(135deg, ${activeProject.color}10, #fff 58%)`}}><div className="overview-main"><div className="overview-top"><div><div className="project-status-row"><span className={`project-status ${activeProject.status}`}>{projectStatusLabel[activeProject.status]}</span>{activeProject.pinned&&<span className="pin-label"><Pin size={12}/> 已置顶</span>}</div><span className="muted-label">项目整体进度</span><div className="big-progress">{progress(activeProject)}<small>%</small></div></div><div className="overview-dates"><div><span>开始日期</span><b>{fmt(activeProject.startDate)}</b></div><div><span>预计完成</span><b>{fmt(activeProject.endDate)}</b></div></div></div><Progress value={progress(activeProject)} color={activeProject.color}/><div className="progress-foot"><span>{doneCount(activeProject)} / {allTasks(activeProject).length} 个任务已完成</span><span>{activeProject.stages.filter(stage=>stage.tasks.length>0&&stage.tasks.every(task=>task.status==='done')).length} / {activeProject.stages.length} 个阶段完成</span></div></div><div className="overview-next"><div className="next-icon"><Zap size={19}/></div><span>当前项目</span><b>{activeProject.stages.find(stage=>stage.tasks.some(task=>task.status==='doing'))?.title||'准备开始'}</b><small>下一任务：{allTasks(activeProject).find(task=>task.status!=='done')?.title||'全部完成'}</small></div></div>
      {activeProject.notes&&<section className="panel project-notes"><div className="panel-heading"><div><h3>项目备注</h3><p>记录关键背景和约束</p></div></div><p>{activeProject.notes}</p></section>}
      <div className="view-toolbar"><div className="segmented">{[['list','列表'],['kanban','看板'],['timeline','时间轴']].map(([value,label])=><button key={value} className={projectView===value?'active':''} onClick={()=>onViewChange(value as ProjectView)}>{label}</button>)}</div><div className="task-filters"><Select value={taskFilter.status} onChange={e=>onFilterChange({...taskFilter,status:e.target.value as TaskFilter['status']})} aria-label="按状态筛选"><option value="all">全部状态</option><option value="todo">待开始</option><option value="doing">进行中</option><option value="paused">已暂停</option><option value="done">已完成</option></Select><Select value={taskFilter.priority} onChange={e=>onFilterChange({...taskFilter,priority:e.target.value as TaskFilter['priority']})} aria-label="按优先级筛选"><option value="all">全部优先级</option><option value="high">高优先级</option><option value="medium">中优先级</option><option value="low">低优先级</option></Select><label className="tag-filter"><Tag size={14}/><input value={taskFilter.tag} onChange={e=>onFilterChange({...taskFilter,tag:e.target.value})} placeholder="标签筛选"/></label></div><div className="toolbar-actions"><button className="secondary-btn small" onClick={()=>onSaveTemplate(activeProject)}><Bookmark size={14}/> 存为模板</button><Select className="status-select" value={activeProject.status} onChange={e=>onStatusChange(e.target.value as ProjectStatus)} aria-label="项目状态">{(['todo','active','paused','done','archived'] as ProjectStatus[]).map(status=><option key={status} value={status}>{projectStatusLabel[status]}</option>)}</Select></div></div>
      {projectView==='list'&&<>
        <div className="section-heading stage-heading"><div><h2>项目路线图</h2><p>按阶段拆解目标，逐步推进</p></div><span className="muted-label">{activeProject.stages.length} 个阶段</span></div>
        <div className="stage-list">{(mobileUi?activeProject.stages:displayStages).map((stage,index)=><StageBlock key={stage.id} stage={stage} index={index} project={activeProject} expanded={expandedStages.includes(stage.id)} onToggle={()=>onToggleStage(stage.id)} onAddTask={()=>onAddTask(stage.id)} onEditStage={()=>onEditStage(stage)} onDeleteStage={()=>onDeleteStage(stage.id)} onMoveStage={direction=>onMoveStage(stage.id,direction)} onReorderStage={(draggedId,targetId,after)=>onReorderStage(draggedId,targetId,after)} onReorderTask={(draggedId,targetId,after)=>onReorderTask(stage.id,draggedId,targetId,after)} onMoveTask={(taskId,direction)=>onMoveTask(stage.id,taskId,direction)} onToggleDone={()=>onToggleStageDone(stage)} onOpenTask={task=>onOpenTask(stage.id,task.id)} onEditTask={task=>onEditTask(stage,task)} onDeleteTask={task=>onDeleteTask(stage,task)} onToggleStatus={(task)=>onToggleTaskStatus(stage,task)}/>)}</div><button className="phone-stage" onClick={onAddStage}><Plus size={14}/> 添加阶段</button>
      </>}
      {projectView==='kanban'&&<div className="kanban-board">{(['todo','doing','done','paused'] as Status[]).map(status=><section className={`kanban-column ${mobileDrop?.status===status?'drag-over':''}`} key={status} data-kanban-status={status} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();const raw=e.dataTransfer.getData('text/plain');if(!raw)return;try{const {stageId,taskId}=JSON.parse(raw) as {stageId:string;taskId:string};const entry=filteredActiveTasks.find(item=>item.stage.id===stageId&&item.task.id===taskId);if(entry&&entry.task.status!==status)onTaskStatus(entry.stage,entry.task,status)}catch{/* ignore invalid drop data */}}}><h3><span className={`status-dot ${status}`}/>{statusLabel[status]}<small>{filteredActiveTasks.filter(item=>item.task.status===status).length}</small></h3>{filteredActiveTasks.filter(item=>item.task.status===status).map(({stage,task})=><div className={`kanban-card ${mobileDrag?.taskId===task.id?'dragging':''} ${mobileDrop?.taskId===task.id&&mobileDrag?.taskId!==task.id?(mobileDrop.after?'drop-after':'drop-before'):''}`} key={task.id} draggable={!mobileUi} data-kanban-task-id={task.id} data-kanban-stage-id={stage.id} onDragStart={e=>e.dataTransfer.setData('text/plain',JSON.stringify({stageId:stage.id,taskId:task.id}))} onPointerDown={e=>startMobileDrag(e,stage,task)} onClick={()=>{if(suppressClickRef.current)return;onOpenTask(stage.id,task.id)}} role="button" tabIndex={0} onKeyDown={e=>e.key==='Enter'&&onOpenTask(stage.id,task.id)}><div className="live-task-pair"><TaskToggle task={task}/><b>{task.title}</b></div><span>{stage.title}</span><div><span className={`priority-label ${task.priority}`}><Flag size={11}/>{priorityLabel[task.priority]}</span>{task.dueDate&&<small>{fmt(task.dueDate)}</small>}</div>{task.tags&&task.tags.length>0&&<div className="tag-row">{task.tags.map(tag=><span key={tag}><Tag size={10}/>{tag}</span>)}</div>}</div>)}</section>)}</div>}
      {mobileDrag&&<div className="kanban-drag-ghost" style={{left:mobileDrag.x,top:mobileDrag.y}} aria-hidden="true">{mobileDrag.title}</div>}
      {boardNotice&&<div className="kanban-drag-notice" role="status"><span>{boardNotice}</span><button type="button" className="text-btn" onClick={()=>setBoardNotice('')}>知道了</button></div>}
      {projectView==='timeline'&&<ProjectGantt project={activeProject} today={today} onOpenTask={(stage,task)=>onOpenTask(stage.id,task.id)}/>}
    </>}
    <div className="all-projects-strip"><div className="section-heading"><div><h2>切换项目</h2><p>置顶项目排在前面</p></div></div><div className="project-switcher">{[...workProjects].sort((a,b)=>Number(Boolean(b.pinned))-Number(Boolean(a.pinned))).map(project=><button key={project.id} className={`switch-chip ${activeProject?.id===project.id?'active':''} ${project.status==='archived'?'archived':''}`} onClick={()=>onSelectProject(project.id)}><span style={{background:project.color}}/>{project.pinned&&<Pin size={11}/>}{project.title}{project.status==='archived'&&<small>已归档</small>}</button>)}</div></div>
  </>
}


function ProjectActionsMenu({onEdit,pinned,archived,onPin,onCopy,onTemplate,onArchive,onDelete}:{onEdit:()=>void;pinned:boolean;archived:boolean;onPin:()=>void;onCopy:()=>void;onTemplate:()=>void;onArchive:()=>void;onDelete:()=>void}) {
  const [open,setOpen]=useState(false)
  const menuPanel=useMenuDismiss(open,setOpen)
  useMobileBackLayer(open, ()=>setOpen(false))
  const choose=(action:()=>void)=>{setOpen(false);action()}
  return <div className="menu-wrap project-more-menu"><button type="button" className="icon-btn project-more-btn" onClick={()=>setOpen(value=>!value)} title="更多项目操作" aria-label="更多项目操作" aria-expanded={open}><MoreHorizontal size={18}/></button>{open&&<div ref={menuPanel} className="mini-menu project-menu"><button className="phone-edit" onClick={()=>choose(onEdit)}><Pencil size={14}/> 编辑项目</button><button onClick={()=>choose(onPin)}>{pinned?<PinOff size={14}/>:<Pin size={14}/>} {pinned?'取消置顶':'置顶项目'}</button><button onClick={()=>choose(onCopy)}><Copy size={14}/> 复制项目</button><button onClick={()=>choose(onTemplate)}><Bookmark size={14}/> 保存为模板</button><button onClick={()=>choose(onArchive)}>{archived?<ArchiveRestore size={14}/>:<Archive size={14}/>} {archived?'恢复归档':'归档项目'}</button><button className="danger-option" onClick={()=>choose(onDelete)}><Trash2 size={14}/> 删除项目</button></div>}</div>
}
