import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'

const hintKey='planflow-date-hold-tip-v1'
type DateProps={date:string;summary:string;low:boolean;shift:(days:number)=>void;change:(date:string)=>void;options:()=>void}

export function PhonePlanDate({date,summary,low,shift,change,options}:DateProps){
  const pill=useRef<HTMLDivElement>(null)
  const picker=useRef<HTMLInputElement>(null)
  const gesture=useRef<{id:number;x:number;y:number;timer:number;held:boolean;moved:boolean}|null>(null)
  const suppress=useRef(false)
  const [pressed,setPressed]=useState(false)
  const [tip,setTip]=useState(()=>{try{return !localStorage.getItem(hintKey)}catch{return false}})
  function clear(){
    if(gesture.current) window.clearTimeout(gesture.current.timer)
    gesture.current=null
    setPressed(false)
  }
  useEffect(()=>{
    const element=pill.current
    // Cancel the synthetic mouse press that would otherwise hit the new backdrop.
    const finish=(e:TouchEvent)=>{
      if((suppress.current||gesture.current?.moved)&&e.cancelable)e.preventDefault()
    }
    element?.addEventListener('touchend',finish,{passive:false})
    const timer=window.setTimeout(()=>setTip(false),3000)
    try{localStorage.setItem(hintKey,'1')}catch{/* optional hint */}
    return ()=>{
      element?.removeEventListener('touchend',finish)
      window.clearTimeout(timer)
      if(gesture.current) window.clearTimeout(gesture.current.timer)
    }
  },[])
  return <div className="phone-plan-bar" role="group" aria-label="每日计划">
    <div ref={pill} className={'plan-date-pill'+(pressed?' holding':'')} onContextMenu={e=>e.preventDefault()}
      onPointerDown={e=>{
        if(!e.isPrimary||e.button!==0){clear();return}
        setTip(false)
        suppress.current=false
        const target=e.target as HTMLElement
        const center=target.closest('.phone-plan-date')
        target.closest('button')?.setPointerCapture(e.pointerId)
        const g={id:e.pointerId,x:e.clientX,y:e.clientY,timer:0,held:false,moved:false}
        gesture.current=g
        if(!center) return
        setPressed(true)
        g.timer=window.setTimeout(()=>{
          if(gesture.current!==g||g.moved)return
          g.held=true
          suppress.current=true
          setPressed(false)
          navigator.vibrate?.(8)
          options()
        },450)
      }}
      onPointerMove={e=>{
        const g=gesture.current
        if(!g||e.pointerId!==g.id||Math.hypot(e.clientX-g.x,e.clientY-g.y)<=8)return
        g.moved=true
        window.clearTimeout(g.timer)
        setPressed(false)
      }}
      onPointerCancel={clear}
      onPointerUp={e=>{
        const g=gesture.current
        if(!g||e.pointerId!==g.id)return
        const dx=e.clientX-g.x
        const swipe=Math.abs(dx)>=40&&Math.abs(dx)>Math.abs(e.clientY-g.y)
        suppress.current=g.held||g.moved||swipe
        clear()
        if(!g.held&&swipe)shift(dx<0?1:-1)
      }}
      onClickCapture={e=>{if(suppress.current&&e.detail){e.stopPropagation();e.preventDefault()}}}>
      <button type="button" aria-label="前一天" onClick={()=>shift(-1)}>◀</button>
      <button type="button" className="phone-plan-date" aria-label={summary+'，长按打开每日计划选项'}
        onKeyDown={e=>{if(e.key==='ContextMenu'||(e.shiftKey&&e.key==='F10')){e.preventDefault();options()}}}
        onClick={()=>{
          const input=picker.current
          if(!input)return
          try{if(input.showPicker)input.showPicker();else input.click()}catch{input.focus();input.click()}
        }}>{summary}</button>
      <button type="button" aria-label="后一天" onClick={()=>shift(1)}>▶</button>
      <input ref={picker} type="date" aria-label="计划日期" tabIndex={-1} value={date} onChange={e=>change(e.target.value)}/>
      {low&&<i className="plan-alert-dot"/>}
    </div>
    {tip&&<span className="plan-date-tip" role="status">长按日期查看更多功能</span>}
  </div>
}

export function usePlanPinch(gridRef:RefObject<HTMLDivElement>,mobile:boolean,cancelDrag:()=>void,onScale:(height:number,top:number)=>void){
  const latest=useRef({cancelDrag,onScale})
  latest.current={cancelDrag,onScale}
  useEffect(()=>{
    const grid=gridRef.current
    if(!grid||!mobile)return
    let pinch:{distance:number;height:number;hour:number}|null=null
    function points(e:TouchEvent){
      const [a,b]=Array.from(e.touches)
      const y=(a.clientY+b.clientY)/2-grid!.getBoundingClientRect().top-grid!.clientTop
      return {y,distance:Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY)}
    }
    function start(e:TouchEvent){
      if(e.touches.length!==2||!Array.from(e.touches).every(t=>grid!.contains(t.target as Node))) return
      if(e.cancelable)e.preventDefault()
      latest.current.cancelDrag()
      const {y,distance}=points(e)
      const height=parseFloat(getComputedStyle(grid!).getPropertyValue('--hour-height'))
      pinch={height,distance:Math.max(1,distance),hour:(grid!.scrollTop+y)/height}
    }
    function move(e:TouchEvent){
      if(!pinch||e.touches.length!==2)return
      if(e.cancelable)e.preventDefault()
      const {y,distance}=points(e)
      const height=Math.round(Math.max(64,Math.min(200,pinch.height*distance/pinch.distance)))
      latest.current.onScale(height,pinch.hour*height-y)
    }
    function end(){
      if(pinch)latest.current.cancelDrag()
      pinch=null
    }
    grid.addEventListener('touchstart',start,{passive:false})
    grid.addEventListener('touchmove',move,{passive:false})
    grid.addEventListener('touchend',end)
    grid.addEventListener('touchcancel',end)
    return ()=>{
      grid.removeEventListener('touchstart',start)
      grid.removeEventListener('touchmove',move)
      grid.removeEventListener('touchend',end)
      grid.removeEventListener('touchcancel',end)
    }
  },[gridRef,mobile])
}
