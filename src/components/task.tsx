import { CheckinButton } from './checkinButton'
import { checkinLimitReached } from '../lib/checkin'
import { TaskToggle } from './taskToggle'
import { useEffect, useId, useRef, useState } from 'react'
import {
  Activity, BookOpen, CalendarDays, Check, ChevronDown, ChevronRight, ChevronUp, CircleHelp, Clock, Flag, Minus,
  Link as LinkIcon, ListTodo, Pause, Pencil, Play, Plus, RefreshCw, Repeat, Sparkles, Square, Tag, Target, Timer, Trash2, X,
} from 'lucide-react'
import type { ActiveTimer, CheckinTask, FocusSession, Project, Stage, Status, Task, TimeEntry } from '../types'
import { fmt, priorityLabel, safeResourceHref, statusLabel, taskSlots, taskTimeError, uid } from '../lib/plan'
import { MobileChecklist } from './mobileChecklist'
import { type SubtaskDrop, countSubtasks, subtaskBoxState } from '../lib/checklist'
import { formatHours, manualActualHours, timedHours } from '../lib/actualHours'
import { formatDuration } from '../lib/meta'
import { useMobileFormGuard } from '../lib/mobileDirtyForm'
import { useMobileBackLayer } from '../lib/mobileBackGuard'
import { isMobileUi } from '../lib/mobileUi'
import { ConfirmDialog, Modal, PriorityDot, Progress, Select } from './common'

export function TaskLine({p,s,t,today,onOpen,onDone,accentColor}:{p:Project;s:Stage;t:Task;today:string;onOpen:()=>void;onDone?:()=>void;accentColor?:string}) {
  return <div className="task-line" style={accentColor?{boxShadow:`inset 3px 0 0 ${accentColor}`,paddingLeft:9}:undefined}>
    <TaskToggle task={t} fallback={onDone}/>
    <button type="button" className="task-line-main" onClick={onOpen}><b>{t.title}</b><span>{p.title} · {s.title}</span></button>
    <div className="task-line-end">{t.dueDate&&<small className={t.dueDate<today?'overdue':''}>{fmt(t.dueDate)}</small>}<PriorityDot priority={t.priority}/></div>
  </div>
}

