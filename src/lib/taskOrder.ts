import type {Project, Task, PlannedSlot} from '../types'
import {minutesOfDay} from '../date'
import {taskSlots} from './plan'

// Projected completion is local to a planning pass. Past days are not evidence of
// work performed: only actualHours carries completed work into a new plan.
function projectedMinutesLeft(task:Task,slots:readonly PlannedSlot[]){
  const required=Math.ceil(((task.estimatedHours||0)-(task.actualHours||0))*60-1e-8)
  const booked=slots.reduce((n,s)=>n+minutesOfDay(s.end)-minutesOfDay(s.start),0)
  return Math.max(0,required-booked)
}

function reservations(task:Task,today:string){
  return taskSlots(task).filter(s=>s.start.slice(0,10)>=today)
}

export function remainingMinutes(task:Task,today:string){
  return Math.ceil(projectedMinutesLeft(task,reservations(task,today))/15)*15
}

// The stored stage/task order defines a single chain per project.
// Independent tasks do not join that chain. Inbox entries are independent.
export function taskOrder(projects:readonly Project[],from:string){
  const chains=new Map<string,Task[]>()
  const scheduled=new Map<string,PlannedSlot[]>()
  const positions=new Map<string,number>()
  for(const project of projects){
    if(project.isSystem) continue
    const chain:Task[]=[]
    for(const stage of project.stages) for(const task of stage.tasks){
      if(task.status==='done') continue
      if(task.allowParallel===true) continue
      chain.push(task)
      scheduled.set(task.id,reservations(task,from))
    }
    chains.set(project.id,chain)
  }
  // All callers advance in chronological order. Only fully budgeted work unlocks its successor.
  function pending(projectId:string,start:string){
    const chain=chains.get(projectId)??[]
    let i=positions.get(projectId)??0
    while(i<chain.length){
      const task=chain[i]
      const slots=scheduled.get(task.id)!
      if(task.status==='paused'||!(task.estimatedHours>0)||slots.some(s=>s.end>start)||
        projectedMinutesLeft(task,slots)>0) break
      positions.set(projectId,++i)
    }
    return chain[i]
  }
  return {
    pending,
    blocker(projectId:string,taskId:string,start:string){
      if(!scheduled.has(taskId)) return
      const first=pending(projectId,start)
      if(first && first.id!==taskId) return first
    },
    add(taskId:string,slot:PlannedSlot){scheduled.get(taskId)?.push({...slot})}
  }
}
