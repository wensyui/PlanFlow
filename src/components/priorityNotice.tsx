import {useEffect,useState} from 'react'
import {Clock3} from 'lucide-react'

export function PriorityNotice({notice,user,today,plan}:{notice:{key:string;title:string;reason:string};user:string|null;today:string;plan?:()=>void}){
  const key='planflow-notice-'+(user||'local')+'-'+notice.key
  const [until,setUntil]=useState(()=>{try{return localStorage.getItem(key)||''}catch{return ''}})
  useEffect(()=>{
    if(Number(until)>Date.now()){
      const timer=setTimeout(()=>setUntil(''),Number(until)-Date.now())
      return ()=>clearTimeout(timer)
    }
  },[until])
  function dismiss(value:string){setUntil(value);try{localStorage.setItem(key,value)}catch{/* session only */}}
  if(until===today||Number(until)>Date.now()) return null
  return <aside className="priority-notice"><Clock3 size={19}/><div><strong>{notice.title}</strong><p>{notice.reason}</p></div>
    <nav>{plan&&<button className="primary-btn small" onClick={plan}>调整计划</button>}
    <button className="text-btn" onClick={()=>dismiss(String(Date.now()+3600000))}>1 小时后</button>
    <button className="text-btn" onClick={()=>dismiss(today)}>今日忽略</button></nav></aside>
}
