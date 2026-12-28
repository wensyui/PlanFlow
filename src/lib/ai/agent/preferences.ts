export const breakLabels={lunch:'午餐与午休',dinner:'晚餐',free:'自由休息',other:'其他固定安排'}
export interface DailyBreak { start: string; end: string; purpose?: keyof typeof breakLabels }

export function dailyBreaks(date: string, breaks: DailyBreak[] = []) {
  return breaks.map(b => ({ start: date + 'T' + b.start, end: date + 'T' + b.end }))
}

export interface PlanningPreferences {
  breaks?: DailyBreak[]
  start: string
  end: string
  weekdays: boolean
}

export function validPreferences(value: unknown): value is PlanningPreferences {
  const p = value as Partial<PlanningPreferences> | null
  const clock = /^(?:[01]\d|2[0-3]):(?:00|15|30|45)$/
  return !!p && typeof p.weekdays === 'boolean' &&
    (p.breaks === undefined || (Array.isArray(p.breaks) && p.breaks.length <= 16 &&
      p.breaks.every(b => b && typeof b.start === 'string' && typeof b.end === 'string' &&
        (b.purpose===undefined || Object.prototype.hasOwnProperty.call(breakLabels,b.purpose)) &&
        clock.test(b.start) && clock.test(b.end) && b.start < b.end))) &&
    typeof p.start === 'string' && clock.test(p.start) && typeof p.end === 'string' && clock.test(p.end) && p.start < p.end
}

const key = (id: string) => 'planflow-planning-preferences-v1:' + id

export function loadPreferences(id: string | null): PlanningPreferences | undefined {
  if (!id) return
  try {
    const stored = JSON.parse(localStorage.getItem(key(id)) || 'null')
    if (validPreferences(stored)) {
      const { start, end, weekdays } = stored
      return { start, end, weekdays, breaks: stored.breaks?.map(({ start, end, purpose }) => purpose?{start,end,purpose}:{start,end}) }
    }
  } catch { return }
}

export function savePreferences(id: string, preferences?: PlanningPreferences) {
  if (preferences) localStorage.setItem(key(id), JSON.stringify(preferences))
  else { localStorage.removeItem(key(id)); saveWeekDefaults(id) }
}

export type MemoryCommand = { kind: 'view' | 'clear' } | { kind: 'save'; value: PlanningPreferences } | { kind: 'help'; message: string }

function parseClock(text: string, inherited = '') {
  const match = text.match(/^(凌晨|早上|上午|中午|下午|傍晚|晚上)?(\d{1,2}|十[一二]?|[一二两三四五六七八九])(?::(\d\d)|[点时](半|一刻|三刻|\d{1,2}分?)?)$/)
  if (!match) return
  const period = match[1] || inherited
  const number = match[2].replace('两','二')
  const digits = '零一二三四五六七八九'
  let hour = /^\d+$/.test(number) ? Number(number) : number.startsWith('十') ? 10 + digits.indexOf(number.slice(1)) : digits.indexOf(number)
  const fraction = match[4]
  const minute = fraction === '半' ? 30 : fraction === '一刻' ? 15 : fraction === '三刻' ? 45 : Number(match[3] || fraction?.replace('分','') || 0)
  if (hour > 23 || minute > 59 || (match[1] && /早上|上午|凌晨/.test(period) && hour > 12)) return
  if (/下午|傍晚|晚上|中午/.test(period) && hour < 12) hour += 12
  if (hour === 12 && /凌晨|晚上/.test(period)) hour = 0
  return { period, time: String(hour).padStart(2,'0') + ':' + String(minute).padStart(2,'0') }
}

