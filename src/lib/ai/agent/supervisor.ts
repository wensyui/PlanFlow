import type { Project, PlannedSlot } from '../../../types'
import { dateFromDayNumber, dateToDayNumber, minutesOfDay } from '../../../date'
import { taskSlots } from '../../plan'
import { occurrence } from '../../importantDays'
import { buildSchedulePlan, schedulableProjects, type SchedulePlanInput } from '../../schedulePlan'
import { dailyBreaks, type PlanningPreferences } from './preferences'
import { scheduleRanges } from './nextAction'
import { parseAiActionProposal } from '../actions/protocol'

const day = (s:string) => dateToDayNumber(s)!
const offset = (s:string,n:number) => dateFromDayNumber(day(s)+n)
const clock = (n:number) => String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0')
type Job = { projectId:string; stageId:string; taskId:string; earliest:string; due:string; priority:number; minutes:number }
type Trace = { role:string; result:string }[]

function snapshot(projects:Project[],today:string) {
  const occupied:PlannedSlot[] = [], jobs:Job[] = []
  const history:{date:string; estimated:number; actual:number}[]=[]
  let missed=0
  for(const p of schedulableProjects(projects)) for(const s of p.stages) for(const t of s.tasks){
    const slots=taskSlots(t)
    occupied.push(...slots)
    if(p.status!=='active' && p.status!=='todo') continue
    if(t.status==='done' && t.completedAt) history.push({date:t.completedAt.slice(0,10),estimated:t.estimatedHours||0,actual:t.actualHours||0})
    if(t.status!=='todo' && t.status!=='doing') continue
    if(slots.length){
      if(slots.every(slot=>slot.end.slice(0,10)<today)) missed++
      continue
    }
    jobs.push({projectId:p.id,stageId:s.id,taskId:t.id,earliest:[t.startDate,s.startDate,p.startDate].sort().pop()||today,
      due:[t.dueDate,s.endDate,p.endDate].filter(Boolean).sort()[0]||'',priority:['high','medium','low'].indexOf(t.priority),
      minutes:Math.max(0,Math.ceil(((t.estimatedHours||0)-(t.actualHours||0))*4)*15)})
  }
  const events=projects.flatMap(p=>p.isSystem?p.planflowMeta?.importantDays??[]:[])
    .filter(d=>!d.archived && d.mode!=='countup').map(d=>({projectId:d.projectId,date:occurrence(d,today)}))
    .filter(d=>d.date && d.date>=today && d.date<=offset(today,14))
  return {occupied,jobs,history,events,missed}
}

type Data=ReturnType<typeof snapshot>
const agents={
  milestones(events:Data['events']){
    const deadlines=new Map<string,string>()
    for(const e of events) if(e.projectId && e.date && e.date<(deadlines.get(e.projectId)||'9999')) deadlines.set(e.projectId,e.date)
    return deadlines
  },
  risk(jobs:Job[],deadlines:Map<string,string>){
    return jobs.map(j=>({...j,due:[j.due,deadlines.get(j.projectId)].filter(Boolean).sort()[0]||''}))
      .sort((a,b)=>(a.due||'9999').localeCompare(b.due||'9999')||a.priority-b.priority)
  },
  review(history:Data['history'],today:string){
    const recent=history.filter(h=>h.date>=offset(today,-6)&&h.date<=today)
    const measured=recent.filter(h=>h.actual>0&&h.estimated>0)
    const overruns=measured.filter(h=>h.actual>h.estimated).length
    return {count:recent.length,summary:'近 7 天完成 '+recent.length+' 项，'+measured.length+' 项有工时对照，'+overruns+' 项超出估时',
      buffer:measured.length>=3 && overruns>measured.length/2}
  },
  planning(ranked:Job[],buffer:boolean){
    return ranked.filter(j=>j.minutes).map(j=>({...j,minutes:buffer?Math.ceil(j.minutes*1.2/15)*15:j.minutes}))
  },
  time(jobs:Job[],occupied:PlannedSlot[],date:string,windows:SchedulePlanInput['windows'],prefs?:PlanningPreferences){
    const blocks:SchedulePlanInput['blocks']=[]
    for(let i=0;i<7;i++){
      const d=offset(date,i)
      if(prefs?.weekdays && (day(d)+3)%7>=5) continue
      const busy=[...occupied,...dailyBreaks(d,prefs?.breaks)]
      for(let m=0;m<1440;m+=15){
        const start=d+'T'+clock(m),end=d+'T'+clock(m+15)
        if(!windows.some(w=>clock(m)>=w.start && clock(m+15)<=w.end)||busy.some(b=>b.start<end&&b.end>start)) continue
        const j=jobs.find(j=>j.minutes>0 && j.earliest<=d)
        if(!j) break
        const last=blocks[blocks.length-1]
        if(last?.taskId===j.taskId&&last.end===start) last.end=end
        else if(blocks.length===20) return blocks
        else blocks.push({projectId:j.projectId,stageId:j.stageId,taskId:j.taskId,start,end})
        j.minutes-=15
      }
    }
    return blocks
  },
  audit(plan:SchedulePlanInput,projects:Project[]){
    const parsed=parseAiActionProposal({type:'schedule.plan',target:{},changes:plan})
    const checked=buildSchedulePlan(projects,plan)
    if(!checked.ok) return {error:checked.error}
    if(!parsed.ok) return {error:'排程未通过格式检查'}
    return {action:parsed.value}
  }
}

