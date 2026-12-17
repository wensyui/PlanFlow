import { createContext, useContext } from 'react'
import { Check, Minus, Pause } from 'lucide-react'
import type { Task } from '../types'
import { taskBoxState } from '../lib/checklist'

export const TaskToggleContext = createContext<((task:Task)=>void)|null>(null)

export function TaskToggle({task, fallback}:{task:Task;fallback?:()=>void}){
  const toggle=useContext(TaskToggleContext)
  if(!toggle&&!fallback)return null
  const done=task.status==='done'
  const mixed=!done&&(task.status==='doing'||taskBoxState(task)==='partial')
  const label=done?'重新打开':'标记完成'
  return <button type="button" className={`task-check live-check ${done?'checked':mixed?'partial':''}`}
    aria-label={label+' '+task.title} title={label} aria-pressed={done}
    onPointerDown={e=>e.stopPropagation()} onKeyDown={e=>e.stopPropagation()}
    onClick={e=>{e.stopPropagation();if(toggle)toggle(task);else fallback?.()}}>
    {done?<Check size={14}/>:mixed?<Minus size={14}/>:task.status==='paused'?<Pause size={13}/>:null}
  </button>
}
