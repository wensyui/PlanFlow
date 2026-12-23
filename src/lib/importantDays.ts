import { nextLunarDay } from './lunarDay'
import { isDateString } from '../date'

export const modes = { auto:'自动', countdown:'倒计时', countup:'正计时' }
export const repeats = { none:'不重复', weekly:'每周', monthly:'每月', yearly:'每年', lunar:'每年（农历）' }
export interface ImportantDay {
  id:string
  copiedFrom?:string
  title:string
  date:string
  startDate:string
  mode:keyof typeof modes
  repeat:keyof typeof repeats
  category:string
  icon:string
  color:string
  projectId:string
  note:string
  archived:boolean
  pinned:boolean
  pushEnabled:boolean
  showOnHome:boolean
  showOnCalendar:boolean
  weekdaysOnly:boolean
  includeStartDay:boolean
  reminderDays:number[]
  milestones:number[]
  sortOrder:number
  createdAt:string
  updatedAt:string
}

const str = (v:unknown) => typeof v==='string' ? v.trim() : ''
const numbers = (v:unknown):number[] => Array.isArray(v) ? [...new Set(v.filter(n=>Number.isSafeInteger(n)&&n>=0))] : []
export function normalizeDays(raw:unknown):ImportantDay[] {
  const days:ImportantDay[]=[]
  const ids=new Set<string>()
  if(Array.isArray(raw)) for(const v of raw) {
    if(!v || !str(v.id) || ids.has(v.id) || !str(v.title) || !isDateString(v.date)) continue
    ids.add(v.id)
    days.push({
      id:v.id, ...(str(v.copiedFrom)?{copiedFrom:v.copiedFrom}:{}), title:str(v.title), date:v.date,
      startDate:isDateString(v.startDate)&&v.startDate<v.date?v.startDate:'',
      mode:Object.prototype.hasOwnProperty.call(modes,str(v.mode))?str(v.mode) as ImportantDay['mode']:'auto',
      repeat:Object.prototype.hasOwnProperty.call(repeats,str(v.repeat))?str(v.repeat) as ImportantDay['repeat']:'none',
      category:str(v.category), icon:str(v.icon), color:/^#[\da-f]{6}$/i.test(str(v.color))?v.color:'#6962dd',
      projectId:str(v.projectId), note:str(v.note), archived:v.archived===true, pinned:v.pinned===true,
      weekdaysOnly:v.weekdaysOnly===true, pushEnabled:v.pushEnabled===true, showOnHome:v.showOnHome===true, showOnCalendar:v.showOnCalendar===true, includeStartDay:v.includeStartDay===true,
      reminderDays:numbers(v.reminderDays), milestones:numbers(v.milestones),
      sortOrder:Number.isFinite(v.sortOrder)?v.sortOrder:0, createdAt:str(v.createdAt), updatedAt:str(v.updatedAt)
    })
  }
  return days
}

// Treat local calendar labels as UTC midnights only for arithmetic across DST.
export const distance = (a:string,b:string) => (Date.parse(a)-Date.parse(b))/86400000
export function occurrence(d:ImportantDay, today:string) {
  if(d.repeat==='none'||today<=d.date) return d.date
  if(d.repeat==='lunar') return nextLunarDay(d.date,today)
  if(d.repeat==='weekly') return new Date(Date.parse(today)+((7-distance(today,d.date)%7)%7)*86400000).toISOString().slice(0,10)
  const [year,month]=today.split('-').map(Number)
  const [,original,day]=d.date.split('-').map(Number)
  const yearly=d.repeat==='yearly'
  const candidate=(offset:number)=>{
    const m=(yearly?original:month)+offset
    const last=new Date(Date.UTC(year,m,0)).getUTCDate()
    return new Date(Date.UTC(year,m-1,Math.min(day,last))).toISOString().slice(0,10)
  }
  const next=candidate(0)
  return next>=today?next:candidate(yearly?12:1)
}

// Count weekdays after today through the target, independent of local DST.
export function weekdaysLeft(today:string,date:string) {
  const days=Math.max(0,distance(date,today))
  let count=Math.floor(days/7)*5
  const start=new Date(today).getUTCDay()
  for(let i=1;i<=days%7;i++) if((start+i)%7!==0&&(start+i)%7!==6) count++
  return count
}

export function timing(d:ImportantDay,today:string) {
  const date=occurrence(d,today)
  const left=distance(date,today)
  const elapsed=distance(today,d.date)+Number(d.includeStartDay)
  const up=d.mode==='countup'||(d.mode==='auto'&&left<0)
  const label=up ? today<d.date?'尚未开始':d.includeStartDay?'第 '+elapsed+' 天':'已过 '+elapsed+' 天'
    : left===0?'就是今天':left<0?'已结束':d.weekdaysOnly?'还有 '+weekdaysLeft(today,date)+' 个工作日':'还有 '+left+' 天'
  const milestone=up&&today>=d.date&&d.milestones.includes(elapsed)
  const reminder=milestone?'第 '+elapsed+' 天':d.reminderDays.includes(left)?left?'还有 '+left+' 天':'就是今天':''
  return {date,left,label,reminder,up}
}

export function homeDays(days:ImportantDay[],today:string) {
  return days.filter(d=>d.showOnHome===true&&!d.archived).sort((a,b)=>a.sortOrder-b.sortOrder||Number(b.pinned)-Number(a.pinned)||rank(a,today)-rank(b,today))
}
export function rank(d:ImportantDay,today:string) {
  const t=timing(d,today)
  return t.up||t.left<0?1e7+Math.abs(t.left):t.left
}
