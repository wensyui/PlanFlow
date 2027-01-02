import { CheckinButton } from './checkinButton'
import { ReminderTime } from './reminderSettings'
import { scheduledTime } from '../lib/reminders'
import { useEffect, useState } from 'react'
import { useMobileBackLayer } from '../lib/mobileBackGuard'
import { CalendarCheck, CalendarDays, Check, Bell, Clock3, History, MoreHorizontal, Pencil, Plus, Repeat, Trash2 } from 'lucide-react'
import type { CheckinRecord, CheckinTask } from '../types'
import { dateRangeError, fmt } from '../lib/plan'
import { checkinRange, checkinValidityText, countDays, countRecords, isCheckinActive, recordsInRange } from '../lib/checkin'
import { EmptyState, Modal } from './common'

export interface CheckinForm { allowMultiplePerDay?: boolean; reminderEnabled?: boolean; reminderTime?: string; title: string; description: string; startDate: string; endDate: string }

export function CheckinPage({tasks,records,today,onSave,onDeleteTask,onCheckIn,onDeleteRecord}:{tasks:CheckinTask[];records:CheckinRecord[];today:string;onSave:(form:CheckinForm,id?:string)=>void;onDeleteTask:(task:CheckinTask)=>void;onCheckIn:(task:CheckinTask,action:'record'|'cancel')=>void;onDeleteRecord:(record:CheckinRecord)=>void}) {
  const [formOpen,setFormOpen] = useState(false)
  const [editing,setEditing] = useState<CheckinTask|null>(null)
  const [detailId,setDetailId] = useState<string|null>(null)
  const [historyOpen,setHistoryOpen] = useState(false)
  const [menuTaskId,setMenuTaskId] = useState<string|null>(null)
  useMobileBackLayer(menuTaskId !== null, () => setMenuTaskId(null))
  useEffect(()=>{window.scrollTo({top:0,behavior:'auto'})},[])
  useEffect(()=>{
    if(!menuTaskId)return
    const close=(event:PointerEvent)=>{const target=event.target as HTMLElement;if(!target.closest('.checkin-menu')&&!target.closest('.checkin-menu-btn'))setMenuTaskId(null)}
    document.addEventListener('pointerdown',close)
    return()=>document.removeEventListener('pointerdown',close)
  },[menuTaskId])
  const todayRecords = records.filter(record => record.date === today)
  const activeToday = tasks.filter(task => isCheckinActive(task, today))
  const detailTask = detailId ? tasks.find(task => task.id === detailId) ?? null : null
  const openCreate = () => { setEditing(null); setFormOpen(true) }
  const openEdit = (task: CheckinTask) => { setDetailId(null); setEditing(task); setFormOpen(true) }
  return <>
    <div className="page-heading checkin-heading"><div><div className="eyebrow">DAILY CHECK-IN</div><h1>常驻打卡</h1><p>今天已打卡 <b>{todayRecords.length}</b> 次 · {activeToday.length} 个任务在有效期内</p></div><div className="page-actions"><button type="button" className="secondary-btn" onClick={()=>setHistoryOpen(true)}><History size={15}/> 历史与统计</button><button type="button" className="primary-btn" onClick={openCreate}><Plus size={16}/> 新建常驻任务</button></div></div>
    {tasks.length === 0 ? <section className="panel"><EmptyState icon={<Repeat/>} title="还没有常驻任务" desc="创建阅读、运动、背单词等长期习惯，并在这里持续打卡。" action={<button type="button" className="primary-btn" onClick={openCreate}><Plus size={15}/> 新建常驻任务</button>}/></section> : <section className="checkin-board"><div className="section-heading"><div><h2>我的常驻任务</h2><p>卡片只展示今日次数与打卡入口；说明、有效期和历史记录收在详情弹窗中。</p></div><span className="small-count">{tasks.length} 个</span></div><div className="checkin-card-grid">{tasks.map(task => {
          const activeNow = isCheckinActive(task, today)
          const todayCount = records.filter(record => record.taskId === task.id && record.date === today).length
          return <article className={`checkin-card ${activeNow ? '' : 'inactive'}`} key={task.id}>
            <div className="checkin-card-title"><span className="checkin-card-icon"><Repeat size={17}/></span><h3 title={task.title}>{task.title}</h3>{task.reminderEnabled&&<small className="checkin-time"><Bell size={12} aria-label="提醒"/><span>提醒 </span>{scheduledTime(task.reminderTime??'09:00')}</small>}{task.copiedFrom&&<span className="copied-badge">冲突副本</span>}<div className="menu-wrap checkin-menu-wrap"><button type="button" className="icon-btn tiny checkin-menu-btn" aria-label={`${task.title} 的更多操作`} aria-expanded={menuTaskId===task.id} onClick={e=>{e.stopPropagation();setMenuTaskId(menuTaskId===task.id?null:task.id)}}><MoreHorizontal size={15}/></button>{menuTaskId===task.id&&<div className="mini-menu checkin-menu"><button type="button" onClick={()=>{setMenuTaskId(null);setDetailId(task.id)}}><CalendarCheck size={13}/> 记录详情</button><button type="button" onClick={()=>{setMenuTaskId(null);openEdit(task)}}><Pencil size={13}/> 编辑</button><button type="button" className="danger-option" onClick={()=>{setMenuTaskId(null);onDeleteTask(task)}}><Trash2 size={13}/> 删除</button></div>}</div></div>
            <div className="checkin-count"><b className="checkin-count-number" aria-label={`今日已打卡 ${todayCount} 次`}>{todayCount}</b><span>{activeNow ? '今日打卡' : '今日不在有效期'}</span></div>
            <div className="checkin-card-actions"><CheckinButton task={task} count={todayCount} active={activeNow} onRecord={onCheckIn} className="primary-btn"/></div>
          </article>
        })}</div></section>}
    {detailTask && <CheckinDetailModal task={detailTask} records={records.filter(record => record.taskId === detailTask.id)} today={today} onClose={()=>setDetailId(null)} onEdit={()=>openEdit(detailTask)} onDelete={()=>onDeleteTask(detailTask)} onDeleteRecord={onDeleteRecord}/>}
    {historyOpen && <CheckinHistoryModal tasks={tasks} records={records} today={today} onClose={()=>setHistoryOpen(false)} onDeleteRecord={onDeleteRecord}/>}
    {formOpen && <CheckinTaskModal task={editing} onClose={()=>setFormOpen(false)} onSubmit={form=>{onSave(form,editing?.id);setFormOpen(false)}}/>}
  </>
}

