import { useMenuDismiss } from '../lib/useMenuDismiss'
import { useState, type CSSProperties } from 'react'
import type { ProjectStatus, Project, Stage, Status, Task } from '../types'
import {
  Archive, ArchiveRestore, CalendarDays, Check, CheckCircle2, ChevronDown, ChevronRight, ChevronUp,
  Clock, Copy, FolderKanban, GripVertical, ListTodo, Minus, MoreHorizontal, Pencil, Pin, PinOff, Pause, Plus, RefreshCw, Tag, Trash2,
} from 'lucide-react'
import { localDateString } from '../date'
import {
  allTasks, doneCount, fmt, projectStatusLabel, progress, stageProgress, statusLabel, taskTimeError,
} from '../lib/plan'
import { ConfirmDialog, Modal, Progress, Select } from './common'
import { countSubtasks, taskBoxState } from '../lib/checklist'
import { formatHours } from '../lib/actualHours'
import { projectDateError, stageDateError } from '../lib/validation'
import { useMobileFormGuard } from '../lib/mobileDirtyForm'
import { useMobileBackLayer } from '../lib/mobileBackGuard'

export function ProjectCard({project,onClick,onDuplicate,onPin,onEdit,onDelete,onArchive}:{project:Project;onClick:()=>void;onDuplicate:()=>void;onPin?:()=>void;onEdit?:()=>void;onDelete?:()=>void;onArchive?:()=>void}) {
  const [menu,setMenu]=useState(false)
  const menuPanel=useMenuDismiss(menu,setMenu)
  useMobileBackLayer(menu, () => setMenu(false))
  return <div className="project-card" style={{borderTopColor:project.color,'--project-tone':project.color} as CSSProperties} onClick={onClick} role="button" tabIndex={0} onKeyDown={e=>e.key==='Enter'&&onClick()}>
    <div className="project-card-top"><div className="project-symbol" data-category={project.category} style={{background:`${project.color}18`,color:project.color}}><FolderKanban size={19}/></div><div className="project-card-actions">{onPin&&<button type="button" className={`icon-btn tiny ${project.pinned?'pinned':''}`} onClick={e=>{e.stopPropagation();onPin()}} title={project.pinned?'取消置顶':'置顶项目'} aria-label={project.pinned?'取消置顶':'置顶项目'}>{project.pinned?<PinOff size={15}/>:<Pin size={15}/>}</button>}<div className="menu-wrap" onClick={e=>e.stopPropagation()}><button type="button" className="icon-btn tiny" onClick={()=>setMenu(value=>!value)} title="项目操作" aria-label="项目操作" aria-expanded={menu}><MoreHorizontal size={18}/></button>{menu&&<div ref={menuPanel} className="mini-menu project-menu"><button onClick={()=>{onClick();setMenu(false)}}><FolderKanban size={14}/> 打开项目</button>{onEdit&&<button onClick={()=>{onEdit();setMenu(false)}}><Pencil size={14}/> 编辑项目</button>}<button onClick={()=>{onDuplicate();setMenu(false)}}><Copy size={14}/> 复制项目</button>{onPin&&<button onClick={()=>{onPin();setMenu(false)}}>{project.pinned?<PinOff size={14}/>:<Pin size={14}/>} {project.pinned?'取消置顶':'置顶项目'}</button>}{onArchive&&<button onClick={()=>{onArchive();setMenu(false)}}>{project.status==='archived'?<ArchiveRestore size={14}/>:<Archive size={14}/>} {project.status==='archived'?'恢复归档':'归档项目'}</button>}{onDelete&&<button className="danger-option" onClick={()=>{onDelete();setMenu(false)}}><Trash2 size={14}/> 删除项目</button>}</div>}</div></div></div>
    <div className="project-card-title">{project.title}{project.isDemo&&<span className="demo-badge">示例</span>}{project.pinned&&<Pin size={12} className="card-pin"/>}</div>
    <p>{project.description}</p>
    <div className="project-card-meta"><span className={`project-status ${project.status}`}>{projectStatusLabel[project.status]}</span><span>{project.category}</span></div>
    <div className="project-card-progress"><div><span>完成进度</span><b>{progress(project)}%</b></div><Progress value={progress(project)} color={project.color}/></div>
    <div className="project-card-foot"><span><CheckCircle2 size={14}/>{doneCount(project)}/{allTasks(project).length} 任务</span><span><CalendarDays size={14}/>{fmt(project.endDate)}</span></div>
  </div>
}