export function insights(projects:Project[],today:string){
  const data=snapshot(projects,today)
  const ranked=agents.risk(data.jobs,agents.milestones(data.events))
  const urgent=ranked.filter(j=>j.due && j.due<=offset(today,3)).length
  const review=agents.review(data.history,today)
  return [urgent && urgent+' 项未排期任务已逾期或将在 3 天内到期',data.missed && data.missed+' 项已过计划时间仍未完成',
    data.events.length && '未来两周有 '+data.events.length+' 个重要日',review.count && review.summary+(review.buffer?'，建议多留 20% 时间':'')].filter(Boolean).join(' · ')
}

export function supervise(projects:Project[],today:string,text:string,prefs?:PlanningPreferences){
  const ranges=scheduleRanges(text)
  if(!/^(?:请|帮我|给我|主动|智能|重新|一下|把|的|最近|计划|任务|安排|规划|排程|重排|下周|未来七天|未来7天|[，。！\s])+$/u.test(ranges.rest) ||
    !/安排|规划|排程|重排/.test(text)||!/下周|未来[七7]天/.test(text)) return
  const trace:Trace=[]
  const start=performance.now()
  const record=(role:string,result:string)=>trace.push({role,result})
  const data=snapshot(projects,today)
  const deadlines=agents.milestones(data.events)
  if(data.events.length) record('重要日',deadlines.size+' 个关联项目纳入截止日排序')
  const ranked=agents.risk(data.jobs,deadlines)
  record('风险分析',ranked.length+' 项待排任务，按期限和优先级排序')
  const review=agents.review(data.history,today)
  if(review.count) record('执行复盘',review.summary)
  const jobs=agents.planning(ranked,review.buffer)
  record('项目规划',jobs.length+' 项有剩余估时'+(review.buffer?'，已增加 20% 缓冲':''))
  const date=offset(today,text.includes('下周')?7-(day(today)+3)%7:1)
  const window=ranges.window||(prefs && prefs.start+'-'+prefs.end)
  if(!window) return {error:'请补充每天的可用时段，例如「重新安排下周计划 09:00-12:00、14:00-17:00」。'}
  const windows=window.split('、').map(w=>{const [start,end]=w.split('-');return {start,end}})
  if(performance.now()-start>250 || data.occupied.length+jobs.length>5000) return
  const blocks=agents.time(jobs,data.occupied,date,windows,prefs)
  if(!blocks.length) return {error:'没有可用空档或可排任务。请检查估时、开始日期与休息偏好，已有排程保持不变。'}
  record('时间管理',blocks.length+' 个时间块，保留已有安排和固定休息')
  const result=agents.audit({week:true,date,windows,blocks},projects)
  if(!result.action) return {error:result.error}
  const late=jobs.filter(j=>j.due && blocks.some(b=>b.taskId===j.taskId&&b.start.slice(0,10)>j.due)).length
  record('方案审核','无时间冲突，'+late+' 项排在期限后，'+(ranked.length-jobs.length+jobs.filter(j=>j.minutes).length)+' 项未排完或缺估时')
  const ids=Array.from(new Set(blocks.map(b=>b.taskId)))
  const tasks=ids.map((id,index)=>{
    const j=ranked.find(j=>j.taskId===id)!
    return {index,due:j.due,priority:j.priority,minutes:j.minutes}
  })
  const labels=ids.map(id=>projects.flatMap(p=>p.stages).flatMap(s=>s.tasks).find(t=>t.id===id)?.title)
  const slots=blocks.map(b=>({index:ids.indexOf(b.taskId),date:b.start.slice(0,10),minutes:minutesOfDay(b.end)-minutesOfDay(b.start)}))
  function split(index:number,parts:number[]){
    const remaining=[...parts]
    const divided=blocks.flatMap(b=>{
      if(b.taskId!==ids[index]) return [b]
      const pieces=[]
      let cursor=minutesOfDay(b.start)
      const end=minutesOfDay(b.end)
      while(cursor<end){
        const size=Math.min(end-cursor,remaining[0]??(end-cursor))
        pieces.push({...b,start:b.start.slice(0,11)+clock(cursor),end:b.start.slice(0,11)+clock(cursor+size)})
        cursor+=size
        if(remaining.length && !(remaining[0]-=size)) remaining.shift()
      }
      return pieces
    })
    if(remaining.length || divided.some(b=>b.taskId===ids[index] && tasks[index].due && b.start.slice(0,10)>tasks[index].due)) return
    return agents.audit({week:true,date,windows,blocks:divided},projects).action
  }
  return {action:result.action,trace,context:{tasks,slots},labels,split}
}
import type { AgentReply } from './runtime'
export type Expert='risk'|'planner'|'auditor'
type ExpertCall=(role:Expert,input:string,signal:AbortSignal)=>Promise<AgentReply>

