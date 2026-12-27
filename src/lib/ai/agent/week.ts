import { taskOrder } from '../../taskOrder'
import { dateFromDayNumber,dateToDayNumber,minutesOfDay } from '../../../date'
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
export function dailyLimit(cap:number|undefined,share:number){
  if(cap) return cap
  return share>=0.7?360:180
}
export type Job={projectId:string;stageId:string;taskId:string;earliest:string;due:string;priority:number;minutes:number}
export const offset=(s:string,n:number)=>dateFromDayNumber(dateToDayNumber(s)!+n)
export function weekStart(today:string,text:string){
  return offset(today,text.includes('下周')?7-(dateToDayNumber(today)!+3)%7:1)
}
const stamp=(d:string,m:number)=>d+'T'+String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0')
export function allocate(projects:Project[],jobs:Job[],occupied:PlannedSlot[],date:string,windows:SchedulePlanInput['windows'],prefs?:PlanningPreferences,options?:WeekOptions,today=date){
  const order=taskOrder(projects,today)
  const blocks:SchedulePlanInput['blocks']=[]
  const meta=getPlanMeta(projects)
  const links=schedulableProjects(projects).flatMap(p=>p.stages.flatMap(s=>s.tasks.filter(t=>t.checkinId).map(t=>({projectId:p.id,stageId:s.id,taskId:t.id,task:t}))))
  const used=new Map<string,number>()
  const warnings:string[]=[]
  const skipped=new Map<string,string[]>()
  const weights=options?.weights??Object.fromEntries(jobs.map(j=>[j.projectId,1]))
  const ids=Object.keys(weights).filter(id=>weights[id]>0)
  const total=ids.reduce((sum,id)=>sum+weights[id],0)
  const cap=(j:Job)=>dailyLimit(options?.cap??180,weights[j.projectId]/total)
  const existing=new Map(projects.flatMap(p=>p.stages.flatMap(s=>s.tasks.map(t=>[t.id,taskSlots(t)] as const))))
  const names=new Map(projects.map(p=>[p.id,p.title]))
  const apportioned=new Map<string,number>()
  let capacitySoFar=0
  const gaps=new Map<string,string[]>()
  const reasons=new Map<string,string>()
  const hours=(n:number)=>n/60+'h'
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
      const prior=link&&m!==undefined?order.blocker(link.projectId,link.taskId,stamp(d,m)):undefined
      const reason=blocks.length>=84?'达到时间块上限':link?.task.status==='done'?'关联任务已完成':
        link&&link.task.startDate>d?'关联任务尚未到开始日':
        m===undefined?(cfg.start?cfg.start+' 起没有连续 '+cfg.minutes+' 分钟空档':'没有连续 '+cfg.minutes+' 分钟空档'):
        prior?'该时段需等待「'+prior.title+'」完成':''
      if(reason||m===undefined){
        const key=h.title+' · '+reason
        const dates=skipped.get(key)??[]
        dates.push(d.slice(5))
        skipped.set(key,dates)
        continue
      }
      if(link) order.add(link.taskId,{start:stamp(d,m),end:stamp(d,m+cfg.minutes)})
      add(link??{projectId:inboxId,stageId:inboxStage,taskId:'@habit:'+h.id},m,cfg.minutes)
    }
    if((options?.weekdays??prefs?.weekdays)&&(dateToDayNumber(d)!+3)%7>=5) continue
    let budget=Math.max(0,capacity-before+free.size)*15
    capacitySoFar+=budget
    if(!ids.length) continue
    // Count work across task switches, including existing slots and check-ins.
    const work=new Set<number>()
    for(const slot of [...occupied,...blocks]){
      if(!slot.start.startsWith(d)) continue
      for(let t=Math.floor(minutesOfDay(slot.start)/15)*15;t<minutesOfDay(slot.end);t+=15) work.add(t)
    }
    const run=(start:number,step:number)=>{
      let length=0
      while(work.has(start+step*length)) length++
      return length*15
    }
    const assignedToday=new Map<string,number>()
    const borrowed=new Map<string,number>()
    let breakMinutes=0
    // Carry rounding only. A transfer after completion must not shrink tomorrow’s smaller shares.
    const quota=new Map(ids.map(id=>[id,0]))
    const deficit=(id:string)=>capacitySoFar*weights[id]/total-(apportioned.get(id)??0)
    for(let n=0;n<budget&&ids.length;n+=15){
      const id=ids.reduce((a,b)=>deficit(a)>=deficit(b)?a:b)
      quota.set(id,quota.get(id)!+15)
      apportioned.set(id,(apportioned.get(id)??0)+15)
    }
    const daily=new Map<string,number>()
    for(const j of jobs){
      const booked=existing.get(j.taskId)?.filter(s=>s.start.startsWith(d))??[]
      daily.set(j.taskId,booked.reduce((sum,s)=>sum+minutesOfDay(s.end)-minutesOfDay(s.start),0))
    }
    let previous=''
    // Reserve room for later days even with many fragmented windows.
    const limit=84-(6-i)*10
    for(const m of free){
      if(budget<15||blocks.length>=limit) break
      const start=stamp(d,m)
      const ready=jobs.filter(j=>j.minutes>0&&j.earliest<=d&&(daily.get(j.taskId)??0)<cap(j)&&!order.blocker(j.projectId,j.taskId,start))
      // A finished project's unused time goes to the highest remaining tier.
      // Temporary blocks are handled only after all ready projects use their quotas.
      const finished=(id:string)=>!jobs.some(j=>j.projectId===id&&j.minutes>0)&&!order.pending(id,start)
      const released=ids.filter(id=>quota.get(id)!>0&&finished(id))
      if(released.length){
        const recipients=ids.filter(id=>!finished(id))
        const highest=Math.max(...recipients.map(id=>weights[id]))
        const top=recipients.filter(id=>weights[id]===highest)
        if(top.length){
          for(const id of released){
            while(quota.get(id)!>0){
              const target=top.reduce((a,b)=>quota.get(a)!<=quota.get(b)!?a:b)
              quota.set(target,quota.get(target)!+15)
              quota.set(id,quota.get(id)!-15)
            }
            reasons.set(id,'可排工时不足，额度已转给其他重点项目')
          }
        }
      }
      const inShare=ready.filter(j=>quota.get(j.projectId)!>0)
      const fallback=!inShare.length
      // A lower-weight project can help, but cannot consume the whole freed day.
      const allowance=(j:Job)=>Math.min(120-(borrowed.get(j.projectId)??0),180-(assignedToday.get(j.projectId)??0))
      const candidates=fallback?ready.filter(j=>allowance(j)>0):inShare
      candidates.sort((a,b)=>weights[b.projectId]-weights[a.projectId]||
        quota.get(b.projectId)!-quota.get(a.projectId)!||Number(b.taskId===previous)-Number(a.taskId===previous))
      const j=candidates[0]
      if(!j){free.delete(m);continue}
      const done=daily.get(j.taskId)??0
      const left=fallback?allowance(j):quota.get(j.projectId)!
      const max=Math.min(budget,j.minutes,cap(j)-done,left)
      const prior=run(m-15,-15)
      let n=0
      while(n<Math.min(max,90-prior)&&free.has(m+n)) n+=15
      if(n && prior+n+run(m+n,15)>90) n-=15
      if(!n){breakMinutes+=15;free.delete(m);continue}
      // Prefer a real break to starting a long task in a spare quarter hour.
      if(n===15&&max>=30&&free.size*15>budget&&Array.from(free).some(t=>t>m&&free.has(t+15))){
        free.delete(m)
        continue
      }
      const last=blocks[blocks.length-1]
      if(last?.taskId===j.taskId&&last.end===start){
        last.end=stamp(d,m+n)
        for(let t=m;t<m+n;t+=15) free.delete(t)
      }else add(j,m,n)
      for(let t=m;t<m+n;t+=15) work.add(t)
      assignedToday.set(j.projectId,(assignedToday.get(j.projectId)??0)+n)
      order.add(j.taskId,{start,end:stamp(d,m+n)})
      if(fallback) borrowed.set(j.projectId,(borrowed.get(j.projectId)??0)+n)
      else quota.set(j.projectId,left-n)
      used.set(j.projectId,(used.get(j.projectId)??0)+n)
      daily.set(j.taskId,done+n)
      previous=j.taskId
      j.minutes-=n
      budget-=n

    }
    if(borrowed.size){
      const details=Array.from(borrowed,([id,n])=>names.get(id)+'补位 '+hours(n)).join('、')
      warnings.push(d.slice(5)+' '+details)
    }
    if(budget>=15&&ids.length){
      const capped=jobs.filter(j=>j.minutes>0&&quota.get(j.projectId)!>0&&(daily.get(j.taskId)??0)>=cap(j))
      const cappedTitles=capped.map(j=>{
        const task=projects.find(p=>p.id===j.projectId)?.stages.find(s=>s.id===j.stageId)?.tasks.find(t=>t.id===j.taskId)
        return '「'+(task?.title??names.get(j.projectId))+'」达到单任务上限 '+hours(cap(j))
      })
      const why=blocks.length>=limit?'时间块数量受限':capped.length?cappedTitles.join('、')+'，没有更多可补位任务':breakMinutes>=budget?'连续工作休息':'没有更多可执行任务或已达补位上限'
      const days=gaps.get(why)??[]
      days.push(d.slice(5)+' '+hours(budget))
      gaps.set(why,days)
    }
    for(const id of ids){
      if((quota.get(id)??0)<=0) continue
      const pending=order.pending(id,d+'T23:59')
      const outstanding=jobs.filter(j=>j.projectId===id&&j.minutes>0)
      const why=outstanding.some(j=>(daily.get(j.taskId)??0)>=cap(j))?'达到单任务上限':
        pending?.checkinId?'关联打卡尚未完成':
        pending?.status==='paused'?'前序任务已暂停':
        pending&&pending.startDate>d?'尚未到开始日期':
        pending&&taskSlots(pending).length?'已有时段尚未结束或工时未排足':
        pending&&!(pending.estimatedHours>(pending.actualHours||0))?'前序任务缺少剩余估时':
        outstanding.some(j=>j.earliest>d)?'尚未到开始日期':!outstanding.length?'可排工时不足':'受执行顺序或可用时段限制'
      reasons.set(id,pending?'「'+pending.title+'」'+why:why)
    }
  }
  for(const [reason,dates] of skipped) warnings.push(dates.join('、')+' '+reason)
  for(const [why,days] of gaps) warnings.push(why+'，剩余 '+days.join('、'))
  const assigned=Array.from(used.values()).reduce((n,v)=>n+v,0)
  for(const id of ids){
    const actual=used.get(id)??0
    const target=weights[id]/total
    if(!reasons.has(id)||actual>=target*capacitySoFar) continue
    const title=names.get(id)??'项目'
    warnings.push(title+'目标 '+Math.round(target*100)+'%，实际 '+Math.round(actual/(assigned||1)*100)+'%（'+reasons.get(id)+'）')
  }
  blocks.sort((a,b)=>a.start.localeCompare(b.start))
  if(blocks.length===84) warnings.push('已达 84 个时间块上限')
  return {blocks,warnings,capacitySoFar}
}
