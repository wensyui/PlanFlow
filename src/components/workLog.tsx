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
  const label=(t:Option)=>[t.project,t.stage,t.title].join(' / ')
  return <div style={{display:'grid',gap:10,padding:'12px 0'}}>
    {!edit&&<>
      <label>快速记录<input value={text} placeholder="昨天做毕设花了三个小时" onChange={e=>setText(e.target.value)}/></label>
      <button className="btn" disabled={!text.trim()} onClick={()=>{
        const p=command(text)
        const q=p?.query||text.trim()
        const hits=rankTasks(work.options.filter(t=>!p?.timer||!t.done),q,work.entries.map(e=>e.taskId))
        setQuery(q);select('');setTimer(!!p?.timer)
        if(p){set(p.draft);toggle(!!p.draft.start)}
        if(p&&hits.length===1&&hits[0].score>=3){
          if(p.timer){close();work.start(hits[0].t.id)}
          else if(work.save(hits[0].t.id,p.draft)) close()
        }
      }}>匹配并执行（唯一高匹配时自动执行）</button>
      <label>搜索项目或任务<input value={query} onChange={e=>{setQuery(e.target.value);select('')}}/></label>
      {query&&!matches.length&&<small>没有匹配项，请换个名称、从下方选择或先新建任务。</small>}
      {matches.slice(0,3).map(({t})=><button className="btn" key={t.id} onClick={()=>select(t.id)}>{id===t.id?'✓ ':''}{label(t)}</button>)}
    </>}
    <select aria-label="选择工时任务" value={id} disabled={!!edit} onChange={e=>select(e.target.value)}>
      <option value="">选择任务</option>{options.map(t=><option key={t.id} value={t.id}>{label(t)}</option>)}
    </select>
    {!timer&&<>
      <label>日期<input type="date" max={localDateString()} value={d.date} onChange={e=>set({...d,date:e.target.value})}/></label>
      <label><input type="checkbox" checked={range} onChange={e=>toggle(e.target.checked)}/> 指定起止时间</label>
      {range?<>{(['start','end'] as const).map(k=><label key={k}>{k==='start'?'开始':'结束'}<input type="time" value={d[k]} onChange={e=>set({...d,[k]:e.target.value})}/></label>)}</>:
      <label>用时（分钟）<input type="number" min="1" max="1440" value={d.minutes||''} onChange={e=>set({...d,minutes:Number(e.target.value)})}/></label>}
      <label>备注<input value={d.note} onChange={e=>set({...d,note:e.target.value})}/></label>
    </>}
    <button className="btn primary" disabled={!id||(!timer&&range&&(!d.start||!d.end))} onClick={()=>{
      if(timer){close();work.start(id)}
      else if(work.save(id,range?d:{...d,start:'',end:''},edit?.id)) close()
    }}>{timer?'开始计时':'保存工时'}</button>
    <button className="btn" onClick={close}>取消</button>
  </div>
}
