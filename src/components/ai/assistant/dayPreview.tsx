import type { PlanningIntent } from '../../../lib/ai/agent/compoundPlan'
import { clockLabel } from '../../../lib/ai/agent/scheduleDay'
import type { scheduleDay } from '../../../lib/ai/agent/scheduleDay'

type Timing=NonNullable<PlanningIntent['timing']>
const interval=(s:{start:number;end:number})=>clockLabel(s.start)+'–'+clockLabel(s.end)
export function DayPreview({result,options={},update,end,maxEnd}:{
  result:ReturnType<typeof scheduleDay>; options?:Timing;update:(next:Timing)=>void;end:string;maxEnd:string
}){
  const {rows,issues,warnings,choices,deferred,all,gaps,capacity,required,shortfall,free,complete}=result
  const omitted=options.defer??[]
  if(!all.length) return null
  return <section className="day-preview" aria-label="新时间表">
    <strong>{complete?'新时间表 · 预览':'部分安排 · 待调整'}</strong>
    <p aria-live="polite">可用 {capacity} 分钟 · 需要 {required} 分钟 · {shortfall?'还缺 '+shortfall+' 分钟':'剩余 '+free+' 分钟'}</p>
    {rows.map((row,i)=><div className="day-preview-row" key={i}>
      <time>{interval(row)}</time><span>{row.item.title}</span><small>{row.meal?'复用固定休息':row.end-row.start+' 分钟'}</small>
    </div>)}
    {!!gaps.length&&<p>剩余空档 · {gaps.map(interval).join('、')}</p>}
    {issues.map((v,i)=><div key={i}>未安排 · {v.title} · {v.reason}</div>)}
    {warnings.map((w,i)=><div key={i}>{w}</div>)}
    {!!deferred.length&&<p>本次暂缓 · {deferred.map(i=>i.title).join('、')}（未改期）</p>}
    {choices.map(c=><button type="button" className="secondary-btn" key={c.key} aria-pressed={options.meal===c.key}
      onClick={()=>update({...options,meal:options.meal===c.key?undefined:c.key})}>{options.meal===c.key?'取消复用固定休息':c.label}</button>)}
    <details>
      <summary>调整时长、拆分或暂缓</summary>
      <label><input type="checkbox" checked={!!options.split} onChange={e=>update({...options,split:e.target.checked})}/>允许跨空档拆分任务</label>
      {(end<maxEnd||options.extendTo)&&<label>仅本次延长至 <input type="time" aria-label="仅本次延长至" max={maxEnd} value={options.extendTo??end}
        onChange={e=>update({...options,extendTo:e.target.value||undefined})}/></label>}
      {all.map(({item,key,minutes})=><div key={key} className="day-preview-edit">
        <label>{item.title}（分钟）<input type="number" min={1} max={1440} value={minutes??''} onChange={e=>{
          const durations={...options.durations}
          if(!e.target.value) delete durations[key]
          else durations[key]=Number(e.target.value)
          update({...options,durations})
        }}/></label>
        <button className="text-btn" type="button" onClick={()=>update({...options,defer:omitted.includes(key)?omitted.filter(k=>k!==key):[...omitted,key]})}>
          {omitted.includes(key)?'恢复':'本次暂缓'}</button>
      </div>)}
      <button className="text-btn" type="button" onClick={()=>update({})}>重置本次调整</button>
    </details>
    <small>仅预览，未写入日程。复用的用餐时间不重复计入需求。</small>
  </section>
}
