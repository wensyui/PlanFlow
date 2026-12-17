import {useEffect,useRef,useState} from 'react'
import {aiRequestJson} from '../../lib/ai/apiClient'
import {chinaPeriod,PRICE_TTL,type PriceEdition,type PriceMode} from '../../lib/ai/deepseekRates'
import type {AiUsageEvent} from '../../lib/ai/types'
import {Select} from '../common'

export type RateStatus={mode:PriceMode;edition:PriceEdition|null;failed:boolean;failures?:{source:string;code:string;ms:number}[];history:PriceEdition[]}
const names={official:'官方自动同步',manual:'手动设置',locked:'锁定当前价目表'}

export function costLabel(event:AiUsageEvent){
  if(event.costStatus==='unknown')return '无法计算'
  const [source,mode,period,quality]=event.pricingVersion?.split(':')??[]
  if(source!=='ds'||event.pricingId)return '手动定价估算'
  const note=quality!=='valid'||event.usageSource!=='provider'?'估算':mode==='locked'?'锁定价格':'官方价格计算'
  return note+' · '+(period==='peak'?'高峰':'空闲')
}

function RateRows({edition}:{edition:PriceEdition}){
  return <div className="rate-table">
    <span>模型 / 时段</span><span>命中</span><span>未命中</span><span>输出</span>
    {Object.entries(edition.rates).map(([model,tiers])=><div className="rate-lines" key={model}>
      <b>{model}</b>
      {(['peak','offpeak'] as const).map(key=><div key={key} className="rate-lines">
        <span>{key==='peak'?'高峰':'空闲'}</span>
        <span>{tiers[key].cached}</span><span>{tiers[key].input}</span><span>{tiers[key].output}</span>
      </div>)}
    </div>)}
  </div>
}

export function OfficialRatesPanel({id,getToken}:{id:string;getToken:()=>Promise<string|null>}){
  const [status,setStatus]=useState<RateStatus>()
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [now,setNow]=useState(Date.now)
  const seq=useRef(0)
  async function update(mode?:PriceMode,force=false){
    const n=++seq.current
    setBusy(true);setError('')
    try{
      const token=await getToken()
      if(!token)throw new Error('请重新登录')
      const data=await aiRequestJson<RateStatus>('/rates',token,{timeoutMs:32000},{
        method:'POST',body:JSON.stringify({id,mode,force})
      })
      if(n===seq.current){setStatus(data);setNow(Date.now())}
    }catch(err){
      if(n===seq.current)setError(err instanceof Error?err.message:'读取失败')
    }finally{if(n===seq.current)setBusy(false)}
  }
  useEffect(()=>{
    void update()
    const clock=setInterval(()=>setNow(Date.now()),60000)
    return ()=>{seq.current++;clearInterval(clock)}
  },[id])
  const edition=status?.edition
  const stale=edition&&now-Date.parse(edition.checked_at)>=PRICE_TTL
  const last=status?.failures?.[status.failures.length-1]
  const failure=last?.code.startsWith('DB_RPC')?'数据库保存失败':last?.code==='INVALID_TABLE'?'官网价格格式未通过校验':last?.code==='TIMEOUT'?'访问官网超时':'无法获取官网价格'
  return <section className="official-rates">
    <div className="panel-heading"><h3>DeepSeek 官方价格</h3>
      <button type="button" className="secondary-btn small" disabled={busy} onClick={()=>void update(undefined,true)}>{busy?'正在读取…':'立即更新'}</button>
    </div>
    {error&&<p className="rate-notice" role="alert">{error}</p>}
    {status&&<>
      <label>价格来源<Select value={status.mode} disabled={busy} onChange={e=>void update(e.target.value as PriceMode)}>
        {Object.entries(names).map(([v,name])=><option key={v} value={v}>{name}</option>)}
      </Select></label>
      <p>{status.mode==='manual'?'使用下方手动价格，官方价格仅供参考。':status.mode==='locked'?'已锁定当前版本，仍按北京时间切换时段。':'每 6 小时检查更新，未匹配的模型使用下方手动价格。'}</p>
      {!error&&!busy&&(status.failed?<div className="rate-notice" role="alert">
        <strong>{failure}</strong>
        <p>{edition?'继续使用上次保存的价格。':'尚未保存官方价格。未匹配手动价格的用量会标为未知。'}</p>
        {last&&<details><summary>查看诊断信息</summary>{status.failures?.map(item=>
          <div className="rate-attempt" key={item.source}><span>{item.source}</span><code>{item.code}</code><span>{(item.ms/1000).toFixed(1)} 秒</span></div>)}</details>}
      </div>:!edition?<p role="status">{status.mode==='manual'?'尚未同步官方价格，可点「立即更新」查看参考价。':'等待首次同步，可点「立即更新」重试。'}</p>:
        stale&&status.mode==='official'?<p role="status">上次核验已超过 6 小时，暂用已保存的价格。</p>:null)}
      {edition&&<>
        <p>北京时间 · {chinaPeriod(now).period==='peak'?'高峰':'空闲'} · 元 / 百万 Token</p>
        <RateRows edition={edition}/>
        <p>版本核验时间 {new Date(edition.checked_at).toLocaleString()} · <a href="https://api-docs.deepseek.com/zh-cn/quick_start/pricing/" target="_blank" rel="noreferrer">官方价目表</a></p>
        <details><summary>最近价格版本</summary>{status.history.map(row=><details key={row.id}><summary>{new Date(row.effective_at).toLocaleString()}</summary><RateRows edition={row}/></details>)}</details>
      </>}
    </>}
  </section>
}