export function TaskModal({task,tagOptions,dateBounds,manualActualHours: manualHours=0,checkinTasks=[],checkinLinks,allowCheckin=false,onClose,onSubmit}:{task?:Task;tagOptions:string[];dateBounds?:{projectStart:string;projectEnd:string;stageStart:string;stageEnd:string};manualActualHours?:number;checkinTasks?:CheckinTask[];checkinLinks?:ReadonlyMap<string,string>;allowCheckin?:boolean;onClose:()=>void;onSubmit:(form:HTMLFormElement)=>void}) {
  const [error,setError]=useState('')
  const [checkinId,setCheckinId]=useState(task?.checkinId??'')
  const [createCheckin,setCreateCheckin]=useState(false)
  useEffect(()=>{setCheckinId(task?.checkinId??'');setCreateCheckin(false)},[task?.id])
  const checkinMissing=Boolean(checkinId)&&!checkinTasks.some(item=>item.id===checkinId)
  const {formRef,confirmOpen,requestClose,discardAndClose,cancelDiscard}=useMobileFormGuard(onClose)
  const submit=(form:HTMLFormElement)=>{
    const fd=new FormData(form)
    if(!String(fd.get('title')||'').trim()){setError('请填写任务名称');return}
    const message=taskTimeError({
      startDate:String(fd.get('startDate')||''),
      dueDate:String(fd.get('dueDate')||''),
    },dateBounds)
    if(message){setError(message);return}
    setError('')
    onSubmit(form)
  }
  return <Modal title={task?'编辑任务':'添加任务'} onClose={requestClose}><form ref={formRef} className="form-stack task-form" noValidate onSubmit={e=>{e.preventDefault();submit(e.currentTarget)}}>
    {error&&<div className="form-error" role="alert">{error}</div>}
    <label>任务名称<input name="title" required defaultValue={task?.title} placeholder="例如：整理实验数据"/></label>
    <label>任务描述<textarea name="description" rows={2} defaultValue={task?.description} placeholder="这项任务需要完成什么？"/></label>
    <div className="form-two"><label>优先级<Select name="priority" defaultValue={task?.priority||'medium'}><option value="high">高</option><option value="medium">中</option><option value="low">低</option></Select></label><label>任务状态<Select name="status" defaultValue={task?.status||'todo'}><option value="todo">待开始</option><option value="doing">进行中</option><option value="paused">已暂停</option><option value="done">已完成</option></Select></label></div>
    <div className="form-two"><label>开始日期<input name="startDate" type="date" defaultValue={task?.startDate}/></label><label>截止日期<input name="dueDate" type="date" defaultValue={task?.dueDate}/></label></div>
    <label className="reminder-check"><input name="allowParallel" type="checkbox" defaultChecked={task?.allowParallel===true}/>允许并行（可早于前序任务安排）</label>
    <label className="reminder-check"><input name="reminderEnabled" type="checkbox" defaultChecked={task?.reminderEnabled!==false}/>任务提醒（按全局设置）</label>
    <div className="form-two"><label>预计耗时（小时）<input name="hours" type="number" min="0" step="0.5" defaultValue={task?.estimatedHours||2}/></label><label>手工实际耗时（小时）<input name="manualActualHours" type="number" min="0" step="0.25" defaultValue={manualHours}/></label></div>
    <p className="form-hint">手工实际耗时是未计时的补录时间，计时记录会额外累计。任务排期统一在「每日计划」中编辑。</p>
    {allowCheckin&&<div className="form-field checkin-link-field">
      <span className="form-field-label">关联打卡 <small>一个任务最多关联一个打卡</small></span>
      <div className="checkin-link-row">
        <Select name="checkinId" value={createCheckin?'__new__':checkinId} onChange={e=>{const value=e.target.value;if(value==='__new__'){setCheckinId('');setCreateCheckin(true)}else{setCheckinId(value);setCreateCheckin(false)}}}>
          <option value="">不关联</option>
          {checkinMissing&&<option value={checkinId}>关联打卡已删除</option>}
          {checkinTasks.map(item=>{const linkedToOther=item.id!==task?.checkinId&&Boolean(checkinLinks?.has(item.id));return <option key={item.id} value={item.id} disabled={linkedToOther}>{item.title}{linkedToOther?`（已关联任务：${checkinLinks?.get(item.id)}）`:''}</option>})}
          <option value="__new__">创建并关联新打卡</option>
        </Select>
        {!createCheckin&&<button type="button" className="secondary-btn small" onClick={()=>{setCheckinId('');setCreateCheckin(true)}}>创建并关联打卡</button>}
      </div>
      {createCheckin&&<label className="reminder-check"><input type="checkbox" name="allowMultiplePerDay"/>允许一天多次打卡</label>}
      {createCheckin?<p className="form-hint">保存任务时将使用任务标题创建打卡「{task?.title||'当前任务标题'}」，默认长期有效；选择“不关联”可取消。</p>:<p className="form-hint">删除打卡会解除关联，但不会删除任务；打卡记录不会改变任务完成状态。</p>}
    </div>}
    <div className="form-two"><label>重要程度<Select name="importance" defaultValue={task?.importance??''}><option value="">未设置（按优先级与截止日期）</option><option value="high">重要</option><option value="low">不重要</option></Select></label><label>紧急程度<Select name="urgency" defaultValue={task?.urgency??''}><option value="">未设置（按优先级与截止日期）</option><option value="high">紧急</option><option value="low">不紧急</option></Select></label></div>
    <p className="form-hint">未显式设置时：中/高优先级视为重要；高优先级或 3 天内到期视为紧急。</p>
    <div className="form-field"><span className="form-field-label">标签 <small>可搜索已有标签，也可直接创建</small></span><TagEditor initial={task?.tags??[]} options={tagOptions}/></div>
    <div className="form-field"><span className="form-field-label">执行步骤 <small>添加后可编辑、删除和排序</small></span><StepEditor initial={task?.steps??[]}/></div>
    <label>注意事项 <small>每行一项</small><textarea name="cautions" rows={3} defaultValue={task?.cautions.join('\n')} placeholder={'保留原始文件\n记录使用的参数'}/></label>
    <div className="form-field"><span className="form-field-label">参考资料 <small>仅支持 http / https / mailto 链接</small></span><ResourceEditor initial={task?.resources??[]}/></div>
    <label>完成标准<textarea name="criteria" rows={2} defaultValue={task?.completionCriteria} placeholder="怎样才算真正完成？"/></label>
    <div className="modal-actions"><button type="button" className="secondary-btn" onClick={requestClose}>取消</button><button className="primary-btn" type="submit"><Check size={15}/> 保存任务</button></div>
  </form>{confirmOpen&&<ConfirmDialog title="放弃未保存的修改？" message="任务表单还有未保存的内容，关闭后会丢失。" confirmLabel="放弃修改" danger onClose={cancelDiscard} onConfirm={discardAndClose}/>}</Modal>
}

