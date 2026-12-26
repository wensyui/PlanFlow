import { taskOrder } from '../../taskOrder'
import { dateFromDayNumber,dateToDayNumber } from '../../../date'
import type { Project, PlannedSlot } from '../../../types'
import { isCheckinActive } from '../../checkin'
import { inboxId,inboxStage } from '../../inbox'
import { getPlanMeta } from '../../meta'
import { taskSlots } from '../../plan'
import { schedulableProjects,type SchedulePlanInput } from '../../schedulePlan'
import { dailyBreaks,type PlanningPreferences } from './preferences'

export type WeekOptions={
  date:string; window:string; weights:Record<string,number>; reserve:number; cap:number
  habits:Record<string,{minutes:number;start:string}>; expert:boolean; weekdays:boolean
}
export type Job={projectId:string;stageId:string;taskId:string;earliest:string;due:string;priority:number;minutes:number}
export const offset=(s:string,n:number)=>dateFromDayNumber(dateToDayNumber(s)!+n)
export function weekStart(today:string,text:string){
  return offset(today,text.includes('下周')?7-(dateToDayNumber(today)!+3)%7:1)
}
const stamp=(d:string,m:number)=>d+'T'+String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0')
export function allocate(projects:Project[],jobs:Job[],occupied:PlannedSlot[],date:string,windows:SchedulePlanInput['windows'],prefs?:PlanningPreferences,options?:WeekOptions){
  const order=taskOrder(projects,date)
  const blocks:SchedulePlanInput['blocks']=[]
  const meta=getPlanMeta(projects)
  const links=schedulableProjects(projects).flatMap(p=>p.stages.flatMap(s=>s.tasks.filter(t=>t.checkinId).map(t=>({projectId:p.id,stageId:s.id,taskId:t.id,task:t}))))
  const used=new Map<string,number>()
  const warnings:string[]=[]
  const weight=(j:Job)=>options?.weights[j.projectId]??1
  for(let i=0;i<7;i++){
    const d=offset(date,i)
    const busy=[...occupied.filter(b=>b.start.slice(0,10)<=d&&b.end.slice(0,10)>=d),...dailyBreaks(d,prefs?.breaks)]
    const free=new Set<number>()
    for(let m=0;m<1440;m+=15){
      const start=stamp(d,m),end=stamp(d,m+15)
      if(windows.some(w=>start.slice(11)>=w.start&&end.slice(11)<=w.end)&&!busy.some(b=>b.start<end&&b.end>start)) free.add(m)
    }
    const capacity=Math.floor(free.size*(1-(options?.reserve??0)/100))
    const add=(ref:Pick<Job,'projectId'|'stageId'|'taskId'>,m:number,n:number)=>{
      blocks.push({projectId:ref.projectId,stageId:ref.stageId,taskId:ref.taskId,start:stamp(d,m),end:stamp(d,m+n)})
      for(let k=m;k<m+n;k+=15) free.delete(k)
    }
    const before=free.size
    const habits=meta.checkinTasks.filter(h=>options?.habits[h.id]?.minutes && isCheckinActive(h,d))
      .sort((a,b)=>Number(!!options?.habits[b.id].start)-Number(!!options?.habits[a.id].start))
    for(const h of habits){
      const cfg=options!.habits[h.id]
      const link=links.find(l=>l.task.checkinId===h.id)
      if(meta.checkinRecords.some(r=>r.taskId===h.id&&r.date===d)||link&&taskSlots(link.task).some(b=>b.start.startsWith(d))) continue
      const m=Array.from(free).find(t=>(!cfg.start||stamp(d,t).slice(11)===cfg.start)&&Array.from({length:cfg.minutes/15},(_,k)=>t+k*15).every(t=>free.has(t)))
      if(m===undefined || blocks.length>=84 || link && (link.task.status==='done'||link.task.startDate>d||order.blocker(link.projectId,link.taskId,stamp(d,m)))){
        warnings.push(d.slice(5)+' '+h.title+' 未安排');continue
      }
      if(link) order.add(link.taskId,{start:stamp(d,m),end:stamp(d,m+cfg.minutes)})
      add(link??{projectId:inboxId,stageId:inboxStage,taskId:'@habit:'+h.id},m,cfg.minutes)
    }
    if((options?.weekdays??prefs?.weekdays)&&(dateToDayNumber(d)!+3)%7>=5) continue
    let budget=(capacity-before+free.size)*15
    const daily=new Map<string,number>()
    let previous=''
    // Reserve room for later days even with many fragmented windows.
    const limit=84-(6-i)*10
    for(const m of free){
      if(budget<15||blocks.length>=limit) break
      const start=stamp(d,m)
      const candidates=jobs.filter(j=>j.minutes>0&&!order.blocker(j.projectId,j.taskId,start)&&j.earliest<=d&&(daily.get(j.taskId)??0)<(options?.cap??180))
      const score=(j:Job)=>(used.get(j.projectId)??0)/weight(j)
      candidates.sort((a,b)=>score(a)-score(b)||Number(a.taskId===previous)-Number(b.taskId===previous))
      const j=candidates[0]
      if(!j) continue
      const done=daily.get(j.taskId)??0
      const max=Math.min(90,budget,j.minutes,(options?.cap??180)-done)
      let n=0
      while(n<max&&free.has(m+n)) n+=15
      if(!n) continue
      add(j,m,n)
      order.add(j.taskId,{start,end:stamp(d,m+n)})
      used.set(j.projectId,(used.get(j.projectId)??0)+n)
      daily.set(j.taskId,done+n)
      previous=j.taskId
      j.minutes-=n
      budget-=n
      if(n===90&&options?.reserve) free.delete(m+n)
    }
  }
  blocks.sort((a,b)=>a.start.localeCompare(b.start))
  if(blocks.length===84) warnings.push('已达 84 个时间块上限')
  return {blocks,warnings}
}
