import type { PlannedSlot, Project, Task } from '../types'
import { localDateTimeString } from '../date'
import { taskSlots, withTaskSlots } from './plan'
import { schedulableProjects } from './schedulePlan'

const millis = (s:string) => new Date(s).getTime()
const span = (slot:PlannedSlot) => millis(slot.end)-millis(slot.start)
const tasks = (list:Project[]) => schedulableProjects(list).flatMap(p=>p.stages.flatMap(s=>s.tasks))
export function agendaKey(list:Project[]){
  return JSON.stringify(tasks(list).filter(t=>taskSlots(t).length).map(t=>[t.id,t.status,t.timeLocked,taskSlots(t)]))
}
export interface Shift {id:string;title:string;before:PlannedSlot[];after:PlannedSlot[]}
export function applyShifts(list:Project[],changes:Shift[],undo=false){
  const edits=new Map(changes.map(c=>[c.id,undo?c.before:c.after]))
  const active=new Set(schedulableProjects(list))
  return list.map(p=>!active.has(p)?p:{...p,stages:p.stages.map(s=>({...s,tasks:s.tasks.map(t=>{
    const slots=edits.get(t.id)
    return slots?withTaskSlots(t,slots):t
  })}))})
}
export function planInsert(list:Project[],urgent:PlannedSlot):{changes:Shift[];error?:string}{
  const entries=tasks(list).flatMap(task=>taskSlots(task).map(slot=>({task,slot})))
    .filter(e=>e.slot.end>urgent.start).sort((a,b)=>a.slot.start.localeCompare(b.slot.start))
  const fixed=entries.filter(e=>e.task.timeLocked||e.task.status==='done')
  const hit=fixed.find(e=>e.slot.start<urgent.end)
  if(hit) return {changes:[],error:'与固定或已完成的「'+hit.task.title+'」冲突，请手动调整时间。'}
  const edits=new Map<Task,Shift>()
  let cursor=urgent.end
  for(const {task,slot} of entries){
    if(slot.start>=cursor) break
    if(task.timeLocked||task.status==='done') continue
    const remaining=span({start:slot.start<urgent.start?urgent.start:slot.start,end:slot.end})
    let start=cursor
    let end=localDateTimeString(new Date(millis(start)+remaining))
    for(const block of fixed){
      if(block.slot.end<=start||block.slot.start>=end) continue
      start=block.slot.end
      end=localDateTimeString(new Date(millis(start)+remaining))
    }
    if(end.slice(0,10)!==urgent.start.slice(0,10)||end<=start||remaining<=0)
      return {changes:[],error:'顺延后超出当天可用时间，请改选今天安排，手动调整。'}
    const edit=edits.get(task)??{id:task.id,title:task.title,before:taskSlots(task),after:[...taskSlots(task)]}
    const index=edit.after.length-edit.before.length+edit.before.findIndex(s=>s.start===slot.start&&s.end===slot.end)
    const prefix=slot.start<urgent.start?[{start:slot.start,end:urgent.start}]:[]
    edit.after.splice(index,1,...prefix,{start,end})
    edits.set(task,edit)
    cursor=end
  }
  return {changes:[...edits.values()]}
}

export function capacity(list:Project[],date:string,from:string,to:string){
  let cursor=millis(date+'T'+from)
  const end=millis(date+'T'+to)
  const total=(end-cursor)/60000
  let used=0
  const slots=tasks(list).flatMap(taskSlots).sort((a,b)=>a.start.localeCompare(b.start))
  for(const s of slots){
    const stop=Math.min(end,millis(s.end))
    used+=Math.max(0,stop-Math.max(cursor,millis(s.start)))
    cursor=Math.max(cursor,stop)
  }
  return {total,free:total-used/60000}
}
