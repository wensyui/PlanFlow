import type { PlannedSlot, Project } from '../../../types'
import { dateFromDayNumber, dateToDayNumber, isDateString, localDateTimeString, minutesOfDay } from '../../../date'
import { getPlanMeta } from '../../meta'
import { taskSlots, withTaskSlots } from '../../plan'
import { schedulableProjects } from '../../schedulePlan'
import { extractItem, type PlanningIntent } from './compoundPlan'
import { matchPlanningItems, type PlanningRef } from './planningMatch'
import { dailyBreaks, type PlanningPreferences } from './preferences'

type TaskRef=Extract<PlanningRef,{kind:'task'}>
type Block=PlannedSlot & {title:string;ref:TaskRef;reason:string}
type Window={start:string;end:string}
const periods={morning:['00:00','12:00'],afternoon:['12:00','18:00'],evening:['18:00','24:00'],day:['00:00','24:00']}
const max=(a:string,b:string)=>a>b?a:b
const min=(a:string,b:string)=>a<b?a:b
const overlaps=(a:Window,b:Window)=>a.start<b.end && b.start<a.end
const identity=(ref:TaskRef)=>JSON.stringify([ref.projectId,ref.stageId,ref.taskId])
export const slotKey=(b:Pick<Block,'ref'|'start'|'end'>)=>JSON.stringify([identity(b.ref),b.start,b.end])
const lengthOf=(slot:Window)=>minutesOfDay(slot.end)-minutesOfDay(slot.start)

function availability(window:Window,busy:Window[]){
  const gaps:Window[]=[]
  let cursor=window.start
  for(const slot of busy.filter(s=>overlaps(s,window)).sort((a,b)=>a.start.localeCompare(b.start))){
    if(slot.start>cursor) gaps.push({start:cursor,end:slot.start})
    cursor=max(cursor,slot.end)
  }
  if(cursor<window.end) gaps.push({start:cursor,end:window.end})
  return {gaps,minutes:gaps.reduce((sum,g)=>sum+lengthOf(g),0)}
}

const normalizeName=(s:string)=>s.toLowerCase().replace(/[\s「」的]/g,'')
export function afterTaskPlan(source:string,today:string,projects:Project[]):PlanningIntent|string|undefined {
  const text=source.replace(/[\s。！!，,、]/g,'')
    .replace(/^(?:嗯)?我(?:想要?|准备|打算|计划)(?=今天|明天)/,'')
    .replace(/^(今天|明天)(上午|下午|晚上)我(?:想要?|准备|打算|计划)/,'$1$2')
    .replace(/^(今天|明天)(上午|下午|晚上)(?!完成|做完)(.+?)结束(之?后)/,'$1$2完成$3$4')
  const match=text.match(/^(?:嗯|好的?)?(今天|明天)(?:我)?(?:打算|想要?|准备|计划)?在?(上午|下午|晚上)(?:做完|完成)(.+?)(?:之?后)(?:先)?休息(.+?)(?:之后再?|然后再?|再|接着)(?:进行|做|开始)?(.+)$/)
  if(!match||/[?？吗]|不要|取消|如果|能否|是否|分析|查询|模拟|假如|看看|能不能|可不可以/.test(text)) return
  const [,when,period,prior,pause,next]=match
  const date=when==='今天'?today:dateFromDayNumber(dateToDayNumber(today)!+1)
  const part=period==='上午'?'morning':period==='下午'?'afternoon':'evening'
  const [from,to]=periods[part]
  const rest=extractItem(pause), work=extractItem(next)
  if(rest.title||!rest.minutes||!work.title) return '请补充休息时长、接下来的任务名称和工作时长。'
  const tasks=schedulableProjects(projects).flatMap(p=>p.stages.flatMap(s=>s.tasks.map(t=>({p,s,t}))))
  const slots=tasks.flatMap(({t})=>taskSlots(t).filter(b=>b.end>date+'T'+from&&b.end<date+'T'+to).map(b=>({t,b})))
  const exact=slots.filter(({t})=>normalizeName(t.title)===normalizeName(prior))
  const anchors=exact.length?exact:slots.filter(({t})=>normalizeName(prior)==='文献阅读'&&normalizeName(t.title)==='文献调研')
  if(anchors.length!==1) return '无法唯一确定「'+prior+'」的结束时间，请核对当天的排程。'
  const {t:anchor,b}=anchors[0]
  const key=normalizeName(work.title).replace(/工作$/,'').replace(/阶段$/,'')
  const targets=tasks.filter(({p,t})=>{
    const title=normalizeName(t.title), project=normalizeName(p.title)
    const name=project&&key.startsWith(project)?key.slice(project.length):key
    return key===title||name===title||(name!==key&&/^\d+(?:\.\d+)*$/.test(name)&&title.match(/^\d+(?:\.\d+)*/)?.[0]===name)
  })
  const unresolved=targets.length!==1
  const target=targets[0]
  const start=minutesOfDay(b.end)+rest.minutes
  if(start>=1440) return '休息后已跨天，请重新指定日期和时间。'
  return {source,scope:{date,period:part,start:String(Math.floor(start/60)).padStart(2,'0')+':'+String(start%60).padStart(2,'0')},
    mode:'append',taskSource:'specified',ordered:true,simulate:false,preserve:[],removeFromSchedule:[],missing:[],
    anchor:{taskId:anchor.id,title:anchor.title,end:b.end,rest:rest.minutes},
    constraints:[anchor.title+' '+b.end.slice(11,16)+' 结束，随后预留 '+rest.minutes+' 分钟休息'],
    conversational:true,items:[unresolved?work:{title:target.t.title,minutes:work.minutes,
      ref:{kind:'task',projectId:target.p.id,stageId:target.s.id,taskId:target.t.id}}]}
}

