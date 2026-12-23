import { useEffect, useRef } from 'react'
import { Plus } from 'lucide-react'

const key = 'planflow-floating-capture-v1'
type Position = { x:number; y:number }
const clamp = (value:number) => Math.max(0, Math.min(1,value))

export function FloatingCapture({open}:{open:()=>void}) {
  const button = useRef<HTMLButtonElement>(null)
  useEffect(()=>{
    const el = button.current!
    let pos:Position = {x:1,y:1}
    try {
      const saved = JSON.parse(localStorage.getItem(key) || 'null')
      if(Number.isFinite(saved?.x)&&Number.isFinite(saved?.y)) pos=saved
    } catch { /* Local preferences are optional. */ }
    let drag: {id:number; x:number; y:number; origin:Position; moved:boolean}|undefined
    let suppress=false
    function bounds(){
      const css=getComputedStyle(el)
      const top=parseFloat(css.getPropertyValue('--fab-top')) || 76
      return {top,w:Math.max(1,innerWidth-el.offsetWidth-28),h:Math.max(1,innerHeight-top-el.offsetHeight-parseFloat(css.marginBottom))}
    }
    function place(){
      const {top,w,h}=bounds()
      el.style.left=14+clamp(pos.x)*w+'px'
      el.style.top=top+clamp(pos.y)*h+'px'
    }
    function down(e:PointerEvent){
      if(!e.isPrimary||e.button!==0) return
      suppress=false
      drag={id:e.pointerId,x:e.clientX,y:e.clientY,origin:pos,moved:false}
      el.setPointerCapture(e.pointerId)
    }
    function move(e:PointerEvent){
      if(!drag||e.pointerId!==drag.id) return
      const dx=e.clientX-drag.x, dy=e.clientY-drag.y
      if(!drag.moved&&Math.hypot(dx,dy)<6) return
      drag.moved=true
      const {w,h}=bounds()
      pos={x:clamp(drag.origin.x+dx/w),y:clamp(drag.origin.y+dy/h)}
      place()
    }
    function end(e:PointerEvent){
      if(!drag||drag.id!==e.pointerId) return
      suppress=drag.moved
      if(e.type!=='pointerup'){pos=drag.origin;place()}
      else if(drag.moved) try{localStorage.setItem(key,JSON.stringify(pos))}catch{/* session only */}
      drag=undefined
    }
    function click(e:MouseEvent){
      if(suppress&&e.detail) e.stopPropagation()
      suppress=false
    }
    place()
    window.addEventListener('resize',place)
    el.addEventListener('pointerdown',down)
    el.addEventListener('pointermove',move)
    el.addEventListener('pointerup',end)
    el.addEventListener('pointercancel',end)
    el.addEventListener('lostpointercapture',end)
    el.addEventListener('click',click)
    return ()=>{
      window.removeEventListener('resize',place)
      el.removeEventListener('pointerdown',down)
      el.removeEventListener('pointermove',move)
      el.removeEventListener('pointerup',end)
      el.removeEventListener('pointercancel',end)
      el.removeEventListener('lostpointercapture',end)
      el.removeEventListener('click',click)
    }
  },[])
  return <button ref={button} type="button" className="inbox-add" title="添加临时任务 · 拖动调整位置" aria-label="添加临时任务" onClick={open}><Plus size={26}/></button>
}
