import type { Project } from '../../../types'
import { dateFromDayNumber,dateToDayNumber } from '../../../date'
import type { PlanningIntent } from './compoundPlan'
import { matchPlanningItems } from './planningMatch'
import type { PlanningPreferences } from './preferences'
import { simulateRelease, slotKey } from './releaseSimulation'
import { scheduleDay, clockLabel } from './scheduleDay'

type Step='scope'|'match'|'duration'|'adjust'|'ready'|'view'|'empty'
export interface PlanningAdvice {step:Step;prompt:string;action:string;index?:number}

export function assessPlanning(plan:PlanningIntent,projects:Project[],prefs:PlanningPreferences|undefined,now:string){
  const matches=matchPlanningItems(plan,projects)
  const preview=simulateRelease(plan,projects,prefs,now)
  const day=preview.ok?scheduleDay(plan,preview,prefs,now):undefined
  const slotOptions:{label:string;plan:PlanningIntent}[]=[]
  if(!preview.ok&&'existing' in preview&&preview.existing){
    const {key,editable}=preview.existing
    const choose=(value:string)=>({...plan,existingSlots:{...plan.existingSlots,[key]:value},replaceSlots:undefined})
    for(const slot of editable) slotOptions.push({label:'修改 '+slot.start.slice(11,16)+'–'+slot.end.slice(11,16),plan:choose(slot.start)})
    slotOptions.push({label:'保留并增加',plan:choose('append')})
  }
  if(plan.conversational&&preview.ok&&day&&!day.complete&&!plan.replaceSlots?.length&&
    day.issues.some(i=>/指定时间不可用|空档不足|没有足够长/.test(i.reason))){
    const blocks=preview.replaceable.filter(b=>b.start<preview.window.end&&b.end>preview.window.start)
      .sort((a,b)=>a.start.localeCompare(b.start))
    // Skip the search if even freeing every movable slot would not suffice.
    const fits=(replaceSlots:string[])=>{
      const next={...plan,replaceSlots}
      const trial=simulateRelease(next,projects,prefs,now)
      if(!trial.ok) return
      const result=scheduleDay(next,trial,prefs,now)
      if(result.complete) return result.rows
    }
    if(blocks.length&&fits(blocks.map(slotKey))){
      const date=preview.range.start.slice(0,11)
      for(let size=1;size<=blocks.length&&!slotOptions.length;size++){
        for(let i=0;i+size<=blocks.length;i++){
          const group=blocks.slice(i,i+size)
          const replaceSlots=group.map(slotKey)
          const rows=fits(replaceSlots)
          if(!rows||!group.every(b=>rows.some(r=>!r.meal&&date+clockLabel(r.start)<b.end&&date+clockLabel(r.end)>b.start))) continue
          const label=group.map(b=>b.start.slice(11,16)+'–'+b.end.slice(11,16)+' '+b.title).join('、')
          slotOptions.push({label:'覆盖 '+label,plan:{...plan,replaceSlots}})
        }
      }
    }
  }
  function advise():PlanningAdvice {
    if(plan.missing.length) return {step:'scope',prompt:plan.missing[0],action:'补充条件'}
    const index=matches.findIndex((m,i)=>m.reason||(plan.conversational&&m.kind==='temporary'&&!plan.items[i].preferTemporary))
    if(index>=0&&plan.conversational){
      const m=matches[index], name='「'+plan.items[index].title+'」'
      if(m.kind==='temporary') return {step:'match',index,prompt:'没找到'+name+'，要新建临时任务并排程吗？',action:'核对事项'}
      if(m.kind==='choose') return {step:'match',index,prompt:name+'指哪一项？可选择或回复项目名。',action:'核对事项'}
    }
    if(index>=0) return {step:'match',index,prompt:'「'+plan.items[index].title+'」'+matches[index].reason,action:'核对事项'}
    if(!preview.ok||!day) return {step:'adjust',prompt:preview.error??'请核对安排',action:'调整范围'}
    const missing=day.all.find(r=>r.minutes===null&&!day.deferred.includes(r.item))
    if(missing){
      const title=missing.item.title
      return {step:'duration',index:plan.items.findIndex(i=>i.title===title),prompt:'「'+title+'」需要多少分钟？',action:'补充时长'}
    }
    if(!day.complete){
      const issue=day.issues[0]
      if(slotOptions.length) return {step:'adjust',prompt:issue.reason+'。要覆盖哪个时段？也可以直接输入新时间。',action:'调整方案'}
      return {step:'adjust',prompt:day.shortfall?'还缺 '+day.shortfall+' 分钟，请调整时长或暂缓部分事项。':
        '「'+issue.title+'」'+issue.reason,action:'调整方案'}
    }
    if(!day.rows.some(row=>!row.meal) && (!preview.released.length||!plan.removeFromSchedule.length)){
      return {step:'empty',prompt:'没有需要写入的变更，可查看空档或补充事项。',action:'查看空档'}
    }
    if(plan.simulate) return {step:'view',prompt:'仅模拟，不会修改日程。',action:'查看模拟结果'}
    return {step:'ready',prompt:'时间表已生成，请核对原排程和新安排。',action:'核对全部变更'}
  }
  const advice=advise()
  return {matches,preview,day,advice,slotOptions:advice.step==='adjust'?slotOptions:[]}
}

