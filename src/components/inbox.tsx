import { useState } from 'react'
import type { Project, Task } from '../types'
import { localDateTimeString } from '../date'
import { emptyTask, taskSlots, withTaskSlots } from '../lib/plan'
import { agendaKey, planInsert, type Shift } from '../lib/interrupt'
import { formatHours } from '../lib/actualHours'
import { Modal, Select } from './common'

export function CaptureModal({projects,close,save}:{projects:Project[];close:()=>void;save:(task:Task,changes?:Shift[])=>void}) {
  const [mode,setMode] = useState('稍后处理')
  const [preview,setPreview]=useState<{task:Task;changes:Shift[];key:string}|null>(null)
  const [error,setError] = useState('')
  return <Modal title="新建临时任务" onClose={close}><form className="form-stack" onChange={()=>{setError('');setPreview(null)}} onSubmit={e=>{
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const title = String(data.get('title')).trim()
    if (!title) return setError('请输入任务名称')
    const minutes = Number(data.get('minutes'))
    const task = emptyTask()
    task.title = title
    task.estimatedHours = minutes / 60
    task.priority = data.get('priority') as Task['priority']
    if (mode !== '稍后处理') task.dueDate = task.startDate
    if (mode !== '立即处理') return save(task)
    const now = new Date()
    const start = localDateTimeString(now)
    const end = localDateTimeString(new Date(now.getTime()+minutes*60000))
    const {changes,error:problem}=planInsert(projects,{start,end})
    if(problem) return setError(problem)
    const urgent=withTaskSlots({...task,status:'doing',urgency:'high'},[{start,end}])
    const key=agendaKey(projects)
    if(preview&&preview.key===key&&preview.task.plannedStart===start) return save(preview.task,preview.changes)
    setPreview({task:urgent,changes,key})
    if(preview) setError('时间或计划已变化，请重新核对。')
  }}>
    <label>任务名称<input autoFocus required name="title" placeholder="例如，去取快递"/></label>
    <div className="project-switcher">{['立即处理','今天安排','稍后处理'].map(item=><button type="button" key={item} aria-pressed={mode===item} className={mode===item?'primary-btn':'secondary-btn'} onClick={()=>{setMode(item);setError('');setPreview(null)}}>{item}</button>)}</div>
    <p className="form-hint">{mode==='立即处理'?'从现在起安排时间并标为进行中，可在详情中启动计时。':mode==='今天安排'?'今天截止，具体时间留待安排。':'先放入收集箱，不设截止日期。'}</p>
    <div className="form-two"><label>预计分钟<input name="minutes" type="number" min="1" max="1440" required defaultValue="30"/></label><label>优先级<Select aria-label="优先级" name="priority" defaultValue="medium"><option value="high">高</option><option value="medium">中</option><option value="low">低</option></Select></label></div>
    {preview&&<div className="criteria-box shift-preview" aria-live="polite">
      <b>插入预览 · {preview.task.plannedStart?.slice(11)} – {preview.task.plannedEnd?.replace('T',' ')}</b>
      {preview.changes.length===0?<p>不影响其他时间段。</p>:preview.changes.map(c=><p key={c.id}>与「{c.title}」时间冲突<br/>{c.before.map(s=>s.start.slice(11)+'–'+s.end.slice(11)).join('、')} → {c.after.map(s=>s.start.slice(11)+'–'+s.end.slice(11)).join('、')}</p>)}
      <p>确认后暂停正在运行的计时和番茄钟。可在每日计划撤销排程，保留临时任务。</p>
    </div>}
    {error&&<p role="alert"  className="overdue">{error}</p>}
    <div className="modal-actions"><button type="button" className="secondary-btn" onClick={close}>取消</button><button className="primary-btn">{preview?'确认插入':'确认添加'}</button></div>
  </form></Modal>
}

export function InboxPage({tasks,today,add,open,plan,projects,move,assistant}:{projects:Project[];move:(id:string,p:string,s:string)=>string|undefined;assistant?:()=>void;tasks:Task[];today:string;add:()=>void;open:(task:Task)=>void;plan:()=>void}) {
  const [filter,setFilter] = useState('待处理')
  const [moving,setMoving]=useState('')
  const [target,setTarget]=useState('')
  const [error,setError]=useState('')
  const choices=projects.filter(p=>p.status!=='done'&&p.status!=='archived').flatMap(p=>p.stages.map(s=>({p,s,key:JSON.stringify([p.id,s.id])})))
  const selected=choices.find(item=>item.key===target)
  const source=tasks.find(t=>t.id===moving)
  const visible = tasks.filter(t=>{
    if(t.status==='done') return filter==='已完成'
    switch(filter){
      case '待处理': return true
      case '收集箱': return !t.dueDate&&!taskSlots(t).length
      case '今天': return t.dueDate===today||taskSlots(t).some(s=>s.start.startsWith(today))
      case '已安排': return !!taskSlots(t).length||t.dueDate>today
      case '已逾期': return t.dueDate&&t.dueDate<today
      default: return false
    }
  })
  return <><div className="page-heading section-heading"><h1>临时任务</h1><button className="primary-btn" onClick={add}>＋ 新建临时任务</button></div>
    {source&&<Modal title="转入项目" onClose={()=>setMoving('')}><div className="form-stack">
      <p className="criteria-box">「{source.title}」将移出收集箱，保留原时间段、子任务和执行记录。</p>
      <label>目标项目与阶段<Select aria-label="目标项目与阶段" value={target} onChange={e=>{setTarget(e.target.value);setError('')}}>
        <option value="">{choices.length?'选择项目和阶段':'请先创建可用的项目阶段'}</option>
        {choices.map(({p,s,key})=><option key={key} value={key}>{p.title} / {s.title}</option>)}
      </Select></label>
      {error&&<p role="alert" className="overdue">{error}</p>}
      <div className="modal-actions"><button className="secondary-btn" onClick={()=>setMoving('')}>取消</button><button className="primary-btn" disabled={!selected} onClick={()=>{
        if(!selected)return
        const problem=move(source.id,selected.p.id,selected.s.id)
        if(problem)setError(problem)
        else setMoving('')
      }}>确认转入</button></div></div></Modal>}
    <section className="panel"><div className="project-switcher">{['待处理','收集箱','今天','已安排','已逾期','已完成'].map(key=><button key={key} className={'switch-chip'+(filter===key?' active':'')} aria-pressed={filter===key} onClick={()=>setFilter(key)}>{key}</button>)}</div>
      {!visible.length&&<div className="empty-state">这里还没有任务</div>}
      {visible.map(t=><div className="task-line" key={t.id}><i className={'priority-dot '+t.priority}/><button className="task-line-main" onClick={()=>open(t)}><b>{t.title}</b><span>{t.plannedStart?.replace('T',' ') || (t.dueDate?t.dueDate+' 截止':'未安排')} · 预计 {formatHours(t.estimatedHours)} 小时</span></button><button className="text-btn" onClick={()=>open(t)}>详情</button><button className="text-btn" onClick={()=>{setMoving(t.id);setTarget('');setError('')}}>转入项目</button></div>)}
      <button className="text-btn" onClick={plan}>前往每日计划 →</button>
      {assistant&&<details className="criteria-box"><summary>用 AI 录入或安排临时任务</summary>
        <p>试试“新建临时任务，明天取快递”或“把还没排期的临时任务安排到明天 14:00 到 17:00”。预览确认后生效。</p>
        <button className="secondary-btn small" onClick={assistant}>打开 AI 助手</button></details>}
    </section></>
}
