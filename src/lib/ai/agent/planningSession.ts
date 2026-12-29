import type { Project } from '../../../types'
import { bindPlanningItems, matchPlanningItems } from './planningMatch'
import { inboxId } from '../../inbox'
import { feedbackPlan, type assessPlanning } from './planningAdvice'
import { taskSlots } from '../../plan'
import { clock, extractItem, parseCompoundPlan, type PlanningIntent } from './compoundPlan'

import { isDateString, minutesOfDay } from '../../../date'
import { clockLabel } from './scheduleDay'

type Snapshot = Record<string,{title:string; slots:string; status:string; hours:number}>
export interface PlanningSession {
  usage?:import('./intentResolver').PlanningUsage
  original: PlanningIntent
  plan: PlanningIntent
  generation: number|null
  snapshot: Snapshot
  history: string[]
  changes: string[]
  clarification?: string
  focus?:number
  revision: number
}

// Compare the whole selected day. Period boundaries belong to the scheduling engine.
function snapshot(projects:Project[],plan:PlanningIntent):Snapshot {
  const date=plan.scope.date
  const result:Snapshot=Object.create(null)
  const ids=new Set(plan.items.flatMap(i=>i.ref?.kind==='task'?[i.ref.taskId]:[]))
  const names=new Set([...plan.items.map(i=>i.title),...plan.preserve,...plan.removeFromSchedule])
  for(const p of projects){
    if((p.isSystem&&p.id!==inboxId)||p.isTemplate||p.status==='archived') continue
    for(const stage of p.stages) for(const task of stage.tasks){
      const slots=taskSlots(task).filter(s=>date && s.start.slice(0,10)<=date && s.end>date+'T00:00')
        .map(s=>s.start+'–'+s.end).sort().join(', ')
      if(slots||ids.has(task.id)||names.has(task.title)) result[JSON.stringify([p.id,stage.id,task.id])]={
        title:task.title,slots,status:task.status,hours:(task.estimatedHours||0)-(task.actualHours||0)
      }
    }
  }
  return result
}

function differences(old:Snapshot,next:Snapshot) {
  const changes:string[]=[]
  for(const key of new Set([...Object.keys(old),...Object.keys(next)])){
    const a=old[key], b=next[key]
    if(a?.slots && !b?.slots) changes.push(a.title+' 已移出当日排程')
    else if(b?.slots && !a?.slots) changes.push(b.title+' 已加入当日排程')
    else if(a && b && a.slots!==b.slots) changes.push(b.title+' 的排程时间已变化')
    else if(a && !b) changes.push(a.title+' 已不在当前任务范围')
    else if(b && !a) changes.push(b.title+' 已出现在当前任务范围')
    else if(a && b && (a.status!==b.status||a.hours!==b.hours||a.title!==b.title)) changes.push(a.title+' 的任务信息已变化')
  }
  return changes
}

export function planningChanges(session:PlanningSession,projects:Project[]){
  return differences(session.snapshot,snapshot(projects,session.plan))
}

export function startPlanning(plan:PlanningIntent,projects:Project[],generation:number|null):PlanningSession {
  plan=bindPlanningItems(plan,matchPlanningItems(plan,projects))
  return {original:plan,plan,generation,snapshot:snapshot(projects,plan),history:[],changes:[],revision:0}
}

const normalize=(s:string)=>s.replace(/[的，,]/g,'').replace(/投递简历/g,'投简历').replace(/\s/g,'')
function identify(plan:PlanningIntent,name:string,projects:Project[]) {
  const ordinal=name.match(/^第([一二三四五六七八九十]|\d+)(?:个任务|项任务|个|项)?$/)
  if(ordinal){
    const n=Number(ordinal[1])||'零一二三四五六七八九十'.indexOf(ordinal[1])
    return n>=1 && n<=plan.items.length?n-1:-1
  }
  const key=normalize(name)
  const matches=matchPlanningItems(plan,projects)
  const rows=plan.items.map(({title},i)=>({title:normalize(title),minutes:matches[i].minutes,i}))
  const exact=rows.filter(r=>r.title===key)
  const hits=exact.length?exact:rows.filter(r=>key?key.length>=2&&r.title.includes(key):r.minutes===null)
  return hits.length===1?hits[0].i:-1
}

export function selectPlanningMatches(session:PlanningSession,plan:PlanningIntent,projects:Project[]):PlanningSession {
  if(plan.timing===session.plan.timing && plan.items.every((item,i)=>item===session.plan.items[i])) return session
  return {...session,plan,revision:session.revision+1,snapshot:snapshot(projects,plan)}
}