export function memoryCommand(input: string, current?: PlanningPreferences): MemoryCommand | undefined {
  const text = input.trim().replace(/^(?:请帮我|请|帮我)/,'').replace(/[。！!？?]+$/,'')
  if (/^(?:查看|显示|看看)(?:我的)?(?:规划)?(?:偏好|记忆)$/.test(text)) return {kind:'view'}
  if (/^(?:清空|清除|忘掉|删除|忘记)(?:我的)?(?:规划)?(?:偏好|记忆)$/.test(text)) return {kind:'clear'}
  const prefix = /^(?:记住|记一下|更新规划记忆|修改规划偏好|设置规划偏好)[：:，, ]*/
  if (!prefix.test(text)) return
  const value: PlanningPreferences = { ...(current ?? {start:'09:00',end:'18:00',weekdays:true}) }
  const help = (message: string): MemoryCommand => ({kind:'help',message})
  const fields = new Set<string>()
  for (const clause of text.replace(prefix,'').split(/[，,；;。]/)) {
    const part = clause.trim().replace(/^(?:我以后|以后我|我|以后)?(?:的)?/,'')
    const compact = part.replace(/\s/g,'').replace(/：/g,':')
    if (!fields.has('weekdays') && /^(?:周末(?:休息|不安排任务|不排任务|也安排任务|也排任务|也可以安排任务|不休息)|跳过周末)$/.test(compact)) {
      value.weekdays = !/也|不休息/.test(compact)
      fields.add('weekdays')
      continue
    }
    if (/^(?:清空|取消|删除)(?:每日|每天)?(?:禁排|休息)时段$/.test(compact)) {
      value.breaks = []
      continue
    }
    const rest = /午休|午睡|吃饭|(?:吃)?[早午晚][餐饭]|休息|禁排|不(?:要)?安排任务|不排任务/g
    const blocked = !!compact.match(rest)
    const timeText = blocked ? compact.replace(rest,'').replace(/时间|时段|固定|是|为|和|并|要/g,'').replace(/^:|:$/g,'') : compact
    const range = timeText.replace(/^(?:每天|每日)?(?:(?:学习|工作|可用|规划)时[间段](?:是|为|改成|改为)?)?(?:从)?/,'')
      .replace(/(?:学习|工作|有空|可用)$/,'').split(/到|至|[-~～—]/)
    if (range.length !== 2 || (!blocked && fields.has('clock'))) return help('未保存。支持每日可用时间、休息时段和周末安排，例如“记住我晚上七点到十点学习，周末休息”。')
    const start = parseClock(range[0])
    const end = parseClock(range[1],start?.period)
    if (!start || !end) return help('请写明起止时间，例如“记住每天 19:00 到 22:00 学习”。')
    if (blocked) {
      const purpose:DailyBreak['purpose']=/晚餐|晚饭/.test(compact)?'dinner':/午餐|午饭/.test(compact)?'lunch':undefined
      const same=(b:DailyBreak)=>b.start===start.time&&b.end===end.time
      if(value.breaks?.some(same)){
        if(purpose) value.breaks=value.breaks.map(b=>same(b)?{...b,purpose}:b)
      }else{
        if ((value.breaks?.length ?? 0) >= 16) return help('最多可设置 16 个休息时段。')
        value.breaks = [...(value.breaks ?? []), {start:start.time,end:end.time,...(purpose?{purpose}:{})}]
      }
      continue
    }
    value.start = start.time
    value.end = end.time
    fields.add('clock')
  }
  return validPreferences(value) ? {kind:'save',value} : help('请按 15 分钟设置同一天的时段，结束时间需晚于开始时间。')
}

type WeekDefaults = Pick<import('./week').WeekOptions,'weights'|'cap'|'reserve'>
const weekKey=(id:string)=>'planflow-week-defaults-v1:'+id

export function saveWeekDefaults(id:string,value?:WeekDefaults){
  if(!value) return localStorage.removeItem(weekKey(id))
  const {weights,cap,reserve}=value
  localStorage.setItem(weekKey(id),JSON.stringify({weights,cap,reserve}))
}

export function loadWeekDefaults(id:string):WeekDefaults|undefined{
  try{
    const {weights,cap,reserve}=JSON.parse(localStorage.getItem(weekKey(id))||'null')
    if(![0,90,180,240,360,540].includes(cap)||![0,5,15,25].includes(reserve)) return
    if(!weights||typeof weights!=='object'||Array.isArray(weights)) return
    if(!Object.values(weights).every(n=>typeof n==='number'&&Number.isFinite(n)&&n>=0&&n<=100)) return
    return {weights,cap,reserve}
  }catch{return}
}

export function projectShares(ids:string[],weights:Record<string,number>={},budget=100){
  const total=ids.reduce((sum,id)=>sum+(weights[id]||0),0)
  const rows=ids.map(id=>({id,value:total?(weights[id]||0)*budget/total:0}))
  const left=budget-rows.reduce((sum,r)=>sum+Math.floor(r.value),0)
  rows.sort((x,y)=>y.value%1-x.value%1)
  return Object.fromEntries(rows.map(({id,value},i)=>[id,Math.floor(value)+(total && i<left?1:0)]))
}

type Shares=Record<string,number>
export function balanceShares(values:Shares,locked:ReadonlySet<string>,id:string,request:number){
  if(locked.has(id)||!Number.isFinite(request)) return values
  const ids=Object.keys(values)
  const available=100-ids.reduce((n,key)=>n+(locked.has(key)?values[key]:0),0)
  const others=ids.filter(key=>key!==id&&!locked.has(key))
  if(!others.length) return values
  const value=Math.min(available,Math.max(0,Math.round(request)))
  const weights=others.some(key=>values[key])?values:Object.fromEntries(others.map(key=>[key,1]))
  return {...values,...projectShares(others,weights,available-value),[id]:value}
}
