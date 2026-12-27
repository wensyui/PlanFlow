import {weekReview} from '../../../lib/ai/agent/weekReview'
import {loadWeekDefaults,saveWeekDefaults} from '../../../lib/ai/agent/preferences'
import { useMemo, useState } from 'react'
import { Modal, Select } from '../../common'
import type { Project } from '../../../types'
import { getPlanMeta } from '../../../lib/meta'
import { schedulableProjects } from '../../../lib/schedulePlan'
import { taskSlots } from '../../../lib/plan'
import { scheduleRanges } from '../../../lib/ai/agent/nextAction'
import type { PlanningPreferences } from '../../../lib/ai/agent/preferences'
import {remainingMinutes} from '../../../lib/taskOrder'
import { weekStart,offset,type WeekOptions } from '../../../lib/ai/agent/week'
import { isCheckinActive } from '../../../lib/checkin'

export function WeekSetup({userId,projects,today,question,preferences,last,close,confirm}:{userId?:string|null;projects:Project[];today:string;question:string;preferences?:PlanningPreferences;last?:WeekOptions;close:()=>void;confirm:(o:WeekOptions)=>void}){
  const list=schedulableProjects(projects).filter(p=>['active','todo'].includes(p.status)&&p.stages.some(s=>s.tasks.some(t=>!t.checkinId&&['doing','todo'].includes(t.status)&&(!taskSlots(t).length||remainingMinutes(t,today)>0))))
  const suggested=Object.fromEntries(list.map(p=>[p.id,p.priority==='high'?3:p.priority==='medium'?2:1]))
  const review=useMemo(()=>weekReview(projects,today),[projects,today])
  const [saved]=useState(()=>userId?loadWeekDefaults(userId):undefined)
  const [remember,setRemember]=useState(!!saved)
  const defaults=last??saved
  const [mode,setMode]=useState(defaults?'自定权重':'优先级推荐')
  const [o,set]=useState<WeekOptions>(()=>({
    date:weekStart(today,question),weights:defaults?.weights??suggested,habits:last?.habits??{},cap:defaults?.cap??0,reserve:defaults?.reserve??15,expert:false,
    weekdays:last?.weekdays??!!preferences?.weekdays,
    window:scheduleRanges(question).window||last?.window||(preferences?preferences.start+'-'+preferences.end:'09:00-12:00、14:00-18:00')
  }))
  const [error,setError]=useState('')
  const habits=getPlanMeta(projects).checkinTasks.filter(h=>Array.from({length:7},(_,i)=>offset(o.date||today,i)).some(d=>isCheckinActive(h,d)))
  const total=list.reduce((sum,p)=>sum+(o.weights[p.id]||0),0)
  function update(patch:Partial<WeekOptions>){set({...o,...patch});setError('')}
  function submit(){
    const ranges=scheduleRanges(o.window)
    if(!o.date||o.date<today||!ranges.count||ranges.count>8||ranges.rest.trim()||ranges.window.split('、').some(w=>w.slice(0,5)>=w.slice(6)||w.split('-').some(t=>!/^([01]\d|2[0-3]):[0-5]\d$/.test(t)))) return setError('请检查开始日期和可用时段，例如 09:00-12:00、14:00-18:00')
    if(!total&&!habits.some(h=>o.habits[h.id]?.minutes)) return setError('至少选择一个项目或打卡')
    const weights=Object.fromEntries(list.map(p=>[p.id,o.weights[p.id]||0]))
    const selected=Object.fromEntries(habits.filter(h=>o.habits[h.id]?.minutes).map(h=>[h.id,o.habits[h.id]]))
    const options={...o,weights,habits:selected,window:ranges.window}
    if(userId && (remember||saved)){
      try{saveWeekDefaults(userId,remember?options:undefined)}
      catch{return setError('无法保存周计划偏好，请检查浏览器存储权限')}
    }
    confirm(options)
  }
  return <Modal title="安排这一周" onClose={close}><div className="week-setup">
    {(review.count>0||review.missed.length>0)&&<details className="ai-op-note" open={review.buffer||undefined}>
      <summary>执行复盘 · 近 7 天完成 {review.count} 项{review.missed.length>0?' · '+review.missed.length+' 项过期未完成':''}</summary>
      <p>{review.summary}。仅统计当前非暂停、非归档项目的普通任务。</p>
      {review.missed.length>0&&<><b>最后一个排期已过，仍未完成</b><ul>{review.missed.map((item,i)=><li key={i}>{item}</li>)}</ul></>}
      {review.buffer&&o.reserve<25&&<button type="button" className="text-btn" onClick={()=>update({reserve:25})}>过半实测任务超时，改为每天预留 25%</button>}
    </details>}
    <label>从哪天开始<input type="date" min={today} value={o.date} onChange={e=>update({date:e.target.value})}/></label>
    <label>每天可用时段<input value={o.window} onChange={e=>update({window:e.target.value})}/></label>
    <small>保留已有排程{preferences?.breaks?.length?' · 固定休息 '+preferences.breaks.map(b=>b.start+'–'+b.end).join('、'): ' · 用顿号分隔多个时段，避开用餐和休息'}</small>
    <div className="week-line"><span>项目分配</span><Select aria-label="项目分配" value={mode} onChange={e=>{
      const v=e.target.value;setMode(v)
      if(v==='优先级推荐') update({weights:suggested})
      if(v==='均衡推进') update({weights:Object.fromEntries(list.map(p=>[p.id,1]))})
      if(v==='单项目') update({weights:list.length?{[list[0].id]:1}:{}})
    }}>{['优先级推荐','单项目','均衡推进','自定权重'].map(v=><option key={v} value={v}>{v}</option>)}</Select></div>
    <small>高权重项目先排，完成后优先把额度转给其他重点项目。保留已有时段，只补未排完的工时。</small>
    {list.map(p=><div key={p.id} className="week-line"><label><input type={mode==='单项目'?'radio':'checkbox'} name="project" checked={!!o.weights[p.id]} onChange={e=>update({weights:mode==='单项目'?{[p.id]:1}:{...o.weights,[p.id]:e.target.checked?1:0}})}/> {p.title}</label>
      {mode==='自定权重'&&!!o.weights[p.id]&&<input aria-label={p.title+'权重'} type="number" min="0" max="100" value={o.weights[p.id]} onChange={e=>update({weights:{...o.weights,[p.id]:Math.max(0,Math.min(100,Number(e.target.value)))}})}/>}
      <b>{Math.round(100*(o.weights[p.id]||0)/(total||1))}%</b></div>)}
    <div className="week-line"><span>每天预留</span><Select aria-label="每天预留" value={o.reserve} onChange={e=>update({reserve:+e.target.value})}>{[25,15,5,0].map(v=><option value={v} key={v}>{v}%</option>)}</Select></div>
    <div className="week-line"><span>单任务每天最多</span><Select aria-label="单任务每天最多" value={o.cap} onChange={e=>update({cap:+e.target.value})}><option value="0">按权重 · 3 / 6 小时</option>{[90,180,240,360,540].map(v=><option key={v} value={v}>{v/60} 小时</option>)}</Select></div>
    <small>{o.cap?'达到单任务上限后，后续任务仍须等待前序完成。':'每项每天最多 3 小时，单项目或权重占比达到 70% 的项目放宽到 6 小时。已有安排计入上限。'}</small>
    <label><input type="checkbox" checked={o.weekdays} onChange={e=>update({weekdays:e.target.checked})}/> 周末不排项目任务</label>
    {!!habits.length&&<><b>每日打卡</b><small>仅安排有效日期。确认排期时，未关联的打卡会各创建一个关联的收集箱任务，不会自动打卡。</small></>}
    {habits.map(h=>{
      const cfg=o.habits[h.id]??{minutes:0,start:''}
      function change(minutes:number,start:string){update({habits:{...o.habits,[h.id]:{minutes,start}}})}
      return <div className="week-line" key={h.id}><span>{h.title}</span><Select aria-label={h.title+'时长'} value={cfg.minutes} onChange={e=>change(+e.target.value,cfg.start)}>
        <option value="0">不占时间</option>{[15,30,45,60,90].map(n=><option key={n} value={n}>{n} 分钟</option>)}</Select>
        {!!cfg.minutes&&<Select aria-label={h.title+'开始时间'} value={cfg.start} onChange={e=>change(cfg.minutes,e.target.value)}><option value="">灵活</option>{Array.from({length:96},(_,n)=>new Date(n*900000).toISOString().slice(11,16)).map(t=><option key={t} value={t}>{t}</option>)}</Select>}</div>
    })}
    {userId&&<label><input type="checkbox" checked={remember} onChange={e=>setRemember(e.target.checked)}/> 在此设备记住项目权重、每日预留和单任务上限</label>}
    {saved&&!remember&&<small>生成预览时清除已保存的周计划偏好。</small>}
    <label><input type="checkbox" checked={o.expert} onChange={e=>update({expert:e.target.checked})}/> 请 AI 复核重点任务（最多 3 次模型调用）</label>
    <small>{o.expert?'仅发送匿名工时、优先级和日期摘要。':'本地排程不消耗 DeepSeek Token，候选会保存到云端对话。'}</small>
    {error&&<span role="alert">{error}</span>}
    <button type="button" className="primary-btn" onClick={submit}>生成七天预览</button>
  </div></Modal>
}