// Pure preview. A released slot can become a planning input, never a task deletion.
export function simulateRelease(plan:PlanningIntent,projects:Project[],prefs?:PlanningPreferences,now=localDateTimeString()){
  const {scope}=plan
  const date=scope.date
  const stop=(error:string)=>({ok:false as const,error})
  if(!date || !isDateString(date)) return stop('请先指定规划日期')
  if(plan.missing.length) return stop(plan.missing.join('；'))
  if(date<now.slice(0,10)) return stop('该日期已过去，原排程保持不变')
  const [from,to]=periods[scope.period??'day']
  const stamp=(t:string)=>date+'T'+t
  // In an adjustment the requested time is the destination, not the original slot.
  const range=plan.mode==='adjust'?{start:stamp(from),end:stamp(to)}:
    {start:stamp(max(from,scope.start??from)),end:stamp(min(to,scope.end??to))}
  if(range.start>=range.end) return stop('指定的起止时间与时段不一致')
  const limit=prefs?.end??'24:00'
  const endLimit=plan.timing?.extendTo && /^([01]\d|2[0-3]):[0-5]\d$/.test(plan.timing.extendTo)?max(limit,plan.timing.extendTo):limit
  const window={start:max(now,max(range.start,stamp(prefs?.start??'00:00'))),end:min(range.end,stamp(endLimit))}
  if(window.start>=window.end) return stop('该时段已结束或不在可用时间偏好内，原排程保持不变')

  const meta=getPlanMeta(projects)
  const active=new Set(schedulableProjects(projects))
  if(plan.anchor){
    const a=plan.anchor
    const slots=[...active].flatMap(p=>p.stages.flatMap(s=>s.tasks.flatMap(t=>taskSlots(t).map(b=>({t,b})))))
    if(!slots.some(({t,b})=>t.id===a.taskId&&b.end===a.end)||!scope.start||!a.end.startsWith(date+'T')||
      minutesOfDay(stamp(scope.start))<minutesOfDay(a.end)+a.rest) return stop('前一项日程已变化或休息时间不足，请重新核对')
    if(slots.some(({b})=>b.start<stamp(scope.start!)&&b.end>a.end)) return stop('预留休息时间内已有安排，请重新核对')
  }
  const scoped=(plan.preserve.length||plan.removeFromSchedule.length)?projects.filter(p=>active.has(p)).map(p=>({...p,stages:p.stages.map(s=>({...s,
    tasks:s.tasks.filter(t=>taskSlots(t).some(slot=>overlaps(slot,range)))
  }))})):[]
  const preserve=new Set<string>(),remove=new Set<string>(),requested=new Set<string>()
  for(const [titles,dest] of [[plan.preserve,preserve],[plan.removeFromSchedule,remove]] as const){
    if(!titles.length) continue
    const matches=matchPlanningItems({...plan,items:titles.map(title=>({title,minutes:null}))},scoped)
    for(const [i,m] of matches.entries()){
      const candidate=m.selected??(m.choices.length===1?m.choices[0]:undefined)
      if(candidate?.ref.kind!=='task') return stop('请核对「'+titles[i]+'」，范围内没有唯一匹配的排程')
      dest.add(identity(candidate.ref))
    }
  }
  const matches=matchPlanningItems(plan,projects)
  for(const m of matches){
    if(m.kind==='stale'||m.kind==='choose'||m.kind==='duplicate'||m.kind==='missing'||m.kind==='blocked') return stop(m.reason??'请先核对清单')
    if(m.selected?.ref.kind==='task') requested.add(identity(m.selected.ref))
  }
  for(const id of remove) if(preserve.has(id)||requested.has(id)) return stop('同一任务要求移出又保留或安排，请核对')
  if(plan.constraints.some(c=>/^(?:除了|不影响|不要动|不要改|不改|不动)/.test(c.trim()))) return stop('请用“保留 + 任务名”明确需要保护的安排')
  const preserveOthers=plan.constraints.some(c=>/^(其他|其余)(安排|任务|排程)?(不变|保持不变|不动|照旧)/.test(c.trim()))
  const released:Block[]=[],kept:Block[]=[]
  const requeueIds=new Set<string>()
  const replaceable:Block[]=[]
  const overrides=new Set(plan.replaceSlots)
  const sameDay={start:stamp('00:00'),end:stamp('24:00')}
  const askExisting=plan.conversational&&plan.mode==='append'&&!/再加|新增|补充|追加|再安排/.test(plan.source)
  const pending:{key:string;title:string;slots:Window[];editable:Window[]}[]=[]
  const simulated=projects.map(p=>!active.has(p)?p:{...p,stages:p.stages.map(s=>({...s,tasks:s.tasks.map(t=>{
    const slots=taskSlots(t)
    if(!slots.length) return t
    const ref:TaskRef={kind:'task',projectId:p.id,stageId:s.id,taskId:t.id}
    const id=identity(ref)
    const protect=(slot:Window,bounds:Window)=>
      slot.start<bounds.start||slot.end>bounds.end?'跨越范围边界':
      slot.end<=now?'已过去':slot.start<=now?'时间块进行中':
      t.status==='done'?'已完成':t.timeLocked?'时间已锁定':
      t.id===meta.activeTimer?.taskId||t.id===meta.activePomodoro?.taskId?'计时或专注中':
      preserve.has(id)||preserveOthers&&!requested.has(id)&&!remove.has(id)?'指定保留':''
    let modify:string|undefined
    if(askExisting&&requested.has(id)){
      const existing=slots.filter(slot=>overlaps(slot,sameDay))
      if(existing.length){
        const key=JSON.stringify([id,date,existing.map(b=>[b.start,b.end])])
        const editable=existing.filter(slot=>!protect(slot,sameDay))
        const choice=plan.existingSlots?.[key]
        if(choice!=='append'){
          if(choice&&editable.some(slot=>slot.start===choice)) modify=choice
          else pending.push({key,title:t.title,slots:existing,editable})
        }
      }
    }
    const remaining=slots.filter(slot=>{
      if(modify&&slot.start===modify){
        released.push({...slot,ref,title:t.title,reason:'修改原安排'})
        requeueIds.add(id)
        return false
      }
      if(!overlaps(slot,range)) return true
      const protectedBy=protect(slot,range)
      if(!protectedBy&&!requested.has(id)&&(plan.mode==='append'||plan.operation==='move')){
        const block={...slot,ref,title:t.title,reason:'覆盖原安排'}
        replaceable.push(block)
        if(overrides.delete(slotKey(block))){
          released.push(block)
          return false
        }
      }
      const reason=protectedBy||(plan.mode==='append'?'增量保留':
        plan.operation==='move'&&plan.moveFrom&&slot.start!==plan.moveFrom?'未选中的原时段':
        plan.mode==='adjust'&&!requested.has(id)&&!remove.has(id)?'未指定调整':'')
      if(reason){
        kept.push({...slot,ref,title:t.title,reason})
        return true
      }
      const requeue=!remove.has(id)&&(plan.taskSource!=='specified'||requested.has(id))
      if(requeue) requeueIds.add(id)
      released.push({...slot,ref,title:t.title,reason:requeue?'重新安排':'移出本时段'})
      return false
    })
    return remaining.length===slots.length?t:withTaskSlots(t,remaining)
  })}))})
  if(pending.length){
    const existing=pending[0]
    const times=existing.slots.map(b=>b.start.slice(11,16)+'–'+b.end.slice(11,16)).join('、')
    return {ok:false as const,existing,error:'「'+existing.title+'」当天已有 '+times+'。'+
      (existing.editable.length?'修改原安排，还是保留并增加一段？':'原时段受保护，是否保留并增加一段？')}
  }
  if(overrides.size) return stop('要覆盖的安排已变化，请重新核对。')
  if(plan.operation==='move'){
    const moving=released.filter(b=>requested.has(identity(b.ref)))
    if(moving.length>1) return {ok:false as const,error:'当天有多个时间块，要移动哪一段？',moveOptions:moving}
    if(!moving.length) return stop('当天没有可移动的时间块，请核对原安排。')
    if(plan.items.length!==1||!plan.scope.start) return stop('请一次移动一个任务，并指定开始时间。')
  }
  if(plan.operation==='overwrite'&&kept.length) return stop('覆盖范围内有受保护或跨边界的安排「'+kept[0].title+'」，请调整时间范围。')
  released.sort((a,b)=>a.start.localeCompare(b.start))
  kept.sort((a,b)=>a.start.localeCompare(b.start))
  const breaks=dailyBreaks(date,prefs?.breaks).filter(s=>overlaps(s,range))
  const reserved=[...breaks,...kept]
  const before=availability(window,[...reserved,...released])
  const after=availability(window,reserved)
  const queue:PlanningIntent['items']=[]
  const byId=new Map<string,number>()
  for(const block of released){
    const id=identity(block.ref)
    if(!requeueIds.has(id)||requested.has(id)) continue
    const index=byId.get(id)
    if(index===undefined){
      byId.set(id,queue.length)
      queue.push({title:block.title,ref:block.ref,minutes:lengthOf(block)})
    }else queue[index].minutes=(queue[index].minutes??0)+lengthOf(block)
  }
  const protectedIds=new Set(kept.map(b=>identity(b.ref)))
  for(const [i,item] of plan.items.entries()){
    const ref=matches[i].selected?.ref
    if(ref?.kind==='task'){
      const id=identity(ref)
      if(preserve.has(id)||plan.mode!=='append'&&protectedIds.has(id)&&!requeueIds.has(id)) continue
    }
    const match=matches[i]
    let minutes=match.minutes
    if(ref?.kind==='task' && (match.source==='原排程'||(plan.operation==='move'||askExisting)&&item.minutes===null) && requeueIds.has(identity(ref))){
      // Exclude protected slots of the same task from the fallback duration.
      minutes=released.filter(b=>identity(b.ref)===identity(ref)).reduce((sum,b)=>sum+lengthOf(b),0)
    }
    queue.push({...item,ref:ref??item.ref,minutes})
  }
  return {ok:true as const,range,window,projects:simulated,released,kept,breaks,before,after,queue,replaceable}
}
