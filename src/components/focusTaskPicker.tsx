import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, Search, X } from 'lucide-react'
import { taskSlots } from '../lib/plan'
import { useMobileBackLayer } from '../lib/mobileBackGuard'
import { isMobileUi } from '../lib/mobileUi'
import type { FocusSession, TimeEntry } from '../types'
import type { FocusTaskRef } from './focus'

type Props = {
  tasks: FocusTaskRef[]
  timeEntries: TimeEntry[]
  focusSessions: FocusSession[]
  value: string
  optional?: boolean
  onChange: (id:string)=>void
}

function path(row:FocusTaskRef) {
  return row.project.title+' · '+row.stage.title
}

export function FocusTaskPicker(props:Props) {
  const [open,setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const selected = props.tasks.find(row=>row.task.id===props.value)
  const close = useCallback(()=>{
    setOpen(false)
    trigger.current?.focus()
  },[])
  useMobileBackLayer(open,close,40)
  return <div className="focus-picker">
    <div className="muted-label">{props.optional?'关联任务':'任务'}</div>
    <button type="button" ref={trigger} data-task-id={props.value} className="focus-choice" aria-expanded={open} onClick={()=>setOpen(!open)}>
      {selected?<><i style={{background:selected.project.color}}/><span>{selected.task.title}<small>{path(selected)}</small></span></>:<span>{props.optional?'不关联任务':'选择任务…'}</span>}
      <ChevronDown size={16}/>
    </button>
    {open&&<PickerPanel {...props} close={close}/>}
  </div>
}

function PickerPanel({tasks,timeEntries,focusSessions,value,optional,onChange,close}:Props & {close:()=>void}) {
  const [query,setQuery] = useState('')
  const [now,setNow] = useState(Date.now)
  const panel = useRef<HTMLDivElement>(null)
  const byId = new Map(tasks.map(row=>[row.task.id,row]))
  const recent:FocusTaskRef[] = []
  const records = [...timeEntries.filter(e=>e.source!=='manual'),...focusSessions.filter(e=>e.mode==='focus')]
  for(const record of records.sort((a,b)=>Date.parse(b.endedAt)-Date.parse(a.endedAt))) {
    const row = record.taskId && byId.get(record.taskId)
    if(row && !recent.includes(row)) recent.push(row)
    if(recent.length===3) break
  }
  const [expanded,setExpanded] = useState(()=>new Set([(byId.get(value)??recent[0]??tasks[0])?.project.id]))
  useEffect(()=>{
    const timer = window.setInterval(()=>setNow(Date.now()),15000)
    const node = panel.current!
    if(!isMobileUi()) node.querySelector('input')?.focus()
    else node.focus()
    function outside(e:MouseEvent) {
      if(!node.parentElement?.contains(e.target as Node)) close()
    }
    function key(e:KeyboardEvent) {
      if(e.key==='Escape'&&!e.isComposing) { e.preventDefault(); e.stopPropagation(); close() }
      if(e.key==='Tab'&&isMobileUi()) {
        const items = node.querySelectorAll<HTMLElement>('input,button:not(:disabled)')
        const first=items[0], last=items[items.length-1]
        if(document.activeElement===node || document.activeElement===(e.shiftKey?first:last)) {
          e.preventDefault(); e.stopPropagation(); (e.shiftKey?last:first)?.focus()
        }
      }
    }
    window.addEventListener('keydown',key,true)
    document.addEventListener('click',outside,true)
    return ()=>{
      clearInterval(timer)
      window.removeEventListener('keydown',key,true)
      document.removeEventListener('click',outside,true)
    }
  },[close])

  const term = query.trim().toLowerCase()
  const groups = new Map<string,Map<string,FocusTaskRef[]>>()
  const current = []
  for(const row of tasks) {
    const {task,project,stage} = row
    if(term && !(path(row)+' '+task.title).toLowerCase().includes(term)) continue
    const slot = !term && taskSlots(task).find(s=>Date.parse(s.start)<=now && now<Date.parse(s.end))
    if(slot) current.push({row,time:slot.start.slice(11,16)+'–'+slot.end.slice(11,16)})
    const stages = groups.get(project.id) ?? new Map<string,FocusTaskRef[]>()
    const list = stages.get(stage.id) ?? []
    list.push(row)
    stages.set(stage.id,list)
    groups.set(project.id,stages)
  }
  function choose(id:string) { onChange(id); close() }
  function option(row:FocusTaskRef,detail?:string) {
    return <button type="button" key={row.task.id} aria-pressed={row.task.id===value} onClick={()=>choose(row.task.id)}>
      <span>{row.task.title}{detail&&<small>{detail}</small>}</span>
      {row.task.status==='doing'&&<small>进行中</small>}{row.task.id===value&&<Check size={16}/>}
    </button>
  }
  return <div className="focus-picker-layer" onClick={e=>{if(e.target===e.currentTarget)close()}}>
    <div className="focus-options" ref={panel} tabIndex={-1} role="group" aria-label="选择任务">
      <div className="focus-search"><Search size={16}/><input type="search" aria-label="搜索任务、项目或阶段" placeholder="搜索任务、项目或阶段" value={query}
        onKeyDown={e=>{
          if(e.key==='Enter'&&!e.nativeEvent.isComposing && term) {
            e.preventDefault()
            panel.current?.querySelector<HTMLButtonElement>('button[aria-pressed]')?.click()
          }
        }} onChange={e=>setQuery(e.target.value)}/><button type="button" aria-label="关闭任务选择" onClick={close}><X size={16}/></button></div>
      <div className="focus-results" key={term}>
        {optional&&!term&&<button type="button" onClick={()=>choose('')}>不关联任务</button>}
        {current.length>0&&<section><h4>当前计划</h4>{current.map(({row,time})=>option(row,path(row)+' · '+time))}</section>}
        {!term&&recent.length>0&&<section><h4>最近使用</h4>{recent.map(row=>option(row,path(row)))}</section>}
        {[...groups].map(([id,stages])=>{
          const lists = [...stages.values()]
          const project = lists[0][0].project
          const show = !!term || expanded.has(id)
          return <section key={id}>
            <button type="button" className="focus-project" aria-expanded={show} disabled={!!term} onClick={()=>{
              const next = new Set(expanded)
              if(show) next.delete(id); else next.add(id)
              setExpanded(next)
            }}><i style={{background:project.color}}/><span>{project.title}</span>{lists.reduce((n,list)=>n+list.length,0)}<ChevronDown size={15}/></button>
            {show&&lists.map(list=><div key={list[0].stage.id}><h4>{list[0].stage.title}</h4>
              {list.sort((a,b)=>Number(b.task.status==='doing')-Number(a.task.status==='doing')).map(row=>option(row))}
            </div>)}
          </section>
        })}
        {!groups.size&&<p role="status">{term?'没有匹配的任务':'暂无未完成任务'}</p>}
      </div>
    </div>
  </div>
}
