import { useEffect, useRef } from 'react'

export function useMenuDismiss(open:boolean, setOpen:(open:boolean)=>void) {
  const panel = useRef<HTMLDivElement>(null)
  useEffect(()=>{
    if (!open) return
    function outside(event:Event) {
      if (!panel.current?.closest('.menu-wrap')?.contains(event.target as Node)) setOpen(false)
    }
    function escape(event:KeyboardEvent) {
      if(event.key==='Escape'){event.stopPropagation();setOpen(false)}
    }
    document.addEventListener('pointerdown',outside,true)
    document.addEventListener('focusin',outside,true)
    document.addEventListener('keydown',escape,true)
    return ()=>{
      document.removeEventListener('pointerdown',outside,true)
      document.removeEventListener('focusin',outside,true)
      document.removeEventListener('keydown',escape,true)
    }
  },[open,setOpen])
  return panel
}
