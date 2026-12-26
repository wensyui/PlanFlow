import type {ActiveTimer,TimeEntry} from '../types'
export type Option = {id:string; title:string; project:string; stage:string; done:boolean}
export type Draft = {date:string; minutes:number; start:string; end:string; note:string}
const normalize = (s:string) => s.toLowerCase().replace(/\s/g,'').replace(/毕设/g,'毕业设计').replace(/写论文/g,'论文')
export function rankTasks(options:Option[], query:string, recent:string[]) {
  const q = normalize(query)
  if (!q) return []
  return options.map(t=>{
    const name = normalize(t.title), project = normalize(t.project)
    const score = name===q ? 5 : q.length<2 ? (name.includes(q)||project.includes(q)?1:0) : name.includes(q) ? 4 :
      (project+name).includes(q) || project.includes(q) ? 3 :
      [name,project].some(s=>{
        let i=0
        for(const c of s) if(c===q[i]) i++
        return i===q.length
      }) ? 1 : 0
    return {t,score,order:recent.includes(t.id)?recent.indexOf(t.id):Infinity}
  }).filter(x=>x.score).sort((a,b)=>b.score-a.score || a.order-b.order)
}

function number(s:string):number {
  if(s==='半') return .5
  if(/^[\d.]+$/.test(s)) return Number(s)
  if(s.includes('十')){
    const [a,b]=s.split('十')
    return (a?number(a):1)*10+(b?number(b):0)
  }
  return '零一二三四五六七八九'.indexOf(s.replace('两','二'))
}
function clock(period:string,h:string,m?:string) {
  let hour=number(h)
  if(/下午|晚上/.test(period)&&hour<12) hour+=12
  return [hour,m==='半'?30:m?number(m):0].map(v=>String(v).padStart(2,'0')).join(':')
}
export function parseWork(text:string,today:string,yesterday:string) {
  const s=text.trim().replace(/[。！]$/,'')
  if(/[?？]|不要|取消|如果|假如|计划|明天|后天|前天|上周|下周|是否|能否/.test(s)) return
  const start=s.match(/^开始(?:做|计时\s*)([^，。？！?]+)$/)
  const draft:Draft={date:s.startsWith('昨天')?yesterday:today,minutes:0,start:'',end:'',note:''}
  if(start) return {timer:true,query:start[1],draft}
  const range=s.match(/^(?:昨天|今天)?(上午|下午|晚上)?([\d一二两三四五六七八九十]+)(?:点|:)(半|\d{2})?到(上午|下午|晚上)?([\d一二两三四五六七八九十]+)(?:点|:)(半|\d{2})?(?:在做|做|在)?(.+)$/)
  if(range){
    draft.start=clock(range[1],range[2],range[3])
    draft.end=clock(range[4]||range[1],range[5],range[6])
    return {timer:false,query:range[7],draft}
  }
  const duration=s.match(/^(?:昨天|今天)?(?:做|补录)?(.+?)(?:花了|用了|耗时|用时|花费了|\s+)([\d.零一二两三四五六七八九十半]+)个?(小时|分钟|h|min)$/i)
  if(!duration) return
  draft.minutes=number(duration[2])*(/小时|^h$/i.test(duration[3])?60:1)
  return {timer:false,query:duration[1],draft}
}

export function interval(d:Draft,now=Date.now()){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(d.date) || (!d.start && !Number.isInteger(d.minutes))) return
  const day=new Date(d.date+'T00:00')
  const start=d.start?new Date(d.date+'T'+d.start):day
  const end=d.start?new Date(d.date+'T'+d.end):new Date(+day+d.minutes*60000)
  const seconds=(+end-+start)/1000
  if(!(seconds>0 && seconds<=86400 && +start<=now && (!d.start || +end<=now))) return
  return {seconds,startedAt:start.toISOString(),endedAt:(d.start?end:start).toISOString()}
}

export function hasConflict(entries:TimeEntry[],active:ActiveTimer|null,span:NonNullable<ReturnType<typeof interval>>,durationOnly:boolean,taskId:string,edit?:string){
  const overlaps=(a:string,b:string)=>Date.parse(a)<Date.parse(span.endedAt)&&Date.parse(b)>Date.parse(span.startedAt)
  return entries.some(e=>e.id!==edit&&(!durationOnly&&!e.durationOnly?
    overlaps(e.startedAt,e.endedAt):e.taskId===taskId&&new Date(e.startedAt).toDateString()===new Date(span.startedAt).toDateString()&&e.seconds===span.seconds))
    || (!durationOnly&&!!active&&overlaps(active.startedAt,new Date().toISOString()))
}
