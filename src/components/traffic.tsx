import { useEffect, useRef, useState } from 'react'
import { ChevronDown, RefreshCw, Wifi } from 'lucide-react'

const errors:Record<string,string> = {
  login:'请在 V2free 登录后再点查询', page:'未读到余额，请检查 V2free 用户中心',
  busy:'已有查询正在进行', extension:'请安装或重新加载流量助手扩展，再刷新首页'
}
type Traffic = { main:string; pack:string; today:string; reset:string; updated:number }
function bytes(size:string) {
  return parseFloat(size)*1024**'BKMGT'.indexOf(size.replace(/[.0-9]/g,'')[0].toUpperCase())
}
function balance(data:Traffic) {
  const total = bytes(data.main)+bytes(data.pack)
  const i = Math.min(4,Math.max(0,Math.floor(Math.log(total)/Math.log(1024))))
  return [Number((total/1024**i).toFixed(2)), ['B','KB','MB','GB','TB'][i]]
}

export function TrafficCard({token}:{token:()=>Promise<string|null>}) {
  const [data,setData] = useState<Traffic>()
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  const [open,setOpen] = useState(false)
  const [visible,setVisible]=useState(false)
  const button=useRef<HTMLButtonElement>(null)
  const submit=useRef<(value:unknown)=>void>(()=>{})
  useEffect(()=>{
    let live=true
    const controller=new AbortController()
    async function sync(value?:unknown) {
      try {
        const key=await token()
        if(!key || !live) return
        const res=await fetch('/api/traffic',{method:'POST',signal:controller.signal,
          headers:{Authorization:'Bearer '+key,...(value?{'X-Traffic-Write':'1','Content-Type':'application/json'}:{})},
          body:value?JSON.stringify(value):undefined})
        if(!res.ok) throw Error()
        const body=await res.json()
        if(!live || !body || !('snapshot' in body)) return
        setVisible(true)
        setData(body.snapshot || undefined)
        setError('')
      } catch { if(live && value) setError('同步失败，请重新查询') }
      finally { if(live) setBusy(false) }
    }
    submit.current=value=>void sync(value)
    void sync()
    return ()=>{live=false;controller.abort()}
  },[token])
  useEffect(()=>{
    const target=button.current
    if(!target) return
    let timeout:number|undefined
    function receive(event:Event) {
      const result=(event as CustomEvent).detail
      window.clearTimeout(timeout)
      if(result?.state==='started'){
        setBusy(true)
        setError('')
        timeout=window.setTimeout(()=>{setBusy(false);setError('查询超时')},30000)
      } else if(result?.main && result?.pack) {
        const {main,pack,today,reset}=result
        submit.current({main,pack,today,reset})
      } else {
        setBusy(false)
        setError(errors[result?.error] || errors.page)
      }
    }
    target.addEventListener('pf-traffic',receive)
    return ()=>{target.removeEventListener('pf-traffic',receive);window.clearTimeout(timeout)}
  },[visible])
  if(!visible) return null
  const [value,unit]=data?balance(data):['—','']
  return <section className="traffic-card panel" aria-label="V2free 剩余流量">
    <div className="traffic-name"><Wifi size={18}/><span>V2free<small>剩余流量</small></span></div>
    <strong className="traffic-number">{value} <small>{unit}</small></strong>
    {data && <time className="traffic-stamp" dateTime={new Date(data.updated).toISOString()}>{new Date(data.updated).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})}</time>}
    <div className="traffic-actions">
      <button type="button" ref={button} data-planflow-traffic="" aria-label="查询流量" title="查询 V2free 流量" disabled={busy} onClick={event=>{if(!event.defaultPrevented) setError(errors.extension)}}><RefreshCw size={16}/></button>
      {data && <button type="button" aria-label="流量详情" aria-expanded={open} onClick={()=>setOpen(!open)}><ChevronDown size={18}/></button>}
    </div>
    {!data && !error && <span className="traffic-help">{busy?'正在查询…':'请在电脑端点击查询'}</span>}
    {error && <span className="traffic-error" role="status">{error}{data?' · 上次记录':''}</span>}
    {data && <div className="traffic-details" data-open={open}>
      <span>主套餐<b>{data.main}</b></span><span>流量包<b>{data.pack}</b></span>
      <span>今日已用<b>{data.today}</b></span><span>下次重置<b>{data.reset}</b></span>
      <span>更新于<b>{new Date(data.updated).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})}</b></span>
    </div>}
  </section>
}
