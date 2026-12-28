import {Check, ChevronDown, Search, WandSparkles} from 'lucide-react'
import {useState} from 'react'
import {localDateString} from '../date'
import {rankTasks,parseWork,type Draft,type Option} from '../lib/workLog'
import type {TimeEntry} from '../types'

export type WorkProps={
  options:Option[]
  initial:string
  entries:TimeEntry[]
  save:(id:string,d:Draft,edit?:string)=>boolean
  start:(id:string)=>void
}
export function command(text:string){
  const now=new Date(), yesterday=new Date()
  yesterday.setDate(now.getDate()-1)
  return parseWork(text,localDateString(now),localDateString(yesterday))
}
const time=(s:string)=>new Date(s).toTimeString().slice(0,5)
export function WorkLog({work,edit,close}:{work:WorkProps;edit?:TimeEntry;close:()=>void}){
  const parsed=edit?undefined:command(work.initial)
  const [text,setText]=useState(edit?'':work.initial)
  const [query,setQuery]=useState(parsed?.query||'')
  const [timer,setTimer]=useState(parsed?.timer||false)
  const [id,select]=useState(edit?.taskId||'')
  const [d,set]=useState<Draft>(edit?{
    date:localDateString(new Date(edit.startedAt)),minutes:edit.seconds/60,note:edit.note||'',
    start:edit.durationOnly?'':time(edit.startedAt),end:edit.durationOnly?'':time(edit.endedAt)
  }:parsed?.draft||{date:localDateString(),minutes:30,start:'',end:'',note:''})
  const [range,toggle]=useState(Boolean(d.start))
  const options=work.options.filter(t=>!timer||!t.done)
  const matches=rankTasks(options,query,work.entries.map(e=>e.taskId))
  const [open,setOpen]=useState(!!query)
  const chosen=options.find(t=>t.id===id)
  const results=query.trim()?matches.map(m=>m.t):options
  const subtitle=(t:Option)=>[t.project,t.stage].join(' · ')
  const valid=timer||(range?!!d.start&&!!d.end:d.minutes>=1&&d.minutes<=1440)
  return <div className="work-log">
    {!edit&&<section className="work-quick">
      <strong><WandSparkles size={15}/>快速记录</strong>
      <div><input aria-label="快速记录" value={text} placeholder="昨天做毕设花了三个小时" onChange={e=>setText(e.target.value)}/>
      <button className="secondary-btn" disabled={!text.trim()} onClick={()=>{
        setOpen(true)
        const p=command(text)
        const q=p?.query||text.trim()
        const hits=rankTasks(work.options.filter(t=>!p?.timer||!t.done),q,work.entries.map(e=>e.taskId))
        setQuery(q);select('');setTimer(!!p?.timer)
        if(p){set(p.draft);toggle(!!p.draft.start)}
        if(p&&hits.length===1&&hits[0].score>=3){
          if(p.timer){close();work.start(hits[0].t.id)}
          else if(work.save(hits[0].t.id,p.draft)) close()
        }
      }}>匹配并执行</button></div>
      <small>仅有一个高匹配任务时，将直接保存工时或开始计时。</small>
    </section>}
    <div className="work-field">
      <strong>关联任务</strong>
      <button className="work-choice" aria-label={'选择工时任务，'+(chosen?.title||edit?.taskTitle||'未选择')} disabled={!!edit} aria-expanded={open} onClick={()=>setOpen(!open)}>
        <span>{chosen?.title||edit?.taskTitle||(edit?'任务已删除':'选择任务')}{chosen&&<small>{subtitle(chosen)}</small>}</span>
        {!edit&&<ChevronDown size={16}/>}
      </button>
      {open&&<div className="work-menu">
        <div><Search size={15}/><input type="search" aria-label="搜索项目或任务" placeholder="搜索项目或任务" value={query} onChange={e=>{setQuery(e.target.value);select('')}}/></div>
        <section key={query}>{!results.length&&<p>{query?'没有匹配项，请换个名称或清空搜索。':'暂无可选任务'}</p>}
          {results.map(t=><button className="work-choice" key={t.id} aria-pressed={id===t.id} onClick={()=>{select(t.id);setOpen(false);setQuery('')}}>
            <span>{t.title}<small>{subtitle(t)}</small></span>{id===t.id&&<Check size={16}/>}
          </button>)}
        </section>
      </div>}
    </div>
    {!timer&&<>
      <label>日期<input type="date" max={localDateString()} value={d.date} onChange={e=>set({...d,date:e.target.value})}/></label>
      <div className="work-mode" role="group" aria-label="录入方式">
        <button aria-pressed={!range} onClick={()=>toggle(false)}>只记时长</button>
        <button aria-pressed={range} onClick={()=>toggle(true)}>起止时间</button>
      </div>
      {range?<div className="work-times">{(['start','end'] as const).map(k=><label key={k}>{k==='start'?'开始':'结束'}<input type="time" value={d[k]} onChange={e=>set({...d,[k]:e.target.value})}/></label>)}</div>:
      <div className="work-duration">
        <label><input aria-label="用时（分钟）" type="number" min="1" max="1440" value={d.minutes||''} onChange={e=>set({...d,minutes:Number(e.target.value)})}/>分钟</label>
        {[15,30,60,90].map(n=><button key={n} aria-label={n+'分钟'} aria-pressed={d.minutes===n} onClick={()=>set({...d,minutes:n})}>{n}</button>)}
      </div>}
      <label>备注<input placeholder="选填，记录这段时间做了什么" value={d.note} onChange={e=>set({...d,note:e.target.value})}/></label>
    </>}
    <div className="work-actions">
      <button className="secondary-btn" onClick={close}>取消</button>
      <button className="primary-btn" disabled={!id||!valid} onClick={()=>{
        if(timer){close();work.start(id)}
        else if(work.save(id,range?d:{...d,start:'',end:''},edit?.id)) close()
      }}>{timer?'开始计时':'保存工时'}</button>
    </div>
  </div>
}
