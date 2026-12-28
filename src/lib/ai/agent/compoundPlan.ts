import { dateFromDayNumber, dateToDayNumber, isDateString } from '../../../date'

export interface PlanningIntent {
  source: string
  mode: 'append' | 'adjust' | 'replace'
  scope: {date?:string; period?:'morning'|'afternoon'|'evening'|'day'; start?:string; end?:string}
  taskSource: 'specified' | 'existing' | 'mixed'
  items: {title:string; minutes:number|null; preferTemporary?:boolean; ref?:import('./planningMatch').PlanningRef}[]
  preserve: string[]
  removeFromSchedule: string[]
  constraints: string[]
  missing: string[]
  ordered: boolean
  simulate: boolean
  timing?: {meal?:string; split?:boolean; extendTo?:string; durations?:Record<string,number>; defer?:string[]}
}
const duration = /半个?小时|[零一二两三四五六七八九十\d]+(?:\.\d+)?(?:个?半?小时(?:半)?|分钟|min)/gi
function minutesOf(value: string) {
  if (/^半/.test(value)) return 30
  const raw = value.replace(/个?半?小时半?|分钟|min/i, '').replace('两','二')
  const digit = (v: string) => '零一二三四五六七八九'.indexOf(v)
  const [a,b] = raw.split('十')
  const n = /^\d/.test(raw) ? Number(raw) : b === undefined ? digit(a)
    : (a ? digit(a) : 1) * 10 + digit(b)
  return /小时/.test(value) ? n * 60 + (value.includes('半') ? 30 : 0) : n
}

