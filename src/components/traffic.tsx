import { useEffect, useRef, useState } from 'react'
import { ChevronDown, RefreshCw, Wifi } from 'lucide-react'

const errors:Record<string,string> = {
  challenge:'V2free 要求浏览器验证', redirect:'V2free 登录跳转异常', markup:'未识别到 V2free 登录表单',
  login:'V2free 登录失败，已暂停刷新', form:'无法读取登录页', submit:'登录接口响应异常',
  session:'登录会话未生效', user:'无法读取用户中心', balance:'未识别到完整的流量余额',
  traffic:'连接 V2free 失败', busy:'正在查询流量…'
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
  const refresh = useRef(()=>{})
  useEffect(()=>{
    let live=true, pending=false, stopped=false
    const controller=new AbortController()
    let retry:number|undefined
    async function load(manual=false, attempt=0) {
      if(pending || (!manual && stopped)) return
      window.clearTimeout(retry)
      pending=true
      setBusy(true)
      try {
        const key=await token()
        if(!key || !live) return
        const res=await fetch('/api/traffic',{method:'POST',signal:controller.signal,headers:{Authorization:'Bearer '+key,'X-Refresh':manual?'1':'0'}})
        if(!live) return
        if([401,403,404].includes(res.status)){
          stopped=true
          setData(undefined)
          setError('')
          return
        }
        const body=await res.json()
        if(!live) return
        if(!res.ok){
          stopped=body?.error==='login'
          if(body?.error==='busy' && attempt<5){
            retry=window.setTimeout(()=>void load(false,attempt+1),3000)
          }
          const status=body?.upstreamStatus ? '（HTTP '+body.upstreamStatus+'）' : ''
          const hint=body?.retryAfter>Date.now() ? '，可在 '+new Date(body.retryAfter).toLocaleTimeString()+' 重试' : ''
          setError(body?.error==='busy' && attempt>=5 ? '查询超时，请重新刷新' : (errors[body?.error] || '查询失败')+status+hint)
          return
        }
        if(body?.updated && body.main && body.pack){
          stopped=false
          setData(body)
          setError('')
        }
      } catch { if(live) setError('更新失败') }
      finally { pending=false; if(live) setBusy(false) }
    }
    refresh.current=()=>void load(true)
    void load()
    const timer=setInterval(()=>{if(!document.hidden) void load()},1800000)
    return ()=>{live=false; controller.abort(); window.clearTimeout(retry); clearInterval(timer)}
  },[token])
  if(!data && !error) return null
  const [value,unit]=data?balance(data):['—','']
  return <section className="traffic-card panel" aria-label="V2free 剩余流量">
    <div className="traffic-name"><Wifi size={18}/><span>V2free<small>剩余流量</small></span></div>
    <strong className="traffic-number">{value} <small>{unit}</small></strong>
    <div className="traffic-actions">
      <button type="button" aria-label="刷新流量" disabled={busy} onClick={()=>refresh.current()}><RefreshCw size={16}/></button>
      {data && <button type="button" aria-label="流量详情" aria-expanded={open} onClick={()=>setOpen(!open)}><ChevronDown size={18}/></button>}
    </div>
    {error && <span className="traffic-error" role="status">{error}{data?' · 上次记录':''}</span>}
    {data && <div className="traffic-details" data-open={open}>
      <span>主套餐<b>{data.main}</b></span><span>流量包<b>{data.pack}</b></span>
      <span>今日已用<b>{data.today}</b></span><span>下次重置<b>{data.reset}</b></span>
      <span>更新于<b>{new Date(data.updated).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})}</b></span>
    </div>}
  </section>
}