export function StageBlock({stage,index,project,expanded,onToggle,onAddTask,onEditStage,onDeleteStage,onMoveStage,onReorderStage,onReorderTask,onMoveTask,onToggleDone,onOpenTask,onEditTask,onDeleteTask,onToggleStatus}:{stage:Stage;index:number;project:Project;expanded:boolean;onToggle:()=>void;onAddTask:()=>void;onEditStage:()=>void;onDeleteStage:()=>void;onMoveStage:(direction:-1|1)=>void;onReorderStage:(draggedId:string,targetId:string,after:boolean)=>void;onReorderTask:(draggedTaskId:string,targetTaskId:string,after:boolean)=>void;onMoveTask:(taskId:string,direction:-1|1)=>void;onToggleDone:()=>void;onOpenTask:(t:Task)=>void;onEditTask:(t:Task)=>void;onDeleteTask:(t:Task)=>void;onToggleStatus:(t:Task)=>void}) {
  const stageDone = stage.tasks.length > 0 && stage.tasks.every(task => task.status === 'done')
  const stageDrop = (event: React.DragEvent) => {
    try {
      const data = JSON.parse(event.dataTransfer.getData('text/plain')) as { kind?: string; id?: string }
      if (data.kind !== 'stage' || !data.id) return
      event.preventDefault()
      const rect = event.currentTarget.getBoundingClientRect()
      onReorderStage(data.id, stage.id, event.clientY > rect.top + rect.height / 2)
    } catch { /* ignore foreign drag data */ }
  }
  const taskDrop = (event: React.DragEvent, targetTaskId: string) => {
    try {
      const data = JSON.parse(event.dataTransfer.getData('text/plain')) as { kind?: string; id?: string; stageId?: string }
      if (data.kind !== 'task' || !data.id || data.stageId !== stage.id) return
      event.preventDefault()
      event.stopPropagation()
      const rect = event.currentTarget.getBoundingClientRect()
      onReorderTask(data.id, targetTaskId, event.clientY > rect.top + rect.height / 2)
    } catch { /* ignore foreign drag data */ }
  }
  return <section className={`stage-card ${stageDone?'stage-complete':''} ${expanded?'expanded':''}`} data-stage-id={stage.id} style={{borderLeftColor:project.color}} onDragOver={event=>{if(event.dataTransfer.types.includes('text/plain')) event.preventDefault()}} onDrop={stageDrop}>
    <div className="stage-head">
      <button type="button" className="stage-toggle" onClick={onToggle} aria-expanded={expanded}>
        <div className={`stage-number ${stageDone?'complete':''}`}>{stageDone&&<Check size={15}/>}<span>{String(index+1).padStart(2,'0')}</span></div>
        <div className="stage-info"><div className="stage-title-row"><h3>{stage.title}</h3><span className="stage-count">{stage.tasks.filter(task=>task.status==='done').length}/{stage.tasks.length}</span></div><p>{stage.description}</p><div className="stage-progress-row"><Progress value={stageProgress(stage)} color={project.color}/><span>{stageProgress(stage)}%</span></div><small className="stage-dates">{fmt(stage.startDate)} – {fmt(stage.endDate)}</small></div>
        <ChevronDown className={`stage-chevron ${expanded?'open':''}`} size={18}/>
      </button>
      <div className="stage-actions">
        <span className="drag-handle stage-drag" draggable title="拖动排序阶段" aria-label={`拖动阶段 ${stage.title}`} onDragStart={e=>{e.stopPropagation();e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',JSON.stringify({kind:'stage',id:stage.id}))}}><GripVertical size={14}/></span>
        <button type="button" className="icon-btn tiny" onClick={onAddTask} title="添加任务" aria-label={`向 ${stage.title} 添加任务`}><Plus size={17}/></button>
        <div className="menu-wrap"><StageMenu stageDone={stageDone} onEdit={onEditStage} onToggleDone={onToggleDone} onMove={onMoveStage} onDelete={onDeleteStage}/></div>
      </div>
    </div>
    {expanded&&<div className="stage-body">{stage.tasks.length?stage.tasks.map((task,taskIndex)=><div className="stage-task" key={task.id} onDragOver={event=>{if(event.dataTransfer.types.includes('text/plain')) event.preventDefault()}} onDrop={event=>taskDrop(event,task.id)}><button type="button" className={`task-status-icon ${task.status} box-${task.status==='done'?'done':taskBoxState(task)==='done'?'partial':taskBoxState(task)} ${taskBoxState(task)==='partial'?'partial':''}`} onClick={()=>onToggleStatus(task)} aria-label={`切换 ${task.title} 状态，当前${statusLabel[task.status]}`}>{taskBoxState(task)==='partial'?<Minus size={14}/>:task.status==='done'?<Check size={14}/>:task.status==='doing'?<Minus size={14}/>:task.status==='paused'?<Pause size={13}/>:null}</button><button type="button" className="stage-task-main" onClick={()=>onOpenTask(task)}><b className={task.status==='done'?'strike':''}>{task.title}</b><span className={task.description?'':'task-placeholder'}>{task.description||'点击查看任务详情和执行要求'}</span><div className="task-meta"><span className={`status-pill ${task.status}`}>{statusLabel[task.status]}</span><span><CalendarDays size={12}/>{fmt(task.dueDate)}</span><span><ListTodo size={12}/>{countSubtasks(task.subtasks).done}/{countSubtasks(task.subtasks).total} 子任务</span>{task.actualHours!==undefined&&<span><Clock size={12}/>{formatHours(task.actualHours)}h</span>}{task.tags?.map(tag=><span className="task-tag" key={tag}><Tag size={10}/>{tag}</span>)}</div></button><div className="task-actions"><span className="drag-handle task-drag" draggable title="拖动排序任务" aria-label={`拖动任务 ${task.title}`} onDragStart={e=>{e.stopPropagation();e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',JSON.stringify({kind:'task',id:task.id,stageId:stage.id}))}}><GripVertical size={13}/></span><button type="button" className="icon-btn tiny task-move-btn" disabled={taskIndex===0} onClick={()=>onMoveTask(task.id,-1)} title="上移任务" aria-label={`上移任务 ${task.title}`}><ChevronUp size={13}/></button><button type="button" className="icon-btn tiny task-move-btn" disabled={taskIndex===stage.tasks.length-1} onClick={()=>onMoveTask(task.id,1)} title="下移任务" aria-label={`下移任务 ${task.title}`}><ChevronDown size={13}/></button><button type="button" className="icon-btn tiny" onClick={()=>onEditTask(task)} title="编辑" aria-label={`编辑 ${task.title}`}><Pencil size={14}/></button><button type="button" className="icon-btn tiny" onClick={()=>onDeleteTask(task)} title="删除" aria-label={`删除 ${task.title}`}><Trash2 size={14}/></button><button type="button" className="icon-btn tiny open-task" onClick={()=>onOpenTask(task)} aria-label={`打开 ${task.title}`}><ChevronRight size={17}/></button></div></div>):<div className="stage-empty">这个阶段还没有任务。<button type="button" className="text-btn" onClick={onAddTask}>添加第一个任务 <Plus size={14}/></button></div>}<button type="button" className="add-task-row" onClick={onAddTask}><Plus size={15}/> 添加任务</button></div>}
  </section>
}

function StageMenu({stageDone,onEdit,onToggleDone,onMove,onDelete}:{stageDone:boolean;onEdit:()=>void;onToggleDone:()=>void;onMove:(direction:-1|1)=>void;onDelete:()=>void}) {
  const [open,setOpen] = useState(false)
  const menuPanel=useMenuDismiss(open,setOpen)
  useMobileBackLayer(open, () => setOpen(false))
  return <>
    <button type="button" className="icon-btn tiny" onClick={()=>setOpen(value=>!value)} aria-label="阶段操作" aria-expanded={open}><MoreHorizontal size={18}/></button>
    {open&&<div ref={menuPanel} className="mini-menu">
      <button onClick={()=>{onEdit();setOpen(false)}}><Pencil size={14}/> 编辑阶段</button>
      <button onClick={()=>{onToggleDone();setOpen(false)}}>{stageDone?<RefreshCw size={14}/>:<CheckCircle2 size={14}/>} {stageDone?'重新打开阶段':'标记阶段完成'}</button>
      <button onClick={()=>{onMove(-1);setOpen(false)}}><ChevronUp size={14}/> 上移阶段</button>
      <button onClick={()=>{onMove(1);setOpen(false)}}><ChevronDown size={14}/> 下移阶段</button>
      <button className="danger-option" onClick={()=>{onDelete();setOpen(false)}}><Trash2 size={14}/> 删除阶段</button>
    </div>}
  </>
}

export function ProjectModal({project,templateOptions,categories,onClose,onSubmit}:{project?:Project;templateOptions?:{id:string;title:string;project:Project}[];categories?:string[];onClose:()=>void;onSubmit:(form:HTMLFormElement)=>void}) {
  const [templateId,setTemplateId]=useState('')
  const selectedTemplate=templateOptions?.find(option=>option.id===templateId)?.project
  const defaultProject=selectedTemplate??project
  const defaultTitle=selectedTemplate?selectedTemplate.title.replace(/模板$/,''):project?.title
  const swatches=document.documentElement.dataset.style==='sketch'
    ? ['#839f68','#d9aa49','#cc8353','#c36f68','#b57592','#9181b5','#668eb1','#59948b']
    : ['#6d75df','#d39b55','#4eaa74','#d46d68','#4f86a6','#8b6fd1','#c26b9b','#3f8f8f']
  const [color,setColor]=useState(defaultProject?.color||swatches[0])
  const [error,setError]=useState('')
  const {formRef,confirmOpen,requestClose,discardAndClose,cancelDiscard}=useMobileFormGuard(onClose)
  const fieldKey=templateId||'blank'
  const submit=(form:HTMLFormElement)=>{const fd=new FormData(form);const startDate=String(fd.get('startDate')||'');const endDate=String(fd.get('endDate')||'');const message=projectDateError(startDate,endDate);if(message){setError(message);return}if(defaultProject&&(startDate!==defaultProject.startDate||endDate!==defaultProject.endDate)){const conflict=defaultProject.stages.find(stage=>stageDateError(stage.startDate,stage.endDate,startDate,endDate));if(conflict){setError(`新的项目日期范围与阶段「${conflict.title}」冲突，请先调整阶段日期`);return}}setError('');onSubmit(form)}
  return <Modal title={project?'编辑项目':'创建新项目'} onClose={requestClose}><form ref={formRef} className="form-stack" onSubmit={e=>{e.preventDefault();submit(e.currentTarget)}}>
    {error&&<div className="form-error" role="alert">{error}</div>}
    {!project&&templateOptions&&templateOptions.length>0&&<label>从模板创建<Select name="templateId" value={templateId} onChange={e=>{setTemplateId(e.target.value);const next=templateOptions.find(option=>option.id===e.target.value)?.project;setColor(next?.color||swatches[0])}}><option value="">空白项目</option>{templateOptions.map(option=><option key={option.id} value={option.id}>{option.title}</option>)}</Select></label>}
    <label>项目名称<input key={fieldKey} name="title" required defaultValue={defaultTitle} placeholder="例如：本科毕业设计"/></label>
    <label>项目简介<textarea key={fieldKey} name="description" rows={3} defaultValue={defaultProject?.description} placeholder="描述这个项目要达成什么目标"/></label>
    <div className="form-two"><label>项目分类<input key={fieldKey} name="category" list="planflow-category-options" defaultValue={defaultProject?.category||'个人项目'} placeholder="学习 / 工作 / 生活"/><datalist id="planflow-category-options">{(categories??[]).map(category=><option key={category} value={category}/>)}</datalist></label><label>优先级<Select key={fieldKey} name="priority" defaultValue={defaultProject?.priority||'medium'}><option value="high">高</option><option value="medium">中</option><option value="low">低</option></Select></label></div>
    <div className="form-two"><label>项目状态<Select key={fieldKey} name="status" defaultValue={defaultProject?.status||'active'}>{(['todo','active','paused','done','archived'] as ProjectStatus[]).map(item=><option key={item} value={item}>{projectStatusLabel[item]}</option>)}</Select></label><label className="checkbox-line"><input key={fieldKey} name="pinned" type="checkbox" defaultChecked={defaultProject?.pinned}/> 置顶显示</label></div>
    <div className="form-two"><label>开始日期<input key={fieldKey} name="startDate" type="date" defaultValue={defaultProject?.startDate||localDateString()}/></label><label>预计结束<input key={fieldKey} name="endDate" type="date" defaultValue={defaultProject?.endDate}/></label></div>
    <label>主题颜色<input name="color" type="color" value={color} onChange={e=>setColor(e.target.value)}/><span className="color-swatches">{[...new Set([...swatches,color])].map(item=><button type="button" key={item} className={item===color?'active':''} style={{background:item}} onClick={()=>setColor(item)} aria-label={`选择颜色 ${item}`}/>)}</span></label>
    <label>项目备注<textarea key={fieldKey} name="notes" rows={3} defaultValue={defaultProject?.notes} placeholder="记录背景、约束或重要说明"/></label>
    <div className="modal-actions"><button type="button" className="secondary-btn" onClick={requestClose}>取消</button><button className="primary-btn" type="submit"><Check size={15}/> {project?'保存修改':'创建项目'}</button></div>
  </form>{confirmOpen&&<ConfirmDialog title="放弃未保存的修改？" message="项目表单还有未保存的内容，关闭后会丢失。" confirmLabel="放弃修改" danger onClose={cancelDiscard} onConfirm={discardAndClose}/>}</Modal>
}

export function StageModal({stage,bounds,onClose,onSubmit}:{stage?:Stage;bounds?:{projectStart:string;projectEnd:string};onClose:()=>void;onSubmit:(form:HTMLFormElement)=>void}) {
  const [error,setError]=useState('')
  const {formRef,confirmOpen,requestClose,discardAndClose,cancelDiscard}=useMobileFormGuard(onClose)
  const submit=(form:HTMLFormElement)=>{const fd=new FormData(form);const startDate=String(fd.get('startDate')||'');const endDate=String(fd.get('endDate')||'');const message=stageDateError(startDate,endDate,bounds?.projectStart,bounds?.projectEnd);if(message){setError(message);return}if(stage&&(startDate!==stage.startDate||endDate!==stage.endDate)){const conflict=stage.tasks.find(task=>taskTimeError(task,{projectStart:bounds?.projectStart,projectEnd:bounds?.projectEnd,stageStart:startDate,stageEnd:endDate}));if(conflict){setError(`新的阶段日期与任务「${conflict.title}」的计划日期冲突`);return}}setError('');onSubmit(form)}
  return <Modal title={stage?'编辑阶段':'添加阶段'} onClose={requestClose}><form ref={formRef} className="form-stack" onSubmit={e=>{e.preventDefault();submit(e.currentTarget)}}>
    {error&&<div className="form-error" role="alert">{error}</div>}
    <label>阶段名称<input name="title" required defaultValue={stage?.title} placeholder="例如：基础实验"/></label>
    <label>阶段说明<textarea name="description" rows={3} defaultValue={stage?.description} placeholder="说明这个阶段要完成什么"/></label>
    <div className="form-two"><label>开始日期<input name="startDate" type="date" defaultValue={stage?.startDate||localDateString()}/></label><label>结束日期<input name="endDate" type="date" defaultValue={stage?.endDate}/></label></div>
    <div className="modal-actions"><button type="button" className="secondary-btn" onClick={requestClose}>取消</button><button className="primary-btn" type="submit"><Check size={15}/> {stage?'保存阶段':'添加阶段'}</button></div>
  </form>{confirmOpen&&<ConfirmDialog title="放弃未保存的修改？" message="阶段表单还有未保存的内容，关闭后会丢失。" confirmLabel="放弃修改" danger onClose={cancelDiscard} onConfirm={discardAndClose}/>}</Modal>
}
