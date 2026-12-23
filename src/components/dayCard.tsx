import { useEffect, useRef, useState } from 'react'
import { Maximize2, Share2, X } from 'lucide-react'
import { timing, type ImportantDay } from '../lib/importantDays'
import { useMobileBackLayer } from '../lib/mobileBackGuard'

function renderCard(day:ImportantDay,today:string) {
  const canvas=document.createElement('canvas')
  canvas.width=1080
  canvas.height=1080
  const ctx=canvas.getContext('2d')
  if(!ctx) throw new Error()
  const {date,label,up}=timing(day,today)
  const bg=ctx.createLinearGradient(0,0,1080,1080)
  bg.addColorStop(0,'#f7f8ff')
  bg.addColorStop(1,day.color+'42')
  ctx.fillStyle='#fff'
  ctx.fillRect(0,0,1080,1080)
  ctx.fillStyle=bg
  ctx.fillRect(0,0,1080,1080)
  ctx.textAlign='center'
  ctx.fillStyle=day.color
  ctx.fillRect(495,136,90,10)
  ctx.fillStyle='#242741'
  ctx.font='88px sans-serif'
  ctx.fillText(day.icon,540,325)
  ctx.font='600 52px sans-serif'
  const chars=Array.from(day.title)
  const lines=['']
  for(const c of chars) {
    if(ctx.measureText(lines[lines.length-1]+c).width>900) lines.push('')
    lines[lines.length-1]+=c
  }
  lines.slice(0,2).forEach((line,i)=>ctx.fillText(line+(i===1&&lines.length>2?'…':''),540,430+i*66,940))
  ctx.font='bold 106px sans-serif'
  ctx.fillText(label,540,665,936)
  ctx.font='38px sans-serif'
  ctx.fillStyle='#545976'
  ctx.fillText(up?day.date:date,540,768)
  ctx.font='30px sans-serif'
  ctx.fillText('PlanFlow   ·   '+today,540,978)
  return canvas
}

export function DayCardActions({day,today}:{day:ImportantDay,today:string}) {
  const [expanded,setExpanded]=useState(false)
  const [notice,setNotice]=useState('')
  const ref=useRef<HTMLDivElement>(null)
  const {label,date,up}=timing(day,today)
  function close() {
    if(document.fullscreenElement===ref.current&&ref.current) void document.exitFullscreen().catch(()=>{})
    setExpanded(false)
  }
  useMobileBackLayer(expanded,close,35)
  useEffect(()=>{
    if(!expanded) return
    const escape=(event:KeyboardEvent)=>{
      if(event.key==='Escape') { event.stopPropagation();close() }
    }
    window.addEventListener('keydown',escape,true)
    const onChange=()=>{if(!document.fullscreenElement) setExpanded(false)}
    document.addEventListener('fullscreenchange',onChange)
    return ()=>{
      window.removeEventListener('keydown',escape,true)
      document.removeEventListener('fullscreenchange',onChange)
    }
  },[expanded])
  async function share() {
    setNotice('')
    try {
      const canvas=renderCard(day,today)
      const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/png'))
      if(!blob) throw new Error()
      const file=new File([blob],'PlanFlow-'+today+'.png',{type:'image/png'})
      if(navigator.canShare?.({files:[file]})) {
        try { await navigator.share({files:[file]});return }
        catch(err) { if(err instanceof DOMException&&err.name==='AbortError') return }
      }
      const link=document.createElement('a')
      link.href=URL.createObjectURL(blob)
      link.download=file.name
      link.click()
      setTimeout(()=>URL.revokeObjectURL(link.href),30000)
      setNotice('已生成 PNG 分享卡片')
    } catch { setNotice('无法生成分享卡片，请稍后重试') }
  }
  return <>
    <div className="id-card-actions">
      <button className="secondary-btn small" onClick={()=>{
        setExpanded(true)
        if(ref.current?.requestFullscreen) void ref.current.requestFullscreen().catch(()=>{})
      }}><Maximize2 size={15}/>全屏</button>
      <button className="secondary-btn small" onClick={share}><Share2 size={15}/>分享卡片</button>
    </div>
    {notice&&<small role="status">{notice}</small>}
    <div ref={ref} className="id-full" hidden={!expanded}>
      <button className="icon-btn" onClick={close} aria-label="退出全屏"><X/></button>
      <div>{day.icon} {day.title}</div><b>{label}</b><span>{up?day.date:date}</span>
    </div>
  </>
}
