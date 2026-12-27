import {useRef,useState,type CSSProperties} from 'react'
import {Lock,Unlock} from 'lucide-react'
import type {Project} from '../../../types'
import {balanceShares,projectShares} from '../../../lib/ai/agent/preferences'
import {formatHours} from '../../../lib/actualHours'
import {Select} from '../../common'

type Shares=Record<string,number>
export function ShareEditor({list,weights,onChange,hours,initialMode}:{
  list:Project[];weights:Shares;onChange:(shares:Shares)=>void;hours?:number;initialMode:string
}){
  const [mode,setMode]=useState(initialMode)
  const [locked,setLocked]=useState(new Set<string>())
  const [active,setActive]=useState(()=>new Set(list.filter(p=>weights[p.id]>0).map(p=>p.id)))
  const base=useRef<Shares>()
  if(!list.length) return null
  const ids=list.map(p=>p.id)
  const selected=ids.filter(id=>active.has(id))
  const values=projectShares(selected,weights)
  const free=selected.filter(id=>!locked.has(id))
  const budget=100-selected.reduce((n,id)=>n+(locked.has(id)?values[id]:0),0)
  function emit(next:Shares){
    onChange(Object.fromEntries(ids.map(id=>[id,next[id]||0])))
  }
  function preset(name:string){
    if(name==='单项目'&&locked.size) return
    setMode(name)
    if(name==='自定占比') return
    if(name==='单项目'){
      const id=selected[0]??ids[0]
      setActive(new Set([id]))
      emit({[id]:100})
      return
    }
    const pool=selected.length?selected:ids
    setActive(new Set(pool))
    const ratios=Object.fromEntries(list.map(p=>[p.id,name==='均衡推进'?1:p.priority==='high'?3:p.priority==='medium'?2:1]))
    emit({...values,...projectShares(pool.filter(id=>!locked.has(id)),ratios,budget)})
  }
  function toggle(id:string){
    if(mode==='单项目'){setActive(new Set([id]));emit({[id]:100});return}
    const next=new Set(active)
    if(next.has(id)) next.delete(id)
    else next.add(id)
    const pool=ids.filter(k=>next.has(k)&&!locked.has(k))
    if(!pool.length&&budget&&next.size) return
    const ratios=Object.fromEntries(pool.map(k=>[k,values[k]||Math.max(1,Math.round(budget/pool.length))]))
    const shares=projectShares(pool,ratios,budget)
    setActive(next)
    setMode('自定占比')
    emit(Object.fromEntries([...next].map(k=>[k,shares[k]??values[k]])))
  }
  function adjust(id:string,n:number){
    setMode('自定占比')
    emit(balanceShares(base.current??values,locked,id,n))
  }
  const color=(p:Project)=>p.color||'var(--accent)'
  return <div className="share-editor">
    <div className="week-line"><strong>项目用时占比</strong>
      <Select aria-label="项目分配" value={mode} onChange={e=>preset(e.target.value)}>
        {['优先级推荐','单项目','均衡推进','自定占比'].map(v=><option key={v} value={v} disabled={v==='单项目'&&locked.size>0}>{v}</option>)}
      </Select>
    </div>
    {hours!==undefined&&<small>预计可分配 {formatHours(hours)} 小时 · 实际以排程为准</small>}
    <div className="share-bar">
      <div className="share-track" aria-hidden="true">
        {list.filter(p=>values[p.id]>0).map(p=><i key={p.id} title={p.title+' '+values[p.id]+'%'} style={{width:values[p.id]+'%',backgroundColor:color(p)}}/>)}
      </div>
      {selected.slice(0,-1).map((id,i)=>{
        const right=selected[i+1]
        const left=selected.slice(0,i).reduce((n,k)=>n+values[k],0)
        const pair=values[id]+values[right]
        if(!pair||locked.has(id)||locked.has(right)) return null
        return <button key={'divider-'+id} type="button" className="share-divider" style={{left:left+values[id]+'%'}}
          aria-label={'调整相邻项目 '+(i+1)} onPointerDown={e=>e.currentTarget.setPointerCapture(e.pointerId)}
          onPointerMove={e=>{
            if(!e.currentTarget.hasPointerCapture(e.pointerId)) return
            const rect=e.currentTarget.parentElement!.getBoundingClientRect()
            const n=Math.max(0,Math.min(pair,Math.round((e.clientX-rect.left)*100/rect.width)-left))
            setMode('自定占比');emit({...values,[id]:n,[right]:pair-n})
          }} onKeyDown={e=>{
            if(!['ArrowLeft','ArrowRight'].includes(e.key)) return
            e.preventDefault()
            const n=Math.max(0,Math.min(pair,values[id]+(e.key==='ArrowLeft'?-1:1)))
            setMode('自定占比');emit({...values,[id]:n,[right]:pair-n})
          }}/>
      })}
    </div>
    {list.map(p=>{
      const id=p.id, fixed=locked.has(id), checked=active.has(id), value=values[id]||0
      const disabled=fixed||free.length<2||!budget
      return <div key={id} className="share-row" style={{'--project-tone':color(p),'--portion':value+'%'} as CSSProperties}>
        <label><input type={mode==='单项目'?'radio':'checkbox'} checked={checked} disabled={fixed||(!checked&&!budget)||(checked&&free.length===1&&locked.size>0&&budget>0)}
          onChange={()=>toggle(id)} style={{accentColor:color(p)}}/>{p.title}</label>
        {checked&&<>
          {hours!==undefined&&<small>{formatHours(hours*value/100)}h</small>}
          <button type="button" aria-label={(fixed?'解锁':'锁定')+p.title} aria-pressed={fixed} disabled={mode==='单项目'}
            onClick={()=>{const next=new Set(locked);if(fixed) next.delete(id);else next.add(id);setLocked(next)}}>
            {fixed?<Lock size={15}/>:<Unlock size={15}/>}
          </button>
          <span className="planning-share"><input type="number" min={0} max={budget} value={value} disabled={disabled}
            aria-label={p.title+'用时占比'} onFocus={e=>{base.current=values;e.target.select()}} onBlur={()=>base.current=undefined}
            onChange={e=>adjust(id,Number(e.target.value))}/>%</span>
          <input type="range" min={0} max={100} value={value} disabled={disabled} aria-label={p.title+'占比滑块'}
            aria-valuetext={value+'%'} onPointerDown={()=>base.current=values} onPointerUp={()=>base.current=undefined}
            onPointerCancel={()=>base.current=undefined} onChange={e=>adjust(id,Math.round(+e.target.value/5)*5)}
            onKeyDown={e=>{if(['ArrowRight','ArrowUp','ArrowLeft','ArrowDown'].includes(e.key)){
              e.preventDefault();adjust(id,value+(['ArrowLeft','ArrowDown'].includes(e.key)?-5:5))
            }}}/>
        </>}
      </div>
    })}
    <small>{locked.size?'锁定仅在本次编辑中生效。切换单项目前请先解锁。':'调整一项，其余已选项目按比例平衡。取消勾选可移除项目。'}</small>
  </div>
}
