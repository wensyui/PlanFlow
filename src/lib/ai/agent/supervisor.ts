import {remainingMinutes} from '../../taskOrder'
import {allocate,weekStart,type WeekOptions,type Job} from './week'
import type { Project, PlannedSlot } from '../../../types'
import { dateFromDayNumber, dateToDayNumber, minutesOfDay } from '../../../date'
import { taskSlots } from '../../plan'
import { occurrence } from '../../importantDays'
import { buildSchedulePlan, schedulableProjects, type SchedulePlanInput } from '../../schedulePlan'
import type { PlanningPreferences } from './preferences'
import { scheduleRanges } from './nextAction'
import { parseAiActionProposal } from '../actions/protocol'

const day = (s:string) => dateToDayNumber(s)!
const offset = (s:string,n:number) => dateFromDayNumber(day(s)+n)
const clock = (n:number) => String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0')
type Trace = { role:string; result:string }[]

function snapshot(projects:Project[],today:string,includeBooked=false) {
  const occupied:PlannedSlot[] = [], jobs:Job[] = []
  const history:{date:string; estimated:number; actual:number}[]=[]
  let missed=0
  for(const p of schedulableProjects(projects)) for(const s of p.stages) for(const t of s.tasks){
    const slots=taskSlots(t)
    occupied.push(...slots)
    if(p.status!=='active' && p.status!=='todo') continue
    if(t.status==='done' && t.completedAt) history.push({date:t.completedAt.slice(0,10),estimated:t.estimatedHours||0,actual:t.actualHours||0})
    if(t.status!=='todo' && t.status!=='doing') continue
    if(t.checkinId) continue
    if(slots.length){
      if(slots.every(slot=>slot.end.slice(0,10)<today)) missed++
      if(!includeBooked||!remainingMinutes(t,today)) continue
    }
    jobs.push({projectId:p.id,stageId:s.id,taskId:t.id,earliest:[t.startDate,s.startDate,p.startDate].sort().pop()||today,
      due:[t.dueDate,s.endDate,p.endDate].filter(Boolean).sort()[0]||'',priority:['high','medium','low'].indexOf(t.priority),
      minutes:remainingMinutes(t,today)})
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
  planning(ranked:Job[]){
    return ranked.filter(j=>j.minutes).map(j=>({...j}))
  },
  audit(plan:SchedulePlanInput,projects:Project[],today:string){
    const parsed=parseAiActionProposal({type:'schedule.plan',target:{},changes:plan})
    const checked=buildSchedulePlan(projects,plan,today)
    if(!checked.ok) return {error:checked.error}
    if(!parsed.ok) return {error:'排程未通过格式检查'}
    return {action:parsed.value}
  }
}

export function insights(projects:Project[],today:string){
  const data=snapshot(projects,today)
  const ranked=agents.risk(data.jobs,agents.milestones(data.events))
  const top=ranked.find(j=>j.due && ((j.priority===0 && j.due<=offset(today,1)) ||
    (data.events.some(e=>e.projectId===j.projectId&&e.date===j.due)&&j.due<=offset(today,2)) ||
    (j.due>=today&&j.due<=offset(today,1)&&j.minutes>=480)))
  if(!top) return
  const project=projects.find(p=>p.id===top.projectId)!
  const task=project.stages.flatMap(s=>s.tasks).find(t=>t.id===top.taskId)!
  const days=day(top.due)-day(today)
  const when=days<0?'已逾期 '+(-days)+' 天':days===0?'今天到期':days===1?'明天到期':'后天到期'
  return {key:top.taskId+'-'+top.due+'-'+top.priority,title:task.title,reason:project.title+' · '+when+'，尚未安排时间'}
}

export function weekIntent(text:string){
  const ranges=scheduleRanges(text)
  return /^(?:请|帮我|给我|主动|智能|重新|一下|把|的|最近|计划|任务|安排|规划|排程|重排|下周|一周|未来七天|未来7天|未来一周|这周|接下来|给|做|一个|工作|并行|均衡|[，。！\s])+$/u.test(ranges.rest) && /安排|规划|排程|重排/.test(text) && /下周|一周|未来[七7]天/.test(text)
}

export function supervise(projects:Project[],today:string,text:string,prefs?:PlanningPreferences,options?:WeekOptions){
  if(!weekIntent(text)) return
  const ranges=scheduleRanges(text)
  const trace:Trace=[]
  const start=performance.now()
  const record=(role:string,result:string)=>trace.push({role,result})
  const date=options?.date??weekStart(today,text)
  const data=snapshot(projects,today,true)
  const deadlines=agents.milestones(data.events)
  if(data.events.length) record('重要日',deadlines.size+' 个关联项目纳入截止日排序')
  const ranked=agents.risk(data.jobs.filter(j=>!options||options.weights[j.projectId]>0),deadlines)
  record('风险分析',ranked.length+' 项待排任务，按期限和优先级排序')
  const review=agents.review(data.history,today)
  if(review.count) record('执行复盘',review.summary)
  const jobs=agents.planning(ranked)
  record('项目规划',jobs.length+' 项有剩余估时'+(review.buffer?'，近期常超时，建议预留 20% 机动时间':''))
  const window=options?.window||ranges.window||(prefs && prefs.start+'-'+prefs.end)
  if(!window) return {error:'请补充每天的可用时段，例如「重新安排下周计划 09:00-12:00、14:00-17:00」。'}
  const windows=window.split('、').map(w=>{const [start,end]=w.split('-');return {start,end}})
  if(performance.now()-start>250 || data.occupied.length+jobs.length>5000) return {error:"任务较多，请缩小项目范围后重试"}
  const {blocks,warnings}=allocate(projects,jobs,data.occupied,date,windows,prefs,options,today)
  if(warnings.length) record('未安排',warnings.join('\n'))
  if(!blocks.length) return {error:warnings.join('、') || '没有可用空档或可排任务。请检查估时、开始日期与休息偏好，已有排程保持不变。'}
  record('时间管理',blocks.length+' 个时间块，保留已有安排和固定休息')
  const bookedIds=new Set(projects.flatMap(p=>p.stages.flatMap(s=>s.tasks.filter(t=>taskSlots(t).length).map(t=>t.id))))
  const append=blocks.some(b=>bookedIds.has(b.taskId))?true:undefined
  const result=agents.audit({week:true,append,date,windows,blocks},projects,today)
  if(!result.action) return {error:result.error}
  const late=jobs.filter(j=>j.due && blocks.some(b=>b.taskId===j.taskId&&b.start.slice(0,10)>j.due)).length
  const missing=ranked.length-jobs.length
  const partial=jobs.filter(j=>j.minutes).length
  record('方案审核','已检查时段冲突、任务状态和可用时间')
  if(late||partial||missing) record('容量提示',[late&&late+' 项排在期限后',partial&&partial+' 项未排完',missing&&missing+' 项缺少估时'].filter(Boolean).join('，'))
  const ids=Array.from(new Set(blocks.map(b=>b.taskId))).filter(id=>ranked.some(j=>j.taskId===id)).slice(0,8)
  const tasks=ids.map((id,index)=>{
    const j=ranked.find(j=>j.taskId===id)!
    return {index,due:j.due,priority:j.priority,minutes:j.minutes}
  })
  const labels=ids.map(id=>projects.flatMap(p=>p.stages).flatMap(s=>s.tasks).find(t=>t.id===id)?.title)
  const slots=blocks.filter(b=>ids.includes(b.taskId)).map(b=>({index:ids.indexOf(b.taskId),date:b.start.slice(0,10),minutes:minutesOfDay(b.end)-minutesOfDay(b.start)}))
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
    return agents.audit({week:true,append,date,windows,blocks:divided},projects,today).action
  }
  return {action:result.action,trace,context:{tasks,slots},labels,split}
}
import type { AgentReply } from './runtime'
export type Expert='risk'|'planner'|'auditor'
type ExpertCall=(role:Expert,input:string,signal:AbortSignal)=>Promise<AgentReply>