export function extractItem(part: string) {
  const matches: string[] = part.match(duration) ?? []
  const minutes = matches.reduce((sum, m) => sum + minutesOf(m), 0)
  if (matches.length && (!Number.isInteger(minutes) || minutes <= 0 || minutes > 1440 ||
    /各|或|到\d|[-~～]|至\d/.test(part))) return {title:part, minutes:null}
  const title = (matches.length ? part.replace(/(?:预计|大约|需要|耗时|要给|安排|花|用时|用|给|留出|要|约)\s*(?=半|[一二两三四五六七八九十\d])/, '') : part)
    .replace(duration,'').replace(/^[（(：:\s]+|[（）()：:\s]+$/g,'').trim()
  return {title, minutes:minutes || null}
}

const replace = /重排|重新(?:来|排|安排|规划|制定)|全部重来|原计划不要|改一下.*计划/
const adjust = /(?:改|调|挪|移|换|推迟|提前)(?:到|至|为)|去掉|移除|取消.+排程/
const add = /新增|(?:再|补|增|添)加|加一个|加一项|加上|插入|补充/
const time = /(?:今晚|明晚|今早|明早|早上|上午|下午|晚上|晚)?(?:\d{1,2}[:：]\d{2}|[一二三四五六七八九十\d]{1,3}点半?)/g
function clock(raw:string) {
  const [h,m] = raw.replace(/今晚|明晚|今早|明早|早上|上午|下午|晚上|晚/,'').split(/[:：点]/)
  let hour = minutesOf(h+'分钟')
  const minute = m==='半'?30:Number(m)
  if (/下午|晚/.test(raw) && hour<12) hour+=12
  if (!Number.isInteger(hour) || hour<0 || hour>23 || minute>59) return
  return String(hour).padStart(2,'0')+':'+String(minute).padStart(2,'0')
}
function check(plan:PlanningIntent) {
  const {scope,items,missing,preserve,removeFromSchedule}=plan
  if (!scope.date) missing.push('请指定日期')
  if (plan.mode==='replace' && !scope.period && !scope.start) missing.push('请指定重排时段或明确全天')
  if (scope.start && scope.end && scope.start>=scope.end) missing.push('请核对同一天内的起止时间')
  if (preserve.some(t=>removeFromSchedule.includes(t))) missing.push('同一事项同时要求保留和移除，请核对')
  if (!items.length && plan.taskSource!=='existing') missing.push('请补充事项名称')
  return plan
}

export function parseCompoundPlan(source:string,today:string):PlanningIntent|undefined {
  const day=dateToDayNumber(today)
  const simulate=/如果|假如|模拟|会怎样|会怎么样|试排|先不执行/.test(source)
  if(day===null || /下周|未来[七7]天|不要重排|不要重新|不重新|不安排|不要安排|^(?:查看|看看|查询|列出)|第.+(?:项|段|个任务)改到/.test(source)) return
  if(!simulate && /[?？]|吗|能否|是否|分析|查询|有什么|有哪些|多少|空档|空闲/.test(source)) return
  if(!replace.test(source) && /截止日期|截止时间|到期日|开始日期|结束日期|优先级|任务状态|任务标题|任务描述|提醒时间/.test(source)) return
  const ordered=/先.+(?:再|然后|接着|最后)|依次|按顺序|然后/s.test(source)
  const mode=replace.test(source)?'replace':adjust.test(source)?'adjust':'append'
  if(mode==='append' && /新增|增加|补充/.test(source) && !/计划|排程|安排|今晚|明晚/.test(source)) return
  const explicit=mode!=='append'||add.test(source)&&/安排|计划|今晚|明晚|今天|明天|日程|排程/.test(source)
  if(!explicit && !ordered && !/安排|排程|规划|计划/.test(source)) return
  if(mode==='adjust' && !/到|至|排程|计划|今晚|今天|明天|明晚|日程/.test(source)) return
  if(mode==='adjust' && !source.match(time) && !/排程|计划|今晚|今天|明天|明晚|日程/.test(source)) return

  const dates=source.match(/\d{4}-\d\d-\d\d|今天|明天|后天|今晚|明晚|今早|明早/g)??[]
  if(!dates.length && /^(.{0,4})重新安排[^，。；、]+$/.test(source) && !/计划|任务重新|全部|剩下|今晚|下午|上午|晚上|全天/.test(source)) return
  const resolved=new Set(dates.map(d=>d.includes('-')?d:dateFromDayNumber(day+(d.startsWith('今')?0:d.startsWith('明')?1:2))))
  const periods=new Set((source.match(/早上|上午|中午|下午|晚上|夜间|[今明][晚早]|全天|整天/g)??[]).map(p=>
    /晚|夜/.test(p)?'evening':/早|上午/.test(p)?'morning':/全天|整天/.test(p)?'day':'afternoon'))
  if(!explicit && (!dates.length || resolved.size>1 || periods.size>1)) return
  const scope:PlanningIntent['scope']={}
  const missing:string[]=[]
  if(resolved.size===1 && isDateString([...resolved][0])) scope.date=[...resolved][0]
  if(periods.size===1) scope.period=[...periods][0]
  if(!periods.size && /全部重新来|全部重来|整天重排/.test(source)) scope.period='day'
  if(periods.size>1 || resolved.size>1) missing.push('请分别指定各时段的安排')
  const times=source.match(time)??[]
  if(times[0]){
    scope.start=clock(times[0])
    if(times[1]) scope.end=clock(/晚|下午/.test(times[0]) && !/上午|早|下午|晚/.test(times[1]) ? '晚'+times[1] : times[1])
    if(!scope.start || times.length>2 || times.length===2&&!scope.end) missing.push('请核对时间范围')
    if(times.some(t=>/^[一二三四五六七八九十]+点/.test(t))&&!scope.period) missing.push('请明确上午或下午')
  }
  const items:PlanningIntent['items']=[]
  const constraints:string[]=[],preserve:string[]=[],removeFromSchedule:string[]=[]
  const text=source.replace(time,'').replace(/从到|从至/g,'').replace(/\d{4}-\d\d-\d\d|今天|明天|后天|今晚|明晚|今早|明早|早上|上午|下午|晚上|夜间|全天|整天/g,'')
    .replace(/(?:从)?\s*[-–~～至]\s*/g,'').replace(/(?:会怎么样|会怎样|如果|假如|模拟|[？?])/g,'')
  for(const raw of text.split(/[，,。；;：\n]|然后|接着|最后|再(?!加)/)){
    let part=raw.trim().replace(/^(?:我想要|我想|我要|请|帮我|给我|把|将|的|全部|重新(?:安排|规划|排程|排|来)(?:一下)?|重排|改一下|调整|一下|安排|排程|规划|计划|如下|依次|按顺序|首先|先|只做|改做|\s)+/,'')
    if(!part || /^(?:原计划不要了|剩下的|剩余的|原有的|已有的|所有的|这些|以下)?(?:任务|事项|工作|计划|排程)?(?:重新排|重排|重新安排一下)?$/.test(part)) continue
    if(/^(其他|其余|不要|不动|不改|不影响|除了|没给)/.test(part)){constraints.push(raw.trim());continue}
    if(/(?:保留|不动|保持不变|不变)$/.test(part)){
      preserve.push(...part.replace(/(?:保留|不动|保持不变|不变)$/,'').split(/、|以及|和/).map(t=>t.trim()).filter(Boolean))
      continue
    }
    const target=/^保留/.test(part)?preserve:/^(去掉|拿出去|移除|取消)/.test(part)?removeFromSchedule:null
    part=part.replace(/^(?:保留|去掉|拿出去|移除|取消|再加|新增|加上|加入|增加|补充|加)(?:一个|一项)?/,'')
      .replace(/(?:的?排程|改到|移到|挪到|调到|改为|到|从)$/,'').trim()
    if(!part || /^(一个|一项)?任务$/.test(part)) continue
    for(const name of part.split(/、|以及|和|并且/).map(s=>s.trim()).filter(Boolean)){
      if(target){target.push(name);continue}
      const item=extractItem(name)
      if(item.title) items.push(item)
      else if(items.length && items[items.length-1].minutes===null) items[items.length-1].minutes=item.minutes
      else constraints.push(name)
    }
  }
  if(!explicit && items.length<2) return
  if(mode==='adjust' && !items.length && !removeFromSchedule.length) missing.push('请指定要调整的任务')
  const taskSource=mode==='adjust'?'existing':mode==='replace'?
    !items.length?'existing':/再加|新增|加上|剩下|剩余/.test(source)?'mixed':'specified':'specified'
  if(mode==='replace' && /只做|改做/.test(source)&&!items.length) missing.push('请说明要安排哪些事项')
  return check({source,scope,mode,ordered,items,taskSource,preserve,removeFromSchedule,constraints,missing,simulate})
}
export function readModelIntent(reply:string,local:PlanningIntent):PlanningIntent {
  const data=JSON.parse(reply)
  const fail=():never=>{throw new Error('模型结果无效，已保留原方案')}
  const list=(v:unknown,grounded=true):string[]=>{
    if(!Array.isArray(v)||v.length>60||v.some(s=>typeof s!=='string'||!s.trim()||s.length>200||grounded&&!local.source.includes(s))) return fail()
    return v
  }
  if(!data || !['append','adjust','replace'].includes(data.mode) || !['existing','mixed','specified'].includes(data.taskSource)
    || typeof data.ordered!=='boolean'|| !Array.isArray(data.items)||data.items.length>60 || !data.scope) return fail()
  const {date,period,start,end}=data.scope
  if(date!=null && (typeof date!=='string'||!isDateString(date)) || period!=null && !['morning','afternoon','evening','day'].includes(period)
    || [start,end].some(t=>t!=null && (typeof t!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(t)))) return fail()
  const items=data.items.map(({title,minutes}:PlanningIntent['items'][number])=>{
    list([title])
    if(minutes!==null && (!Number.isInteger(minutes)||minutes<1||minutes>1440)) return fail()
    return {title,minutes}
  })
  const preserve=list(data.preserve),removeFromSchedule=list(data.removeFromSchedule)
  if(local.preserve.some(s=>!preserve.includes(s))||local.removeFromSchedule.some(s=>!removeFromSchedule.includes(s))) return fail()
  const missing=list(data.missing,false)
  if(data.mode!==local.mode) missing.push('模型和本地判断的排程模式不同，请核对')
  return check({source:local.source,simulate:local.simulate||data.simulate===true,mode:data.mode,ordered:data.ordered,
    scope:{date:local.scope.date??date,period:local.scope.period??period,start:local.scope.start??start,end:local.scope.end??end},
    taskSource:data.taskSource,items,preserve,removeFromSchedule,constraints:list(data.constraints),missing})
}
