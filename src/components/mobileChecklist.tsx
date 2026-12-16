import { useEffect, useRef, useState } from 'react'
import { Check, Minus, MoreHorizontal, Plus } from 'lucide-react'
import type { Subtask } from '../types'
import { subtaskBoxState, type SubtaskDrop } from '../lib/checklist'
import { useMobileBackLayer } from '../lib/mobileBackGuard'
import { useMobileFormGuard } from '../lib/mobileDirtyForm'
import { useMenuDismiss } from '../lib/useMenuDismiss'
import { ConfirmDialog, Modal } from './common'

function flatten(nodes:Subtask[], path:string[]=[]):{node:Subtask;path:string[]}[]{
  return nodes.flatMap(node=>[{node,path},...flatten(node.children||[],[...path,node.id])])
}

function ItemForm({title,initial,close,save}:{title:string;initial:string;close:()=>void;save:(value:string)=>void}){
  const {formRef,confirmOpen,requestClose,discardAndClose,cancelDiscard}=useMobileFormGuard(close)
  return <Modal title={title} layerPriority={35} onClose={requestClose}>
    <form ref={formRef} className="form-stack" onSubmit={e=>{
      e.preventDefault()
      const value=String(new FormData(e.currentTarget).get('title')).trim()
      if(value){save(value);close()}
    }}>
      <label>清单内容<input name="title" defaultValue={initial} autoFocus required pattern=".*\S.*"/></label>
      <div className="modal-actions"><button type="button" className="secondary-btn" onClick={requestClose}>取消</button><button className="primary-btn">保存</button></div>
    </form>
    {confirmOpen&&<ConfirmDialog title="放弃未保存的修改？" message="关闭后将丢失本次修改。" confirmLabel="放弃修改" onClose={cancelDiscard} onConfirm={discardAndClose}/>}
  </Modal>
}