function TagEditor({initial,options}:{initial:string[];options:string[]}) {
  const [tags,setTags]=useState(initial)
  const [draft,setDraft]=useState('')
  const listId=useId()
  const add=()=>{const values=draft.split(/[,，]/).map(item=>item.trim()).filter(Boolean);if(values.length===0)return;setTags(current=>[...new Set([...current,...values])]);setDraft('')}
  const suggestions=options.filter(item=>!tags.includes(item)&&(!draft||item.toLowerCase().includes(draft.toLowerCase()))).slice(0,8)
  return <div className="tag-editor"><div className="token-input-row"><input list={listId} value={draft} onChange={e=>setDraft(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'||e.key===','){e.preventDefault();add()}}} placeholder="搜索或新建标签…" aria-label="搜索或新建标签"/><button type="button" className="secondary-btn small" onClick={add} disabled={!draft.trim()}>添加</button></div><datalist id={listId}>{options.map(option=><option key={option} value={option}/>)}</datalist>{suggestions.length>0&&<div className="tag-suggestions">{suggestions.map(option=><button type="button" key={option} onClick={()=>setTags(current=>current.includes(option)?current:[...current,option])}>{option}</button>)}</div>}{tags.length===0?<small className="form-empty">还没有标签，输入后点击添加。</small>:<div className="tag-chips">{tags.map(tag=><span key={tag}>{tag}<button type="button" onClick={()=>setTags(current=>current.filter(item=>item!==tag))} aria-label={`移除标签 ${tag}`}>×</button></span>)}</div>}<input type="hidden" name="tags" value={tags.join('，')}/></div>
}

function StepEditor({initial}:{initial:string[]}) {
  const [steps,setSteps]=useState(initial)
  const [pending,setPending]=useState<number|null>(null)
  const update=(index:number,value:string)=>setSteps(current=>current.map((item,itemIndex)=>itemIndex===index?value:item))
  const move=(index:number,direction:-1|1)=>setSteps(current=>{const target=index+direction;if(target<0||target>=current.length)return current;const next=[...current];[next[index],next[target]]=[next[target],next[index]];return next})
  return <div className="list-editor">{steps.length===0?<small className="form-empty">还没有执行步骤。</small>:steps.map((step,index)=><div className="list-editor-row" key={index}><span className="list-index">{index+1}</span><input value={step} onChange={e=>update(index,e.target.value)} placeholder={`步骤 ${index+1}`} aria-label={`执行步骤 ${index+1}`}/><button type="button" className="icon-btn tiny" onClick={()=>move(index,-1)} disabled={index===0} aria-label="上移步骤">↑</button><button type="button" className="icon-btn tiny" onClick={()=>move(index,1)} disabled={index===steps.length-1} aria-label="下移步骤">↓</button>{pending===index?<span className="inline-confirm"><button type="button" className="danger-text" onClick={()=>{setSteps(current=>current.filter((_,itemIndex)=>itemIndex!==index));setPending(null)}}>确认删除</button><button type="button" className="text-btn" onClick={()=>setPending(null)}>取消</button></span>:<button type="button" className="icon-btn tiny danger-icon" onClick={()=>setPending(index)} aria-label="删除步骤">×</button>}</div>)}<button type="button" className="secondary-btn small list-add" onClick={()=>setSteps(current=>[...current,''])}><Plus size={13}/> 添加步骤</button><input type="hidden" name="steps" value={steps.filter(Boolean).join('\n')}/></div>
}

function ResourceEditor({initial}:{initial:Task['resources']}) {
  const [items,setItems]=useState(initial)
  const [pending,setPending]=useState<string|null>(null)
  return <div className="list-editor">{items.length===0?<small className="form-empty">还没有参考资料。</small>:items.map((item,index)=><div className="resource-editor-row" key={item.id}><input value={item.title} onChange={e=>setItems(current=>current.map((entry,itemIndex)=>itemIndex===index?{...entry,title:e.target.value}:entry))} placeholder="资料标题" aria-label={`资料 ${index+1} 标题`}/><input value={item.url} onChange={e=>setItems(current=>current.map((entry,itemIndex)=>itemIndex===index?{...entry,url:e.target.value}:entry))} placeholder="https://…" aria-label={`资料 ${index+1} 链接`}/>{pending===item.id?<span className="inline-confirm"><button type="button" className="danger-text" onClick={()=>{setItems(current=>current.filter(entry=>entry.id!==item.id));setPending(null)}}>确认删除</button><button type="button" className="text-btn" onClick={()=>setPending(null)}>取消</button></span>:<button type="button" className="icon-btn tiny danger-icon" onClick={()=>setPending(item.id)} aria-label="删除参考资料">×</button>}</div>)}<button type="button" className="secondary-btn small list-add" onClick={()=>setItems(current=>[...current,{id:uid(),title:'',url:''}])}><Plus size={13}/> 添加资料</button><input type="hidden" name="resources" value={items.filter(item=>item.title||item.url).map(item=>`${item.title} | ${item.url}`).join('\n')}/></div>
}

function SubtaskTree({nodes,depth,onToggle,onEdit,onDelete,onMove,onAdd}:{nodes:Task['subtasks'];depth:number;onToggle:(id:string,done:boolean)=>void;onEdit:(id:string,title:string)=>void;onDelete:(id:string)=>void;onMove:(id:string,direction:-1|1)=>void;onAdd:(title:string,parentId:string)=>void}) {
  const [editingId,setEditingId]=useState<string|null>(null)
  const [editValue,setEditValue]=useState('')
  const [addingTo,setAddingTo]=useState<string|null>(null)
  const [newTitle,setNewTitle]=useState('')
  return <>{nodes.map((node,index)=>{const box=subtaskBoxState(node);return <div className="subtask-node" key={node.id}>
    <div className={`check-row subtask-row ${node.done?'is-done':''}`} style={{paddingLeft:`${depth*16}px`}}>
      {editingId===node.id ? <form className="subtask-inline-form" onSubmit={e=>{e.preventDefault();if(!editValue.trim())return;onEdit(node.id,editValue.trim());setEditingId(null)}}><input value={editValue} onChange={e=>setEditValue(e.target.value)} autoFocus aria-label={`编辑子任务 ${node.title}`}/><button type="submit" className="secondary-btn small">保存</button><button type="button" className="text-btn" onClick={()=>setEditingId(null)}>取消</button></form> : <label className="check-row-main"><input type="checkbox" checked={box==='done'} ref={el=>{if(el)el.indeterminate=box==='partial'}} aria-checked={box==='partial'?'mixed':box==='done'} onChange={()=>onToggle(node.id,box!=='done')}/><span className={`custom-check ${box==='partial'?'mixed':''}`}>{box==='done'?<Check size={12}/>:box==='partial'?<Minus size={12}/>:null}</span><span>{node.title}</span></label>}
      {editingId!==node.id&&<div className="subtask-actions">{depth<5&&<button type="button" className="icon-btn tiny" title="添加子项" aria-label={`为 ${node.title} 添加子项`} onClick={()=>setAddingTo(addingTo===node.id?null:node.id)}><Plus size={12}/></button>}<button type="button" className="icon-btn tiny" title="编辑" aria-label={`编辑子任务 ${node.title}`} onClick={()=>{setEditingId(node.id);setEditValue(node.title)}}><Pencil size={12}/></button><button type="button" className="icon-btn tiny" title="上移" aria-label={`上移子任务 ${node.title}`} disabled={index===0} onClick={()=>onMove(node.id,-1)}><ChevronUp size={12}/></button><button type="button" className="icon-btn tiny" title="下移" aria-label={`下移子任务 ${node.title}`} disabled={index===nodes.length-1} onClick={()=>onMove(node.id,1)}><ChevronDown size={12}/></button><button type="button" className="icon-btn tiny danger-icon" title="删除" aria-label={`删除子任务 ${node.title}`} onClick={()=>onDelete(node.id)}><Trash2 size={12}/></button></div>}
    </div>
    {addingTo===node.id&&<form className="add-subtask-form nested-child" style={{marginLeft:`${depth*16+20}px`}} onSubmit={e=>{e.preventDefault();if(!newTitle.trim())return;onAdd(newTitle.trim(),node.id);setNewTitle('');setAddingTo(null)}}><input value={newTitle} onChange={e=>setNewTitle(e.target.value)} autoFocus placeholder="添加子项…" aria-label={`为 ${node.title} 添加子项标题`}/><button type="submit" className="secondary-btn small"><Plus size={12}/> 添加</button></form>}
    {node.children&&node.children.length>0&&<SubtaskTree nodes={node.children} depth={depth+1} onToggle={onToggle} onEdit={onEdit} onDelete={onDelete} onMove={onMove} onAdd={onAdd}/>}
  </div>})}</>
}

export function TaskDrawer({project,stage,task,onClose,onToggleSubtask,onStatus,onAddNote,onAddSubtask,onDeleteSubtask,onEditSubtask,onMoveSubtask,onDeleteNote,onEditNote,onEdit,onDelete,activeTimer,timerSeconds,timeEntries,focusSessions,onTimerStart,onTimerPause,onTimerResume,onTimerFinish,onFocusStart,onDeleteTimeEntry,onDeleteFocusSession,checkinTask,checkinTodayCount,checkinActive,onCheckIn}:{project:Project;stage:Stage;task:Task;onClose:()=>void;onToggleSubtask:(id:string,done:boolean)=>void;onStatus:(s:Status)=>void;onAddNote:(content:string)=>void;onAddSubtask:(title:string,parentId?:string)=>void;onDeleteSubtask:(id:string)=>void;onEditSubtask:(id:string,title:string)=>void;onMoveSubtask:(id:string,direction:-1|1|SubtaskDrop)=>void;onDeleteNote:(id:string)=>void;onEditNote:(id:string,date:string,content:string)=>void;onEdit:()=>void;onDelete:()=>void;activeTimer:ActiveTimer|null;timerSeconds:number;timeEntries:TimeEntry[];focusSessions:FocusSession[];onTimerStart:()=>void;onTimerPause:()=>void;onTimerResume:()=>void;onTimerFinish:()=>void;onFocusStart:()=>void;onDeleteTimeEntry:(entry:TimeEntry)=>void;onDeleteFocusSession:(session:FocusSession)=>void;checkinTask?:CheckinTask|null;checkinTodayCount?:number;checkinActive?:boolean;onCheckIn?:(task:CheckinTask,action:'record'|'cancel')=>void}) {
  const checkinReached=checkinTask && checkinLimitReached(checkinTask,checkinTodayCount??0)
  const counts=countSubtasks(task.subtasks)
  const completed=counts.done
  const scheduleSlots=taskSlots(task)
  const subtaskPercent=counts.total?Math.round(completed/counts.total*100):task.status==='done'?100:0
  const [noteText,setNoteText]=useState('')
  const [confirmClose,setConfirmClose]=useState(false)
  const [editingNote,setEditingNote]=useState<{id:string;date:string;content:string}|null>(null)
  const closeAfterDiscard=()=>{setConfirmClose(false);onClose()}
  const requestClose=()=>{
    if(!isMobileUi()){onClose();return}
    const subtaskInput=document.querySelector<HTMLInputElement>('.task-drawer .add-subtask-form input[name="subtask"]')
    const editingDirty=editingNote?(()=>{const note=task.notes.find(item=>item.id===editingNote.id);return !note||note.date!==editingNote.date||note.content!==editingNote.content})():false
    if(noteText.trim()||editingDirty||(subtaskInput&&subtaskInput.value.trim())){setConfirmClose(true);return}
    onClose()
  }
  useMobileBackLayer(true, requestClose, 30)
  const titleRef=useRef<HTMLHeadingElement>(null)
  useEffect(()=>{
    const previous=document.activeElement instanceof HTMLElement?document.activeElement:null
    titleRef.current?.focus()
    return ()=>{ if(previous?.isConnected) previous.focus() }
  },[task.id])
  const timerIsThis=activeTimer?.taskId===task.id
  const taskEntries=timeEntries.filter(entry=>entry.taskId===task.id)
  const taskTimed=timedHours(timeEntries,task.id)
  const taskManual=manualActualHours(task,timeEntries)
  const taskFocusSessions=focusSessions.filter(session=>session.mode==='focus'&&session.taskId===task.id).sort((a,b)=>b.endedAt.localeCompare(a.endedAt))
  const taskFocusSeconds=taskFocusSessions.reduce((sum,session)=>sum+(session.seconds??session.minutes*60),0)
  return <div className="drawer-backdrop" onMouseDown={e=>e.target===e.currentTarget&&requestClose()}>
    <aside className="task-drawer" role="dialog" aria-modal="true" aria-label={`任务详情：${task.title}`}>
      <div className="drawer-top">
        <div className="drawer-breadcrumb">{project.title} <ChevronRight size={13}/> {stage.title}</div>
        <div className="drawer-tools">
          <button type="button" className="icon-btn" onClick={onEdit} aria-label="编辑任务"><Pencil size={16}/></button>
          <button type="button" className="icon-btn" onClick={onDelete} aria-label="删除任务"><Trash2 size={16}/></button>
          <button type="button" className="icon-btn" onClick={requestClose} aria-label="关闭任务详情"><X size={19}/></button>
        </div>
      </div>
      <div className="drawer-content">
        <div className="drawer-label">任务工作台</div>
        <h2 ref={titleRef} tabIndex={-1}>{task.title}</h2>
        <p className="drawer-desc">{task.description||'暂无任务描述'}</p>
        <div className="drawer-tags">
          <span className={`status-pill ${task.status}`}>{statusLabel[task.status]}</span>
          <span className={`priority-label ${task.priority}`}><Flag size={12}/>{priorityLabel[task.priority]}</span>
          {task.startDate&&<span className="tag-muted"><CalendarDays size={13}/>{fmt(task.startDate)} 开始</span>}
          <span className="tag-muted">{task.reminderEnabled===false?'提醒已关闭':'按设置提醒'}</span>{task.dueDate&&<span className="tag-muted"><CalendarDays size={13}/>{fmt(task.dueDate)} 截止</span>}{scheduleSlots.length>0&&<span className="tag-muted"><Clock size={13}/>{scheduleSlots.length>1?`计划 ${scheduleSlots.length} 段 · 首段 ${scheduleSlots[0].start.replace('T',' ')}`:`${scheduleSlots[0].start.replace('T',' ')} 开始计划`}</span>}
          {task.estimatedHours>0&&<span className="tag-muted"><Clock size={13}/>预计 {formatHours(task.estimatedHours)}h · 实际 {formatHours(task.actualHours??0)}h（手工 {formatHours(taskManual)}h + 计时 {formatHours(taskTimed)}h{(task.focusSeconds??0)>0?` + 专注 ${formatHours((task.focusSeconds??0)/3600)}h`:''}）</span>}
          {task.tags?.map(tag=><span className="task-tag" key={tag}><Tag size={11}/>{tag}</span>)}
        </div>
        <div className="drawer-progress"><div><b>执行进度</b><span>{completed}/{counts.total} 项子任务 · {subtaskPercent}%</span></div><Progress value={subtaskPercent}/></div>
        {task.checkinId&&<section className="detail-section task-checkin-section">
          <div className="detail-heading"><h3><Repeat size={17}/> 关联打卡</h3><span>{checkinTask?`今日 ${checkinTodayCount??0} 次`:'关联已失效'}</span></div>
          {checkinTask?<div className="task-checkin-row">
            <div><b>{checkinTask.title}</b><small>{checkinReached?'已打卡，可取消今日记录':checkinActive?'今天可打卡':'今天不在该打卡的有效日期范围'}</small></div>
            <CheckinButton task={checkinTask} count={checkinTodayCount??0} active={!!checkinActive} onRecord={(task,action)=>onCheckIn?.(task,action)} className="primary-btn small"/>
          </div>:<p className="muted-paragraph">关联的打卡已删除；编辑任务可解除关联或重新选择。</p>}
        </section>}
        <section className="detail-section timer-section"><div className="detail-heading"><h3><Timer size={17}/> 任务计时</h3><span>{taskEntries.length} 条记录</span></div>{timerIsThis&&activeTimer?<div className="task-timer-active"><div><b>{formatDuration(timerSeconds)}</b><small>{activeTimer.runningSince?'正在计时':'已暂停'}</small></div><div className="timer-actions">{activeTimer.runningSince?<button className="secondary-btn small" onClick={onTimerPause}><Pause size={13}/> 暂停</button>:<button className="primary-btn small" onClick={onTimerResume}><Play size={13}/> 继续</button>}<button className="danger-btn small" onClick={onTimerFinish}><Square size={12}/> 结束</button></div></div>:<div className="task-timer-idle"><button className="secondary-btn small" onClick={onTimerStart}><Timer size={14}/> 开始计时</button><button className="secondary-btn small" onClick={onFocusStart}><Sparkles size={14}/> 开始专注</button></div>}{taskEntries.slice(0,5).map(entry=><div className="timer-history-row" key={entry.id}><span>{fmt(entry.endedAt.slice(0,10))}</span><b>{formatDuration(entry.seconds)}</b><small>{new Date(entry.startedAt).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'})} – {new Date(entry.endedAt).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'})}</small><button type="button" className="icon-btn tiny danger-icon" onClick={()=>onDeleteTimeEntry(entry)} aria-label="删除这条计时记录"><Trash2 size={12}/></button></div>)}</section>

        {taskFocusSessions.length>0&&<section className="detail-section task-focus-section" data-task-focus>
          <div className="detail-heading"><h3><Sparkles size={17}/> 专注记录</h3><span>{taskFocusSessions.length} 条 · 累计 {Math.max(1,Math.round(taskFocusSeconds/60))} 分钟</span></div>
          <div className="focus-task-list">{taskFocusSessions.map(session=>{const seconds=session.seconds??session.minutes*60;return <div className="focus-task-row" key={session.id}><span>{fmt(session.endedAt.slice(0,10))}</span><b>{Math.max(1,Math.round(seconds/60))} 分钟</b><small>{session.completed?'已完成':'提前结束'} · {formatHours(seconds/3600)}h</small><button type="button" className="icon-btn tiny danger-icon" onClick={()=>onDeleteFocusSession(session)} aria-label="删除这条专注记录"><Trash2 size={12}/></button></div>})}</div>
        </section>}
        <section className="detail-section">
          <div className="detail-heading"><h3><ListTodo size={17}/> 执行清单</h3><span>{completed}/{counts.total}</span></div>
          {task.subtasks.length?isMobileUi()?<MobileChecklist nodes={task.subtasks} onToggle={onToggleSubtask} onEdit={onEditSubtask} onAdd={onAddSubtask} onMove={onMoveSubtask} onDelete={onDeleteSubtask}/>:<SubtaskTree nodes={task.subtasks} depth={0} onToggle={onToggleSubtask} onEdit={onEditSubtask} onDelete={onDeleteSubtask} onMove={onMoveSubtask} onAdd={onAddSubtask}/>:<p className="muted-paragraph">还没有子任务，可以在下面添加具体执行项。</p>}
          <form className="add-subtask-form" onSubmit={e=>{e.preventDefault();const input=e.currentTarget.elements.namedItem('subtask') as HTMLInputElement;if(input.value.trim()){onAddSubtask(input.value);input.value=''}}}><input name="subtask" placeholder="添加一级子任务…" aria-label="新子任务标题"/><button className="secondary-btn small" type="submit"><Plus size={13}/> 添加</button></form>
        </section>
        {task.steps.length>0&&<section className="detail-section"><div className="detail-heading"><h3><Play size={17}/> 具体执行步骤</h3></div><ol className="step-list">{task.steps.map((item,index)=><li key={index}><span>{index+1}</span>{item}</li>)}</ol></section>}
        {task.cautions.length>0&&<section className="detail-section caution-section"><div className="detail-heading"><h3><CircleHelp size={17}/> 注意事项</h3></div><ul className="caution-list">{task.cautions.map((item,index)=><li key={index}>{item}</li>)}</ul></section>}
        {task.completionCriteria&&<section className="detail-section"><div className="detail-heading"><h3><Target size={17}/> 完成标准</h3></div><div className="criteria-box">{task.completionCriteria}</div></section>}
        {task.resources.length>0&&<section className="detail-section"><div className="detail-heading"><h3><BookOpen size={17}/> 参考资料</h3></div>{task.resources.map(resource=>{const href=safeResourceHref(resource.url);return href?<a className="resource-link" href={href} target="_blank" rel="noreferrer" key={resource.id}><LinkIcon size={14}/>{resource.title}</a>:<span className="resource-link resource-invalid" key={resource.id} title="仅支持 http、https 或 mailto 链接"><LinkIcon size={14}/>{resource.title}<small>（链接协议不受支持）</small></span>})}</section>}
        <section className="detail-section">
          <div className="detail-heading"><h3><Activity size={17}/> 执行记录</h3><span>{task.notes.length} 条</span></div>
          <div className="note-editor"><textarea id="note-input" rows={3} value={noteText} onChange={e=>setNoteText(e.target.value)} placeholder="记录今天推进了什么、遇到什么问题……"/><button className="primary-btn small" disabled={!noteText.trim()} onClick={()=>{onAddNote(noteText);setNoteText('')}}>添加记录</button></div>
          {task.notes.map(note=>editingNote?.id===note.id?<form className="note-edit-form" key={note.id} onSubmit={e=>{e.preventDefault();if(!editingNote.content.trim()||!editingNote.date)return;onEditNote(note.id,editingNote.date,editingNote.content.trim());setEditingNote(null)}}><input type="date" value={editingNote.date} onChange={e=>setEditingNote({...editingNote,date:e.target.value})} aria-label="执行记录日期"/><textarea rows={3} value={editingNote.content} onChange={e=>setEditingNote({...editingNote,content:e.target.value})} aria-label="执行记录内容"/><div><button type="submit" className="secondary-btn small">保存修改</button><button type="button" className="text-btn" onClick={()=>setEditingNote(null)}>取消</button></div></form>:<div className="note-item" key={note.id}><div className="note-item-head"><span>{fmt(note.date)}{note.updatedAt?` · 更新于 ${new Date(note.updatedAt).toLocaleDateString('zh-CN')}`:''}</span><div><button type="button" className="icon-btn tiny" onClick={()=>setEditingNote({id:note.id,date:note.date,content:note.content})} aria-label="编辑执行记录"><Pencil size={12}/></button><button type="button" className="icon-btn tiny danger-icon" onClick={()=>onDeleteNote(note.id)} aria-label="删除执行记录"><Trash2 size={12}/></button></div></div><p>{note.content}</p></div>)}
        </section>
      </div>
      <div className="drawer-bottom">
        <button className="secondary-btn" onClick={()=>onStatus(task.status==='paused'?'doing':'paused')}>{task.status==='paused'?<Play size={15}/>:<Pause size={15}/>} {task.status==='paused'?'继续任务':'暂停任务'}</button>
        <button className="primary-btn" onClick={()=>onStatus(task.status==='done'?'doing':'done')}>{task.status==='done'?<RefreshCw size={15}/>:<Check size={15}/>} {task.status==='done'?'重新打开':'标记完成'}</button>
      </div>
    </aside>
    {confirmClose&&<ConfirmDialog title="放弃未保存的内容？" message="任务记录或子任务输入还没有保存，关闭后会丢失。" confirmLabel="放弃内容" danger onClose={()=>setConfirmClose(false)} onConfirm={closeAfterDiscard}/>}
  </div>
}