// Scope comes from the user's question, never the assistant's answer.
export function queryScope(question:string,today:string){
  const names=question.match(/今天|明天|后天|今晚|明晚|今早|明早|\d{4}-\d\d-\d\d/g)
  const base=dateToDayNumber(today)
  if(!names||names.length!==1||base===null) return
  const name=names[0]
  const date=name.includes('-')?name:dateFromDayNumber(base+(name.startsWith('今')?0:name.startsWith('明')?1:2))
  if(dateToDayNumber(date)===null) return
  const times=question.match(/\b(?:[01]?\d|2[0-3])[:：][0-5]\d\b/g)?.map(s=>s.replace('：',':').padStart(5,'0'))??[]
  if(times.length && (times.length!==2||times[0]>=times[1])) return
  const part=question.match(/上午|早上|下午|晚上|今晚|明晚|今早|明早/g)??[]
  if(part.length>1) return
  const period:PlanningIntent['scope']['period']=/早|上午/.test(part[0]??'')?'morning':part[0]==='下午'?'afternoon':part.length?'evening':'day'
  const label=name+(part[0]&&!name.includes(part[0])?part[0]:'')+(times.length?' '+times.join('–'):'')
  return {label,scope:{date,period,start:times[0],end:times[1]}}
}

export function planFromQuery(target:NonNullable<ReturnType<typeof queryScope>>,projects:Project[],refs:{projectId:string;stageId:string;taskId:string}[]=[]):PlanningIntent{
  const items=refs.map(ref=>{
    const t=projects.find(p=>p.id===ref.projectId)?.stages.find(s=>s.id===ref.stageId)?.tasks.find(t=>t.id===ref.taskId)
    return {title:t?.title??'原任务已失效',ref:{kind:'task' as const,...ref},minutes:null}
  })
  return {source:(items.length?'把查询到的任务安排到':'重新安排')+target.label,scope:target.scope,
    mode:items.length?'append':'replace',taskSource:items.length?'specified':'existing',
    items,ordered:false,simulate:false,missing:[],constraints:[],preserve:[],removeFromSchedule:[]}
}

export function feedbackPlan(plan:PlanningIntent,text:string,assessment:ReturnType<typeof assessPlanning>){
  const {advice,matches,day}=assessment
  const q=text.trim().replace(/[。！!]+$/,'')
  const timing=plan.timing??{}
  const change=(patch:NonNullable<PlanningIntent['timing']>)=>({plan:{...plan,timing:{...timing,...patch}}})
  const ask=(clarification:string)=>({plan,clarification})
  if(/^(?:允许拆分|可以拆分|分开安排|不要拆分|不拆分)$/.test(q)) return change({split:!/^不/.test(q)})
  if(/^(?:使用|用|复用)(?:已有|固定)?(?:晚餐|午餐|休息)(?:时间|时段)?$/.test(q)){
    const choices=day?.choices.filter(c=>!q.includes('晚餐')&&!q.includes('午餐')||c.type===(q.includes('晚餐')?'dinner':'lunch'))
    if(choices?.length!==1) return ask('没有唯一可复用的用餐时段，请核对固定休息和用餐时长。')
    return change({meal:choices[0].key})
  }
  const extend=q.match(/^(?:结束时间)?延长(?:到|至)([01]?\d|2[0-3])[:：]([0-5]\d)$/)
  if(extend){
    const end=extend[1].padStart(2,'0')+':'+extend[2]
    const p=assessment.preview
    if(!p.ok||end<=p.window.end.slice(11)||end>p.range.end.slice(11)) return ask('请指定晚于当前结束时间且在规划范围内的时间。')
    return change({extendTo:end})
  }
  const defer=q.match(/^(?:本次)?(暂缓|恢复安排)(.+)$/)
  if(defer){
    const hits=day?.all.filter(r=>r.item.title===defer[2])
    if(hits?.length!==1) return ask('请用清单里的完整名称指定事项。')
    const key=hits[0].key
    const rest=(timing.defer??[]).filter(s=>s!==key)
    return change({defer:defer[1]==='暂缓'?[...rest,key]:rest})
  }
  const pick=q.match(/^(?:选|选择)(?:第)?([一二三四五六七八九十]|\d+)(?:个|项)?$/)
  if(pick && advice.step==='match' && advice.index!==undefined){
    const n=Number(pick[1])||'零一二三四五六七八九十'.indexOf(pick[1])
    const choice=matches[advice.index].choices[n-1]
    if(!choice||choice.blocked) return ask(choice?.blocked??'请按候选列表中的序号选择。')
    return {plan:{...plan,items:plan.items.map((item,i)=>i===advice.index?{...item,ref:choice.ref}:item)}}
  }
  if(/^(?:重新计算|重新生成|重新规划|按之前的重新算|刷新数据|重新检查排程|重新看一下)$/.test(q)) return
  if(/^(?:查看|看看|重新检查|检查)(?:当前|原有|原|本次)?(?:排程|计划|空档|时间表)$/.test(q)) return {plan}
}
