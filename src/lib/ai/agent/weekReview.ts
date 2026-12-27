import type { Project } from '../../../types'
import { taskSlots } from '../../plan'
import { schedulableProjects } from '../../schedulePlan'
import { offset } from './week'

export function weekReview(projects:Project[],today:string){
  const start=offset(today,-6)
  const previous=offset(today,-13)
  let count=0, prior=0, measured=0, overruns=0
  const missed:string[]=[]
  for(const p of schedulableProjects(projects)){
    if(p.status==='paused') continue
    for(const stage of p.stages) for(const task of stage.tasks){
      if(task.checkinId) continue
      if(task.status==='done'){
        const date=task.completedAt?.slice(0,10)
        if(!date || date<previous || date>today) continue
        if(date<start){prior++;continue}
        count++
        if(task.estimatedHours>0 && (task.actualHours??0)>0){
          measured++
          if(task.actualHours!>task.estimatedHours) overruns++
        }
      }else if(p.status!=='done' && (task.status==='doing'||task.status==='todo')){
        const last=taskSlots(task).map(s=>s.end.slice(0,10)).sort().pop()
        if(last && last>=start && last<today) missed.push(task.title+' · '+p.title+' · '+last)
      }
    }
  }
  const summary='近 7 天完成 '+count+' 项，前 7 天完成 '+prior+' 项，'+measured+' 项有工时对照，'+overruns+' 项超出估时'
  return {count,prior,measured,overruns,missed,summary,buffer:measured>=3 && overruns>measured/2}
}
