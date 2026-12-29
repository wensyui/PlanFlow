import { minutesOfDay } from '../../../date'
import { schedulableProjects } from '../../schedulePlan'
import { taskOrder } from '../../taskOrder'
import type { PlanningIntent } from './compoundPlan'
import type { PlanningPreferences } from './preferences'
import type { simulateRelease } from './releaseSimulation'

type Simulation=Extract<ReturnType<typeof simulateRelease>,{ok:true}>
type Item=PlanningIntent['items'][number]
type Span={start:number;end:number}
type Row=Span & {item:Item;meal:boolean}
const length=(s:Span)=>s.end-s.start
const span=(s:{start:string;end:string})=>({start:minutesOfDay(s.start),end:minutesOfDay(s.end)})
export const clockLabel=(n:number)=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0')
export const itemKey=(item:Item)=>JSON.stringify(item.ref??item.title)

function mealType(title:string,at:number){
  const text=title.replace(/[、和及\s]/g,'')
  if(/^(?:做|准备|吃)?晚[饭餐]$/.test(text)) return 'dinner'
  if(/^(?:做|准备|吃)?午[饭餐]$/.test(text)) return 'lunch'
  if(/^(做饭|吃饭|做饭吃饭|用餐)$/.test(text)) return at>=17*60?'dinner':at>=10*60?'lunch':undefined
}

// Allocate atomically per item. A failed split never consumes part of a gap.
function place(gaps:Span[],minutes:number,from:number,split:boolean,fixed?:number){
  const parts:Span[]=[]
  let left=minutes
  for(const gap of gaps){
    const start=Math.max(from,gap.start)
    if(fixed!==undefined && !parts.length && start!==fixed) continue
    const available=gap.end-start
    if(available<=0 || (available<left && (!split||available<15))) continue
    const take=Math.min(available,left)
    parts.push({start,end:start+take})
    left-=take
    if(!left) return parts
  }
  return []
}
function subtract(gaps:Span[],part:Span){
  return gaps.flatMap(g=>part.end<=g.start||part.start>=g.end?[g]:[
    {start:g.start,end:part.start},{start:part.end,end:g.end}
  ].filter(v=>v.start<v.end))
}

export function scheduleDay(plan:PlanningIntent,simulation:Simulation,prefs:PlanningPreferences|undefined,now:string){
  const {projects,window,queue,breaks,kept,range}=simulation
  const date=range.start.slice(0,10)
  const stamp=(m:number)=>date+'T'+clockLabel(m)
  const stampSpan=(p:Span)=>({start:stamp(p.start),end:stamp(p.end)})
  const options=plan.timing
  const live=schedulableProjects(projects)
  const order=taskOrder(live,now.slice(0,10))
  const tasks=new Map(live.flatMap(p=>p.stages.flatMap(s=>s.tasks.map(t=>[t.id,{p,s,t}] as const))))
  const rows:Row[]=[],issues:{title:string;reason:string}[]=[],warnings:string[]=[]
  const choices:{key:string;label:string;type:string}[]=[]
  const deferred:Item[]=[]
  let gaps=simulation.after.gaps.map(span).map(g=>({...g,end:Math.min(g.end,1439)})).filter(g=>length(g)>0)
  const capacity=gaps.reduce((n,g)=>n+length(g),0)
  const all=queue.map(item=>{
    const key=itemKey(item)
    const link=item.ref?.kind==='task'?tasks.get(item.ref.taskId):undefined
    const deadline=link?[link.t.dueDate,link.s.endDate,link.p.endDate].filter(Boolean).sort()[0]:undefined
    return {item,key,link,deadline,minutes:options?.durations?.[key]??item.minutes}
  })
  const pending=all.filter(r=>{
    if(!options?.defer?.includes(r.key)) return true
    deferred.push(r.item)
    return false
  })
  const priority={high:0,medium:1,low:2}
  if(!plan.ordered) pending.sort((a,b)=>(a.deadline??'9999').localeCompare(b.deadline??'9999')||
    priority[a.link?.t.priority??'medium']-priority[b.link?.t.priority??'medium'])
  let cursor=minutesOfDay(window.start)
  let required=0
  let halted=false
  const used=new Set<number>()
  for(const {item,key,link,deadline,minutes} of pending){
    const title=item.title
    function fail(reason:string){
      issues.push({title,reason})
      if(plan.ordered) halted=true
    }
    if(!minutes||!Number.isInteger(minutes)||minutes<1||minutes>1440){fail('请补充有效时长');continue}
    required+=minutes
    if(halted){fail('等待前序事项安排');continue}
    if(link){
      const {p,s,t}=link
      if(t.status==='paused'||p.status==='paused'||p.status==='done'){fail('任务或所属项目已暂停或结束');continue}
      if([p.startDate,s.startDate,t.startDate].some(d=>d && d>date)){fail('尚未到开始日期');continue}
      if(deadline && deadline<date) warnings.push(title+' 已超过期限 '+deadline)
    }
    const fixedStart=item.fixedStart??(plan.mode==='adjust'||(plan.anchor&&item===queue[0])?plan.scope.start:undefined)
    const fixed=fixedStart?minutesOfDay(date+'T'+fixedStart):undefined
    const from=plan.ordered?cursor:minutesOfDay(window.start)
    let meal:Span|undefined
    if(!item.ref && fixed===undefined){
      for(const [i,b] of breaks.entries()){
        const slot=span(b)
        const type=mealType(title,slot.start)
        const purpose=prefs?.breaks?.find(v=>v.start===b.start.slice(11)&&v.end===b.end.slice(11))?.purpose
        if(!type||used.has(i)||slot.start<from||slot.start+minutes>Math.min(slot.end,minutesOfDay(window.end))) continue
        const end=stamp(slot.start+minutes)
        if(kept.some(k=>k.start<end&&k.end>b.start)||breaks.some((other,j)=>i!==j&&other.start<end&&other.end>b.start)) continue
        const option=JSON.stringify([date,key,b.start,b.end])
        if(!purpose) choices.push({key:option,type,label:'本次用 '+clockLabel(slot.start)+'–'+clockLabel(slot.end)+' 安排'+title})
        if(purpose===type || (!purpose && options?.meal===option)){
          meal={start:slot.start,end:slot.start+minutes}
          used.add(i)
          break
        }
      }
    }
    if(meal){
      rows.push({...meal,item,meal:true})
      required-=minutes
      cursor=meal.end
      continue
    }
    const parts=place(gaps,minutes,Math.max(from,fixed??0),!!options?.split && !link?.t.checkinId && item.ref?.kind!=='checkin',fixed)
    if(!parts.length){fail(fixed!==undefined?'指定时间不可用':options?.split?'剩余空档不足':'没有足够长的连续空档');continue}
    if(link){
      const blocker=order.blocker(link.p.id,link.t.id,stamp(parts[0].start))
      if(blocker){fail('须先完成「'+blocker.title+'」');continue}
    }
    for(const part of parts){
      gaps=subtract(gaps,part)
      rows.push({...part,item,meal:false})
      if(link) order.add(link.t.id,stampSpan(part))
      cursor=part.end
    }
  }
  rows.sort((a,b)=>a.start-b.start)
  return {rows,issues,warnings,choices,deferred,all,gaps,capacity,required,shortfall:Math.max(0,required-capacity),
    free:gaps.reduce((n,g)=>n+length(g),0),complete:!issues.length}
}