function CheckinDetailModal({task,records,today,onClose,onEdit,onDelete,onDeleteRecord}:{task:CheckinTask;records:CheckinRecord[];today:string;onClose:()=>void;onEdit:()=>void;onDelete:()=>void;onDeleteRecord:(record:CheckinRecord)=>void}) {
  const sorted = [...records].sort((a, b) => b.checkedAt.localeCompare(a.checkedAt))
  const todayCount = records.filter(record => record.date === today).length
  const week = checkinRange(today, 'week')
  const weekCount = countRecords(records, task.id, week.start, week.end)
  const totalDays = new Set(records.map(record => record.date)).size
  return <Modal title={`打卡详情：${task.title}`} onClose={onClose}><div className="checkin-detail">
    <p className="checkin-detail-desc">{task.description || '暂无说明。'}</p>
    <div className="checkin-detail-meta"><span><CalendarDays size={13}/>{checkinValidityText(task)}</span><span>日期按打卡时设备本地日记录</span></div>
    <div className="checkin-detail-stats"><div><b>{todayCount}</b><span>今日次数</span></div><div><b>{weekCount}</b><span>本周次数</span></div><div><b>{records.length}</b><span>累计次数</span></div><div><b>{totalDays}</b><span>累计天数</span></div></div>
    <div className="checkin-detail-history"><div className="checkin-detail-subhead"><b>全部打卡记录</b><span>{sorted.length} 条</span></div>{sorted.length === 0 ? <p className="muted-paragraph">还没有打卡记录。</p> : <div className="checkin-record-list checkin-detail-record-list">{sorted.map(record => <div className="checkin-record" key={record.id}><span className="checkin-record-time">{fmt(record.date)}</span><b>{new Date(record.checkedAt).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',second:'2-digit'})}</b><button type="button" className="icon-btn tiny danger-icon" onClick={()=>onDeleteRecord(record)} aria-label="删除这条打卡记录"><Trash2 size={12}/></button></div>)}</div>}</div>
    <div className="modal-actions checkin-detail-actions"><button type="button" className="danger-text" onClick={onDelete}><Trash2 size={14}/> 删除任务</button><button type="button" className="secondary-btn" onClick={onEdit}><Pencil size={14}/> 编辑任务</button><button type="button" className="primary-btn" onClick={onClose}>关闭</button></div>
  </div></Modal>
}

function CheckinHistoryModal({tasks,records,today,onClose,onDeleteRecord}:{tasks:CheckinTask[];records:CheckinRecord[];today:string;onClose:()=>void;onDeleteRecord:(record:CheckinRecord)=>void}) {
  const [selectedDate,setSelectedDate] = useState(today)
  const [mode,setMode] = useState<'day'|'week'>('day')
  const range = checkinRange(selectedDate, mode)
  function shiftPeriod(step:number){
    const date=new Date((selectedDate||today)+'T00:00:00Z')
    date.setUTCDate(date.getUTCDate()+step*(mode==='week'?7:1))
    setSelectedDate(date.toISOString().slice(0,10))
  }
  const periodRecords = recordsInRange(records, range.start, range.end).sort((a, b) => b.checkedAt.localeCompare(a.checkedAt))
  const activeToday = tasks.filter(task => isCheckinActive(task, today)).length
  const todayCount = records.filter(record => record.date === today).length
  const week = checkinRange(today, 'week')
  const grouped = periodRecords.reduce<Record<string, CheckinRecord[]>>((result, record) => {
    (result[record.date] ||= []).push(record)
    return result
  }, {})
  return <Modal title="打卡历史与统计" onClose={onClose}><div className="checkin-history">
    <div className="checkin-date-controls"><div className="period-nav"><button aria-label="上一周期" onClick={()=>shiftPeriod(-1)}>‹</button><input type="date" value={selectedDate} onChange={e=>setSelectedDate(e.target.value)} aria-label="打卡查看日期"/><button aria-label="下一周期" onClick={()=>shiftPeriod(1)}>›</button></div><div className="segmented">{(['day','week'] as const).map(value=><button type="button" key={value} className={mode===value?'active':''} onClick={()=>setMode(value)}>{value==='day'?'按日':'按周'}</button>)}</div><button type="button" className="secondary-btn small" onClick={()=>setSelectedDate(today)}>回到今天</button></div>
    <div className="checkin-detail-stats"><div><b>{todayCount}</b><span>今日打卡</span></div><div><b>{recordsInRange(records, week.start, week.end).length}</b><span>本周打卡</span></div><div><b>{activeToday}</b><span>今日有效任务</span></div><div><b>{periodRecords.length}</b><span>当前范围</span></div></div>
    <div className="checkin-history-range"><b>{mode === 'day' ? fmt(selectedDate) : `${fmt(range.start)} – ${fmt(range.end)}`}</b><span>共 {periodRecords.length} 条记录</span></div>
    {periodRecords.length === 0 ? <EmptyState icon={<CalendarCheck/>} title="这个范围还没有打卡" desc="选择常驻任务并点击“打卡”，默认每天一次，可在编辑时允许一天多次打卡。"/> : <div className="checkin-record-list checkin-detail-record-list">{Object.entries(grouped).sort(([a], [b]) => b.localeCompare(a)).map(([date, list]) => <section className="checkin-day-group" key={date}><div className="checkin-day-head"><b>{fmt(date)}</b><span>{list.length} 次</span></div>{list.map(record => { const task = tasks.find(item => item.id === record.taskId); return <div className="checkin-record" key={record.id}><span className="checkin-record-time">{new Date(record.checkedAt).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',second:'2-digit'})}</span><b>{task?.title || '任务已删除'}</b><button type="button" className="icon-btn tiny danger-icon" onClick={()=>onDeleteRecord(record)} aria-label="删除这条打卡记录"><Trash2 size={12}/></button></div> })}</section>)}</div>}
    <div className="modal-actions"><button type="button" className="primary-btn" onClick={onClose}>关闭</button></div>
  </div></Modal>
}

function CheckinTaskModal({task,onClose,onSubmit}:{task:CheckinTask|null;onClose:()=>void;onSubmit:(form:CheckinForm)=>void}) {
  const [form,setForm] = useState<CheckinForm>({allowMultiplePerDay:task?.allowMultiplePerDay??false,reminderEnabled:task?.reminderEnabled??false,reminderTime:task?.reminderTime??'09:00',title:task?.title||'',description:task?.description||'',startDate:task?.startDate||'',endDate:task?.endDate||''})
  const [error,setError] = useState('')
  const submit=(event:React.FormEvent)=>{event.preventDefault();if(!form.title.trim()){setError('请填写任务名称');return}const message=dateRangeError(form.startDate,form.endDate);if(message){setError(message);return}setError('');onSubmit({...form,title:form.title.trim(),description:form.description.trim()})}
  return <Modal title={task?'编辑常驻任务':'新建常驻任务'} onClose={onClose}><form className="form-stack checkin-form" noValidate onSubmit={submit}>{error&&<div className="form-error" role="alert">{error}</div>}<label>任务名称<input value={form.title} onChange={e=>setForm({...form,title:e.target.value})} placeholder="例如：每天阅读 30 分钟" required/></label><label>说明<textarea rows={2} value={form.description} onChange={e=>setForm({...form,description:e.target.value})} placeholder="为什么坚持这项习惯？"/></label><div className="form-two"><label>开始日期（可选）<input type="date" value={form.startDate} onChange={e=>setForm({...form,startDate:e.target.value})}/></label><label>结束日期（可选）<input type="date" value={form.endDate} onChange={e=>setForm({...form,endDate:e.target.value})}/></label></div><p className="form-hint">开始和结束日期都不填表示长期有效；只填一端表示从该日期起或到该日期止。结束日期不能早于开始日期。</p>
    <label className="reminder-check"><input name="allowMultiplePerDay" type="checkbox" checked={form.allowMultiplePerDay} onChange={e=>setForm({...form,allowMultiplePerDay:e.target.checked})}/>允许一天多次打卡</label>
    <label className="reminder-check"><input type="checkbox" checked={form.reminderEnabled} onChange={e=>setForm({...form,reminderEnabled:e.target.checked})}/>每日提醒</label>
    {form.reminderEnabled && <ReminderTime label="打卡提醒时间" value={form.reminderTime??'09:00'} onChange={reminderTime=>setForm({...form,reminderTime})}/>}
    <div className="modal-actions"><button type="button" className="secondary-btn" onClick={onClose}>取消</button><button type="submit" className="primary-btn"><Check size={15}/> {task?'保存修改':'创建任务'}</button></div></form></Modal>
}