export async function collaborate(team:NonNullable<ReturnType<typeof supervise>>,signal:AbortSignal,call:ExpertCall,show:(rows:Trace)=>void){
  if(!team.trace || !team.context) return
  const rows=team.trace.slice()
  const controller=new AbortController()
  const stop=()=>controller.abort()
  signal.throwIfAborted()
  signal.addEventListener('abort',stop)
  const timer=setTimeout(stop,18000)
  let tokens=0
  const ask=async(role:Expert,label:string,data:unknown)=>{
    const input=JSON.stringify(data)
    if(input.length>1800 || tokens+input.length+600>6000) throw Error()
    controller.signal.throwIfAborted()
    show([...rows,{role:label,result:'正在分析…'}])
    const result=await call(role,input,controller.signal)
    controller.signal.throwIfAborted()
    tokens+=result.usage.totalTokens??input.length+600
    const value=JSON.parse(result.reply)
    if(typeof value.note!=='string'||!value.note.trim()||value.note.length>100) throw Error()
    rows.push({role:label,result:value.note})
    return value
  }
  try{
    const {tasks,slots}=team.context
    const risk=await ask('risk','风险研判',{tasks})
    if(!Number.isInteger(risk.index)||!tasks[risk.index]) throw Error()
    const focus=tasks[risk.index]
    const plan=await ask('planner','拆解建议',{focus,minutes:slots.filter(s=>s.index===risk.index).map(s=>s.minutes)})
    if(!Array.isArray(plan.parts)||!plan.parts.length||plan.parts.length>8||
      !plan.parts.every((m:unknown)=>typeof m==='number'&&Number.isInteger(m)&&m>0&&m%15===0)||
      plan.parts.reduce((a:number,b:number)=>a+b,0)!==focus.minutes) throw Error()
    const audit=await ask('auditor','交叉审核',{focus,parts:plan.parts,slots:slots.filter(s=>s.index===risk.index)})
    if(typeof audit.approve!=='boolean') throw Error()
    const refined=audit.approve && team.split(risk.index,plan.parts)
    if(refined) team.action=refined
    if(refined) rows.push({role:'执行建议',result:'任务「'+team.labels[risk.index]+'」可分为 '+plan.parts.join(' + ')+' 分钟执行，时间块以预览为准'})
    else rows.push({role:'仲裁',result:'拆解未通过，仅保留本地排程'})
  }catch{
    signal.throwIfAborted()
    rows.splice(team.trace.length)
    rows.push({role:'本地回退',result:'专业分析超时、超出预算或结果无效，仅使用本地审核方案'})
  }finally{
    clearTimeout(timer)
    signal.removeEventListener('abort',stop)
  }
  show(rows)
  return team.action
}