export async function collaborate(team:NonNullable<ReturnType<typeof supervise>>,signal:AbortSignal,call:ExpertCall,show:(rows:Trace)=>void, cache=new Map<string,AgentReply>(), scope=''){
  if(!team.trace || !team.context) return
  const rows=team.trace.slice()
  const controller=new AbortController()
  const stop=()=>controller.abort()
  signal.throwIfAborted()
  signal.addEventListener('abort',stop)
  const timer=setTimeout(stop,35000)
  let stage='',started=0,requests=0,unknown=false
  let tokens=0
  const ask=async(role:Expert,label:string,data:unknown)=>{
    stage=label
    started=performance.now()
    const input=JSON.stringify(data)
    const key=JSON.stringify([scope,role,input])
    const cached=cache.get(key)
    if(cached){
      const v=JSON.parse(cached.reply)
      rows.push({role:label,result:v.note+'（复用）'})
      return v
    }
    if(input.length>1800 || tokens+input.length+500>3200) throw Error('budget')
    controller.signal.throwIfAborted()
    show([...rows,{role:label,result:'正在分析…'}])
    requests++
    const result=await call(role,input,controller.signal).catch(error=>{unknown=true;throw error})
    controller.signal.throwIfAborted()
    if(result.usage.totalTokens==null) unknown=true
    tokens+=result.usage.totalTokens??0
    if(unknown) throw Error('usage')
    const value=JSON.parse(result.reply.trim().replace(/^```(?:json)?\s*|\s*```$/gi,''))
    if(typeof value.note!=='string'||!value.note.trim()||value.note.length>100) throw Error()
    if(role==='risk'&&(!Number.isInteger(value.index)||!team.context.tasks[value.index])) throw Error()
    if(role==='auditor'&&typeof value.approve!=='boolean') throw Error()
    if(role==='planner'&&(!Array.isArray(value.parts)||!value.parts.length||value.parts.length>8||
      !value.parts.every((n:number)=>Number.isInteger(n)&&n>0&&n%15===0)||
      value.parts.reduce((a:number,b:number)=>a+b,0)!==(data as {focus:{minutes:number}}).focus.minutes)) throw Error()
    if(cache.size>=24) cache.clear()
    cache.set(key,{...result,reply:JSON.stringify(value)})
    rows.push({role:label,result:value.note})
    return value
  }
  try{
    const {tasks,slots}=team.context
    const risk=await ask('risk','风险研判',{tasks})
    const focus=tasks[risk.index]
    const plan=await ask('planner','拆解建议',{focus,minutes:slots.filter(s=>s.index===risk.index).map(s=>s.minutes)})
    const audit=await ask('auditor','交叉审核',{focus,parts:plan.parts,slots:slots.filter(s=>s.index===risk.index)})
    const refined=audit.approve && team.split(risk.index,plan.parts)
    if(refined) team.action=refined
    if(refined) rows.push({role:'执行建议',result:'任务「'+team.labels[risk.index]+'」可分为 '+plan.parts.join(' + ')+' 分钟执行，时间块以预览为准'})
    else rows.push({role:'仲裁',result:'拆解未通过，仅保留本地排程'})
  }catch(error){
    signal.throwIfAborted()
    const code=controller.signal.aborted?'整体超时':error instanceof Error && 'code' in error?String(error.code):error instanceof Error&&error.message==='budget'?'预算不足':error instanceof Error&&error.message==='usage'?'用量未知，停止追加调用':'模型返回格式无效'
    rows.push({role:'本地回退',result:stage+' · '+code+' · '+Math.round(performance.now()-started)+'ms，保留本地方案'})
  }finally{
    clearTimeout(timer)
    signal.removeEventListener('abort',stop)
  }
  rows.splice(team.trace.length,0,{role:'模型用量',result:requests+' 次调用 · '+(unknown?'部分用量未知，已记录 ':'')+tokens+' Token'})
  show(rows)
  return team.action
}
