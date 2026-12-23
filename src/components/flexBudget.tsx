import { useState } from 'react'
import type { Project } from '../types'
import { capacity } from '../lib/interrupt'

export function useFlexBudget(projects:Project[],date:string){
  const [prefs,setPrefs]=useState(()=>{
    try {
      const [from,to,percent]=(localStorage.getItem('planflow-day-window')||'').split(',')
      if(from&&to&&from<to&&Number(percent)>=0&&Number(percent)<=100) return {from,to,percent}
    }catch{/* optional preference */}
    return {from:'09:00',to:'18:00',percent:'20'}
  })
  const {from,to,percent}=prefs
  const {total,free}=capacity(projects,date,from,to)
  const target=Math.ceil(total*Number(percent)/100)
  function change(update:Partial<typeof prefs>){
    const next={...prefs,...update}
    setPrefs(next)
    try{localStorage.setItem('planflow-day-window',[next.from,next.to,next.percent].join(','))}catch{/* session only */}
  }
  return {from,to,percent,total,free,target,change}
}

export function FlexBudget({budget,undo}:{budget:ReturnType<typeof useFlexBudget>;undo?:()=>void}){
  const {from,to,percent,total,free,target,change}=budget
  return <div className="flex-budget">
    <details><summary>机动时间<span> · {from}–{to}</span></summary>
      <label>开始 <input type="time" value={from} onChange={e=>change({from:e.target.value})}/></label>
      <label> 结束 <input type="time" value={to} onChange={e=>change({to:e.target.value})}/></label>
      <label> 预留 <input type="number" min="0" max="100" value={percent} onChange={e=>change({percent:String(Math.min(100,Math.max(0,Number(e.target.value))))})}/>%</label>
      <p>按所选时段内的空档计算，仅在此设备保存。目标用于提醒，不限制手动排程。</p>
    </details>
    {total>0?<><progress aria-label="已安排时间" max={total} value={total-free}/><span className={free<target?'overdue':''}>空档 {free} 分钟 · 目标 {target} 分钟{free<target?' · 预留不足':''}</span></>:<span>结束时间需晚于开始时间</span>}
    {undo&&<button className="secondary-btn small" onClick={undo}>撤销紧急排程</button>}
  </div>
}