export function MobileChecklist({nodes,onToggle,onEdit,onAdd,onDelete,onMove}:{
  nodes:Subtask[];onToggle:(id:string,done:boolean)=>void;onEdit:(id:string,title:string)=>void
  onAdd:(title:string,parent:string)=>void;onDelete:(id:string)=>void;onMove:(id:string,drop:SubtaskDrop)=>void
}){
  const list=useRef<HTMLDivElement>(null)
  const [menu,setMenu]=useState('')
  const [form,setForm]=useState<{item:Subtask;add:boolean}|null>(null)
  const close=()=>setMenu('')
  const panel=useMenuDismiss(!!menu,close)
  useMobileBackLayer(!!menu,close,35)
  const rows=flatten(nodes)
  const cancel=useRef(()=>{})
  useEffect(()=>()=>cancel.current(),[nodes])
  function start(event:React.TouchEvent,id:string,depth:number){
    cancel.current()
    if(event.touches.length!==1||!list.current)return
    const root=list.current
    const scroller=root.closest<HTMLElement>('.drawer-content')
    const source=event.currentTarget.parentElement!
    const items=Array.from(root.querySelectorAll<HTMLElement>('.outline-row'))
    const remaining=rows.map((row,i)=>({...row,el:items[i]})).filter(row=>row.node.id!==id&&!row.path.includes(id))
    const height=Math.max(0,...rows.filter(r=>r.path.includes(id)).map(r=>r.path.length-depth))
    const {clientX:x,clientY:y}=event.touches[0]
    let px=x,py=y,active=false,frame=0,drop:SubtaskDrop|null=null
    function preview(){
      const bounds=root.getBoundingClientRect()
      drop=null
      root.classList.remove('show-drop')
      if(px<bounds.left||px>bounds.right||py<bounds.top-15||py>bounds.bottom+15)return
      if(scroller){
        const rect=scroller.getBoundingClientRect()
        if(py<rect.top||py>rect.bottom)return
        if(py<rect.top+40&&py<y-8)scroller.scrollTop-=6
        else if(py>rect.bottom-40&&py>y+8)scroller.scrollTop+=6
      }
      let index=remaining.filter(({el})=>{const r=el.getBoundingClientRect();return py>r.top+r.height/2}).length
      // A parent cannot end in the middle of its child list. Snap an
      // outdent to the end of that group and show the actual insertion line.
      const requested=Math.max(0,depth+Math.trunc((px-x)/24))
      if(requested<depth){
        while(index<remaining.length&&remaining[index].path.length>requested)index++
      }
      const prev=remaining[index-1],next=remaining[index]
      const ancestors=prev?[...prev.path,prev.node.id]:[]
      const level=Math.min(ancestors.length,5-height,requested)
      if(level<(next?.path.length??0))return
      drop={parentId:ancestors[level-1]??null,beforeId:next?.path.length===level?next.node.id:null}
      root.style.setProperty('--drop-top',((next?.el.getBoundingClientRect().top??bounds.bottom)-bounds.top)+'px')
      root.style.setProperty('--drop-left',level*14+'px')
      root.classList.add('show-drop')
    }
    function tick(){preview();frame=requestAnimationFrame(tick)}
    const timer=window.setTimeout(()=>{active=true;source.classList.add('lifting');tick()},300)
    function move(e:TouchEvent){
      if(e.touches.length!==1){stop();return}
      px=e.touches[0].clientX;py=e.touches[0].clientY
      if(active)e.preventDefault()
      else if(Math.hypot(px-x,py-y)>8)stop()
    }
    function stop(){
      clearTimeout(timer);cancelAnimationFrame(frame)
      source.classList.remove('lifting');root.classList.remove('show-drop')
      document.removeEventListener('touchmove',move)
      document.removeEventListener('touchend',end)
      document.removeEventListener('touchcancel',stop)
      window.removeEventListener('blur',stop)
      cancel.current=()=>{}
    }
    function end(e:TouchEvent){
      if(active){e.preventDefault();px=e.changedTouches[0].clientX;py=e.changedTouches[0].clientY;preview()}
      stop()
      if(active&&drop)onMove(id,drop)
    }
    cancel.current=stop
    document.addEventListener('touchmove',move,{passive:false})
    document.addEventListener('touchend',end,{passive:false})
    document.addEventListener('touchcancel',stop)
    window.addEventListener('blur',stop)
  }
  return <div ref={list} className="mobile-outline">
    {rows.map(({node,path})=>{
      const state=subtaskBoxState(node)
      return <div className="outline-row" key={node.id} style={{paddingLeft:path.length*14}}>
        <button type="button" className={'task-check '+(state==='done'?'checked':state)} role="checkbox" aria-checked={state==='partial'?'mixed':state==='done'} aria-label={node.title} onClick={()=>onToggle(node.id,state!=='done')}>{state==='done'?<Check size={14}/>:state==='partial'?<Minus size={14}/>:null}</button>
        <span onContextMenu={e=>e.preventDefault()} onTouchStart={e=>start(e,node.id,path.length)}>{node.title}</span>
        {path.length<5&&<button type="button" className="outline-add" aria-label={`为 ${node.title} 添加子项`} onClick={()=>{close();setForm({item:node,add:true})}}><Plus size={17}/></button>}
        <div className="menu-wrap"><button className="icon-btn" aria-label={node.title+' 更多操作'} aria-expanded={menu===node.id} onClick={()=>setMenu(menu===node.id?'':node.id)}><MoreHorizontal size={17}/></button>
          {menu===node.id&&<div className="mini-menu" ref={panel}>
            <button onClick={()=>{close();setForm({item:node,add:false})}}>编辑</button>
            <button className="danger-option" onClick={()=>{close();onDelete(node.id)}}>删除</button>
          </div>}
        </div>
      </div>
    })}
    {form&&<ItemForm title={form.add?'添加子项':'编辑清单项'} initial={form.add?'':form.item.title} close={()=>setForm(null)} save={value=>form.add?onAdd(value,form.item.id):onEdit(form.item.id,value)}/>}
  </div>
}