export function revisePlanning(session:PlanningSession,input:string,projects:Project[],today?:string,assessment?:ReturnType<typeof assessPlanning>):PlanningSession|undefined {
  const prior=session.plan
  const awaitingDate=prior.conversational&&!prior.scope.date&&prior.missing.includes('请指定日期')
  const answer=input.trim().replace(/[。！!]+$/,'')
  const text=awaitingDate&&/^(上午|下午|晚上|全天)$/.test(answer)?'今天'+answer:answer
  const items=prior.items.slice()
  const plan:PlanningIntent={...prior,items,replaceSlots:undefined}
  const refresh=/^(?:(?:我)?刚刚?.*(?:拿出去|移出|移除|去掉|删掉|改了|调整了).*|(?:请|帮我)?(?:重新看一下|刷新数据|重新读取|按之前的重新算|重新计算|重新规划|重新生成|重新检查排程))$/.test(text)
  const inherit=text.match(/^(?:重新安排(?:今晚|明晚|今天|明天)?[，,])?((?:其他|其余|没给|没有给).*(?:时长|估时|时间).*)$/)
  const periodOnly=prior.scope.date&&/^(上午|下午|晚上|全天)$/.test(text)
    ?parseCompoundPlan('重新安排'+prior.scope.date+text,prior.scope.date):undefined
  const dateReply=awaitingDate&&today?(text==='今天自动安排'?today:isDateString(text)?text:undefined):undefined
  const scopeOnly=dateReply?{scope:{date:dateReply,period:'day' as const}}:periodOnly??(today && /^(?:改到|改为)?(?:今天|明天|后天|今晚|明晚)(?:上午|下午|晚上|全天)?$/.test(text)
    ?parseCompoundPlan('重新安排'+text.replace(/^改[到为]/,''),today):undefined)
  const inspect=text.match(/^(?:重新检查|检查|查看|看看)(今天|明天|后天|今晚|明晚)(?:的)?(?:原排程|排程|空档|可用时间)$/)
  const sameScope=inspect&&today?parseCompoundPlan('重新安排'+inspect[1],today)?.scope:undefined
  const inspecting=!!sameScope && sameScope.date===prior.scope.date && (!sameScope.period || sameScope.period===prior.scope.period)
  if(!assessment?.slotOptions.some(o=>o.label===text)&&!refresh && !inspecting && !inherit && !scopeOnly && /重新安排|重排|今天|明天|后天|今晚|明晚|查询|看看|记录工时|计时/.test(text)) return
  const current=snapshot(projects,prior)
  const changes=differences(session.snapshot,current)
  const ask=(clarification:string)=>({...session,clarification})
  if(assessment?.slotOptions.length){
    const options=assessment.slotOptions
    const candidates=options.filter(o=>o.label===text||
      (o.label==='保留并增加'&&/^(增加|新增|追加|再加一段)$/.test(text))||
      (o.label.startsWith('修改 ')&&/^(修改|修改原安排|修改原排程)$/.test(text))||
      (o.label.startsWith('覆盖 ')&&text==='覆盖')||
      (/^\d{2}:\d{2}$/.test(text)&&o.label.includes(' '+text+'–')))
    if(candidates.length>1) return ask('请指定要修改的具体时段。')
    if(candidates.length===1){
      if(changes.length) return ask('日程已变化，请先刷新数据后重新选择。')
      return {...session,plan:candidates[0].plan,revision:session.revision+1,clarification:undefined,
        history:[...session.history,text].slice(-30)}
    }
  }
  if(prior.operation==='move'&&assessment&&!assessment.preview.ok&&'moveOptions' in assessment.preview){
    const choices=assessment.preview.moveOptions
    const choice=choices?.find(b=>text===b.start.slice(11,16)||text===b.start.slice(11,16)+'–'+b.end.slice(11,16))
    if(choice){
      if(changes.length) return ask('原排程已变化，请刷新数据后再选择。')
      return {...session,plan:{...plan,moveFrom:choice.start},revision:session.revision+1,clarification:undefined,
        history:[...session.history,text].slice(-30)}
    }
  }
  const promptIndex=assessment?.advice.step==='match'?assessment.advice.index:undefined
  if(promptIndex!==undefined&&assessment){
    const match=assessment.matches[promptIndex]
    const temporary=(match.kind==='temporary'||match.canProposeNew)&&/^(?:新建临时任务|作为临时任务|创建临时任务|新建|创建|都不是，新增临时任务)$/.test(text)
    const ordinal=text.match(/^(?:选|选择)?第?([一二三四五六七八九十\d]+)(?:个|项)?$/)
    const name=normalize(text.replace(/^(?:选|选择)/,'').replace(/的那个$/,'')).toLowerCase()
    const candidates=match.choices.filter(c=>[c.title,c.label,...c.label.split(' · '),c.label+' · '+c.title].some(label=>normalize(label).toLowerCase()===name))
    const index=ordinal?(Number(ordinal[1])||'零一二三四五六七八九十'.indexOf(ordinal[1]))-1:-1
    const choice=ordinal?match.choices[index]:candidates.length===1?candidates[0]:undefined
    if(temporary||choice||ordinal||candidates.length){
      if(changes.length) return ask('候选任务已变化，请先刷新数据。')
      if(!temporary&&!choice) return ask('请按候选项前的序号选择。')
      if(choice?.blocked) return ask(choice.blocked)
      items[promptIndex]={...items[promptIndex],ref:choice?.ref,preferTemporary:!!temporary}
      return {...session,plan,focus:promptIndex,revision:session.revision+1,clarification:undefined,
        history:[...session.history,text].slice(-30),changes,snapshot:snapshot(projects,plan)}
    }
  }
  const addition=text.match(/^(?:再加|加上|追加|再安排)(?:一个|一项)?(.+)$/)
  const remove=text.match(/^(?:去掉|移除|拿掉|不要)(.+?)$|^(.+?)(?:不要了|去掉|移除)$/)
  const first=text.match(/^(?:先做|先完成|先安排)(.+)$|^把(.+?)放到?第一个$/)
  const keepEstimate=prior.conversational&&text.match(/^([^，,]+)[，,]([^，,]+?)(?:按照|按|沿用)(?:原来的?|原有)(?:时长|估时|时间)?$/)
  if(keepEstimate){
    const index=identify(plan,keepEstimate[2],projects)
    if(index<0) return ask('请说明哪项任务沿用原估时。')
    const match=matchPlanningItems(plan,projects)[index]
    if(!match.selected?.minutes) return ask('「'+items[index].title+'」没有可用的剩余估时，请指定时长。')
    const change=extractItem(keepEstimate[1])
    const other=identify(plan,change.title,projects)
    if(!change.minutes||other<0||other===index) return ask('请分别说明两项任务的时长。')
    const first=revisePlanning(session,'第'+(other+1)+'项改为'+change.minutes+'分钟',projects,today,assessment)
    if(!first||first.clarification) return ask('请说明第一项的任务名称和时长。')
    const next=first.plan.items.slice()
    next[index]={...items[index],minutes:null}
    const durations={...first.plan.timing?.durations}
    delete durations[JSON.stringify(items[index].ref??items[index].title)]
    return {...first,plan:{...first.plan,items:next,timing:{...first.plan.timing,durations}},history:[...session.history,text].slice(-30)}
  }
  const duration=text.match(/^(?:把)?([^，,]*?)(?:时长|时间)?(?:要给|给|改成|改为|调为|留出|需要|用|要|为)?\s*((?:半个?小时|[零一二两三四五六七八九十\d.]+(?:个?半?小时半?|分钟|min))+)(?:[，,](?:其他|其余).*)?$/i)
  const feedback=assessment&&feedbackPlan(plan,text,assessment)
  let focus=session.focus
  const move=text.match(/^(?:把)?(.*?)(?:放到|改到|移到|挪到|调到)((?:下午|上午|晚上)?(?:\d{1,2}[:：]\d{2}|[一二两三四五六七八九十\d]+点半?))(?:开始)?$/)
  const rest=prior.anchor&&text.match(/^(?:把)?休息(?:时间)?(?:改为|改成|调为|留)?(.+?)吧?$/)
  const work=text.match(/^(.+?)[，,]?(?:要)?工作(.+?)吧?$/)
  const target=(name:string)=>{
    if(/^(?:它|这个|这项|这个任务|该任务|刚才那个|刚才那项|刚才的任务)?$/.test(name))
      return items.length===1?0:focus??-1
    return identify(plan,name,projects)
  }
  if(rest&&prior.anchor){
    const value=extractItem(rest[1])
    if(!value.minutes||value.title) return ask('请核对休息时长。')
    const a={...prior.anchor,rest:value.minutes}
    const start=minutesOfDay(a.end)+a.rest
    if(start>=1440) return ask('休息后已跨天，请缩短休息时间。')
    plan.anchor=a
    plan.scope={...prior.scope,start:clockLabel(start)}
    plan.constraints=[a.title+' '+a.end.slice(11,16)+' 结束，随后预留 '+a.rest+' 分钟休息',...prior.constraints.slice(1)]
  }else if(move){
    const index=target(move[1])
    if(index<0) return ask('要移动哪一项？请用任务名或序号说明。')
    const start=clock(move[2])
    if(!start) return ask('请核对开始时间。')
    if(!/上午|下午|晚上/.test(move[2])&&move[2].includes('点')&&Number(start.slice(0,2))<12)
      return ask('请说明上午或下午，例如“把它改到下午四点”。')
    if(prior.anchor&&minutesOfDay('2000-01-01T'+start)<minutesOfDay(prior.anchor.end)+prior.anchor.rest)
      return ask('该时间会占用前一项或休息时间，请调整开始时间。')
    focus=index
    items[index]={...items[index],fixedStart:start}
    if(plan.mode==='adjust'&&items.length===1) plan.scope={...prior.scope,start}
  }else if(work){
    const index=target(work[1])
    if(index<0) return ask('请说明是哪一项任务。')
    const value=extractItem(work[2])
    if(!value.minutes||value.title) return ask('请核对工作时长。')
    focus=index
    items[index]={...items[index],minutes:value.minutes}
    const durations={...plan.timing?.durations}
    delete durations[JSON.stringify(items[index].ref??items[index].title)]
    plan.timing={...plan.timing,durations}
  }else if(feedback){
    if('clarification' in feedback) return ask(feedback.clarification)
    const next=feedback.plan
    return {...session,plan:next,revision:session.revision+1,history:[...session.history,text].slice(-30),
      snapshot:snapshot(projects,next),changes,clarification:undefined}
  }
  else if(scopeOnly){
    plan.timing=undefined
    plan.scope={...prior.scope,...scopeOnly.scope}
    if(scopeOnly.scope.period && plan.missing.includes('请明确上午或下午')){
      const pm=['afternoon','evening'].includes(scopeOnly.scope.period)
      const resolve=(v:string)=>pm&&Number(v.slice(0,2))<12?String(Number(v.slice(0,2))+12)+v.slice(2):v
      if(plan.scope.start) plan.scope.start=resolve(plan.scope.start)
      if(plan.scope.end) plan.scope.end=resolve(plan.scope.end)
      plan.missing=plan.missing.filter(m=>m!=='请明确上午或下午')
    }
    plan.missing=plan.missing.filter(m=>m!=='请指定日期' && !(plan.scope.period&&m==='请指定重排时段或明确全天'))
  }else if(inherit){
    if(today && text.startsWith('重新安排')){
      const scope=parseCompoundPlan(text.split(/[，,]/)[0],today)?.scope
      if(scope?.date && scope.date!==prior.scope.date) return
      plan.mode='replace'
      plan.scope={...plan.scope,...scope}
    }
    plan.constraints=[...new Set([...plan.constraints,inherit[1]])]
  }else if(refresh || inspecting || /^(?:其他|其余)不变$/.test(text)){
    // A refresh reports differences without deleting anything from the requested list.
  }else if(!addition && !items.length && plan.missing.includes('请补充事项名称') && duration && duration[1]){
    const item=extractItem(text)
    if(!item.title||!item.minutes) return ask('请补充具体事项，例如“投简历45分钟”。')
    items.push(item)
    plan.missing=plan.missing.filter(m=>m!=='请补充事项名称')
  }else if(addition){
    const item=extractItem(addition[1])
    if(!item.title || item.title==='任务') return ask('请补充新增事项的名称。')
    if(items.some(i=>normalize(i.title)===normalize(item.title))) return ask('清单中已有同名事项，请核对名称。')
    items.push(item)
    if(plan.taskSource==='existing') plan.taskSource='mixed'
    plan.missing=plan.missing.filter(s=>s!=='请补充事项名称')
  }else if(remove||first||duration){
    if(duration && /安排|计划|提醒|任务排程|新建/.test(duration[1])) return
    const ref=(remove?.[1]||remove?.[2]||first?.[1]||first?.[2]||duration?.[1]||'').trim()
    const index=!ref&&duration&&assessment?.advice.step==='duration'&&assessment.advice.index!==undefined
      ?assessment.advice.index:ref?target(ref):identify(plan,ref,projects)
    if(index<0) return ask('无法唯一确定事项，请用序号说明，例如“第二项改为45分钟”。')
    focus=remove?undefined:first?0:index
    if(remove){
      items.splice(index,1)
      if(!items.length && plan.taskSource==='specified') plan.missing=[...plan.missing,'请补充事项名称']
    }else if(first){
      items.unshift(...items.splice(index,1))
      plan.ordered=true
    }else if(duration){
      const minutes=extractItem(duration[2]).minutes
      if(!minutes) return ask('请提供有效时长。')
      items[index]={...items[index],minutes}
      const durations={...plan.timing?.durations}
      delete durations[JSON.stringify(items[index].ref??items[index].title)]
      plan.timing={...plan.timing,durations}
      if(/[，,](其他|其余)(?!不变)/.test(text)) plan.constraints=[...plan.constraints,text.slice(text.search(/[，,]/)+1)]
    }
  }else return
  if(addition) focus=items.length-1
  const bound=bindPlanningItems(plan,matchPlanningItems(plan,projects))
  return {...session,focus,plan:bound,revision:session.revision+1,history:[...session.history,text].slice(-30),
    snapshot:snapshot(projects,bound),changes,clarification:refresh&&!changes.length?'当前数据与上次核对一致。':undefined}
}
