import { useEffect, useMemo, useRef, useState } from 'react'
import { useImperativeHandle, type Ref } from 'react'
import { localUsage, type IntentResolver, type PlanningUsage } from '../../../lib/ai/agent/intentResolver'
import type { AgentReply } from '../../../lib/ai/agent/runtime'
import { aiRequestJson } from '../../../lib/ai/apiClient'
import type { PlanningIntent } from '../../../lib/ai/agent/compoundPlan'

import type { Project } from '../../../types'
import { localDateTimeString } from '../../../date'
import { bindPlanningItems, type PlanningRef } from '../../../lib/ai/agent/planningMatch'
import { startPlanning, selectPlanningMatches, type PlanningSession } from '../../../lib/ai/agent/planningSession'

import { prepareDay, type DayCandidate, type ApplyDay } from '../../../lib/ai/agent/dayCandidate'
import { getAiConfigStatus } from '../../../lib/ai/configApi'
import { DayPreview } from './dayPreview'
import { assessPlanning } from '../../../lib/ai/agent/planningAdvice'
import { itemKey } from '../../../lib/ai/agent/scheduleDay'
import { simulateRelease } from '../../../lib/ai/agent/releaseSimulation'
import type { PlanningPreferences } from '../../../lib/ai/agent/preferences'

const span=(slot:{start:string;end:string})=>slot.start.slice(11,16)+'–'+slot.end.slice(11,16)

function ReleasePreview({result}:{result:ReturnType<typeof simulateRelease>}){
  if(!result.ok) return <p className="muted-paragraph">暂未模拟 · {result.error}</p>
  const {range,window,before,after,released,kept,breaks}=result
  return <section className="release-preview" aria-label="排程模拟">
    <strong>排程模拟 · {span(range)}</strong>
    <p>可用 {before.minutes} → {after.minutes} 分钟 · 拟释放 {released.length} 个时间块</p>
    <div>可用范围 {span(window)} · {after.gaps.length?after.gaps.map(span).join('、'):'无空档'}</div>
    {!!breaks.length&&<div>固定休息 · {breaks.map(span).join('、')}</div>}
    {!!released.length&&<details open><summary>拟释放的原安排</summary>
      {released.map((b,i)=><div key={i}>{span(b)} · {b.title} · {b.reason}</div>)}
    </details>}
    {!!kept.length&&<details><summary>保留 {kept.length} 个时间块</summary>
      {kept.map((b,i)=><div key={i}>{span(b)} · {b.title} · {b.reason}</div>)}
    </details>}

    <small>移出排程会保留任务。</small>
  </section>
}

export function IntentReview({draftRef,resolver,reviewOnOpen,userId,canWrite,apply,preferences,projects,initial,session,resume,close,send,edit,configId,model,today,getAccessToken}:{
  draftRef:Ref<PlanningSession>;resolver:IntentResolver;reviewOnOpen:boolean;userId:string|null;canWrite:boolean;apply:ApplyDay
  preferences?:PlanningPreferences;projects:Project[];session?:PlanningSession;resume:(plan:PlanningIntent,usage:PlanningUsage)=>void;initial:PlanningIntent;close:()=>void;send:()=>void;edit:()=>void;configId:string;model:string;today:string;getAccessToken:()=>Promise<string|null>
}){
  const [firstReview]=useState(()=>reviewOnOpen&&canWrite&&userId&&!initial.simulate
    ?prepareDay(userId,initial,projects,preferences,localDateTimeString()):undefined)
  const [candidate,setCandidate]=useState<DayCandidate|undefined>(firstReview?.ok?firstReview.candidate:undefined)
  const [plan,setPlan]=useState(initial)
  const [status,setStatus]=useState(firstReview&&!firstReview.ok?firstReview.error:'')
  const [usage,setUsage]=useState(session?.usage??localUsage)
  const [backup,setBackup]=useState<PlanningIntent>()
  const [busy,setBusy]=useState(false)
  const pending=useRef<AbortController>()
  useEffect(()=>()=>pending.current?.abort(),[])
  async function refine(){
    if(busy||backup) return
    const controller=new AbortController()
    pending.current=controller
    setBusy(true)
    try{
      const result=await resolver.resolve(initial,today,controller.signal,getAccessToken,(token,content)=>
        aiRequestJson<AgentReply>('/chat',token,{timeoutMs:15000},{
        method:'POST',signal:controller.signal,headers:{'X-PlanFlow-Mode':'agent-read','X-PlanFlow-Expert':'intent'},
        body:JSON.stringify({providerConfigId:configId,model:model||undefined,messages:[{role:'user',content}]})
      }))
      if(controller.signal.aborted) return
      setUsage(result.usage)
      if(!result.plan){
        setStatus('模型未返回有效结果，已保留当前内容。可直接继续补充或重试。')
        return
      }
      setBackup(plan)
      setPlan(result.plan)
      setStatus(result.cached?'已复用本次解析结果，未重复请求模型。':'已用模型解析，请对照原文核对。')
    }catch{
      if(!controller.signal.aborted) setStatus('模型未返回有效结果，已保留当前内容。')
    }finally{if(!controller.signal.aborted) setBusy(false)}
  }

  function choose(index:number,ref?:PlanningRef,preferTemporary=false){
    setPlan({...plan,items:plan.items.map((item,i)=>i===index?{...item,ref,preferTemporary}:item)})
  }
  const [now,setNow]=useState(()=>localDateTimeString())
  useEffect(()=>{
    const timer=window.setInterval(()=>setNow(localDateTimeString()),10000)
    return ()=>window.clearInterval(timer)
  },[])
  const {matches,preview,day,advice}=useMemo(()=>assessPlanning(plan,projects,preferences,now),[plan,projects,preferences,now])

  const card=useRef<HTMLDivElement>(null)
  useImperativeHandle(draftRef,()=>({
    ...(session?selectPlanningMatches(session,plan,projects):startPlanning(plan,projects,null)),usage
  }),[session,plan,projects,usage])
  useEffect(()=>{
    const thread=card.current?.closest('.ai-assistant-thread')
    if(thread) thread.scrollTop=thread.scrollHeight
  },[candidate,status])

  function review(){
    if(!canWrite||!userId||busy) return
    const result=prepareDay(userId,plan,projects,preferences,now)
    setStatus(result.ok?'':result.error)
    if(result.ok) setCandidate(result.candidate)
  }
  async function confirm(){
    if(!candidate||!canWrite||busy||pending.current?.signal.aborted) return
    const controller=new AbortController()
    pending.current=controller
    setBusy(true)
    try{
      const token=await getAccessToken()
      if(!token||controller.signal.aborted) throw new Error()
      const gate=await getAiConfigStatus(token)
      if(controller.signal.aborted) return
      if(!gate.writeEnabled){setStatus('服务端已关闭写入，请返回核对。');return}
      const result=apply(candidate)
      if(!result.ok) setStatus(result.error??'无法应用排程，请返回核对。')
    }catch{
      if(!controller.signal.aborted) setStatus('未能完成确认，请检查账号和同步状态。')
    }finally{if(!controller.signal.aborted) setBusy(false)}
  }
  if(candidate){
    const {date,changes,released,kept,removed,existingCount,newCount,warnings,deferred}=candidate.summary
    return <div ref={card} className="ai-assistant-confirm schedule-card day-confirm" aria-label="确认排程变更">
        <header><strong>{date} · 待确认</strong><span>尚未写入</span></header>
        {plan.anchor&&<p>{plan.constraints[0]}，休息不创建任务。</p>}
        <div className="schedule-compare">
          {released.length>0&&<section className="schedule-before"><b>{plan.operation==='move'?'移动前':'将释放的安排'}</b>
            {released.map((b,i)=><div key={i}><time>{span(b)}</time><span>{b.title}</span></div>)}
          </section>}
          {!!changes.length&&<section><b>{plan.operation==='move'?'移动后':'新排程'}</b>
            {changes.map((b,i)=><div key={i}><time>{span(b)}</time><span>{b.title}{b.kind!=='已有任务'&&<small> · {b.kind}</small>}</span></div>)}
          </section>}
        </div>
        {removed.map((b,i)=><p key={i}>「{b.title}」{b.hasOtherSlots?'保留其他时间块':'将恢复为未排程'}，任务本身保留。</p>)}
        <details><summary>变更详情 · 新增临时任务 {newCount} 项 · 已有任务 {existingCount} 项</summary>
          <p>释放 {released.length} 个时间块 · 保留 {kept.length} 个时间块</p>
          {kept.map((b,i)=><div key={i}>{span(b)} · {b.title} · {b.reason}</div>)}
        </details>
        {!!deferred.length&&<p>本次暂缓 · {deferred.join('、')}</p>}
        {warnings.map((w,i)=><p key={i}>{w}</p>)}
        <p role="alert">{status}</p>
        <div className="modal-actions">

          <button type="button" className="secondary-btn" disabled={busy} onClick={close}>取消</button>
          <button type="button" className="secondary-btn" disabled={busy} onClick={()=>{if(plan.conversational&&!status){resume(plan,usage);return}setStatus('');setNow(localDateTimeString());setCandidate(undefined)}}>返回调整</button>
          <button type="button" className="primary-btn" disabled={busy||!canWrite} onClick={()=>void confirm()}>{busy?'正在校验…':'确认全部'}</button>
        </div>
      </div>
  }
  const {scope}=plan
  return <div ref={card} className="ai-assistant-confirm schedule-card planning-intent">
      <header><strong>排程草稿</strong><button type="button" className="secondary-btn small" onClick={close}>关闭</button></header>
      <div role="status" className="planning-guidance">{advice.prompt}</div>
      <strong>{plan.simulate?'仅模拟 · ':''}{{append:'增量排程',adjust:'调整排程',replace:'重新排程'}[plan.mode]} · {{existing:'原有任务',specified:'指定清单',mixed:'原有任务与新增事项'}[plan.taskSource]}</strong>
      <p>{[scope.date,scope.period&&{morning:'上午',afternoon:'下午',evening:'晚上',day:'全天'}[scope.period], [scope.start,scope.end].filter(Boolean).join('–'),plan.ordered?'按顺序':''].filter(Boolean).join(' · ')}</p>
      {plan.mode==='replace'&&<p>重排时可释放范围内未受保护的旧排程，任务本身保留。</p>}
      {plan.items.length>0&&<details className="schedule-items"><summary>核对任务与时长 · {plan.items.length} 项</summary><ol className="planning-matches">{plan.items.map((item,i)=>{
        const {selected,kind,reason,choices}=matches[i]
        const key=itemKey({...item,ref:selected?.ref??item.ref})
        const override=plan.timing?.durations?.[key]
        const minutes=override??matches[i].minutes
        const source=override?'本次调整':matches[i].source
        const meal=day?.rows.some(r=>r.meal && itemKey(r.item)===key)
        return <li key={i} data-current={advice.index===i}>
          <b>{item.title} · {minutes===null?'时长待核对':minutes+' 分钟'}</b>{source&&<small>（{source}）</small>}
          {selected&&<div>{selected.label} · {selected.title}{selected.ref.kind==='task'&&selected.checkinId?' · 已关联打卡':''}</div>}
          {kind==='temporary'&&<div>{meal?'复用固定休息 · 无需新增任务':'拟新增临时任务 · 收集箱'}</div>}
          {reason&&<div>{reason}</div>}
          {minutes===null&&(kind==='temporary'||kind==='matched')&&<div>请补充时长
            {[15,30,45,60].map(n=><button key={n} type="button" disabled={busy} className="secondary-btn small"
              onClick={()=>setPlan({...plan,items:plan.items.map((row,index)=>index===i?{...row,minutes:n}:row)})}>{n} 分钟</button>)}
          </div>}
          {matches[i].canProposeNew&&<button type="button" className="text-btn" disabled={busy} onClick={()=>choose(i,undefined,true)}>都不是，拟新增临时任务</button>}
          {(kind==='choose'||kind==='stale'||choices.length>1)&&choices.map((c,j)=>
            <button type="button" key={j} className="secondary-btn small" disabled={busy||!!c.blocked}
              onClick={()=>choose(i,c.ref)}>{j+1}. {c.label} · {c.title}{c.minutes?' · '+c.minutes+' 分钟':''}{c.blocked?' · '+c.blocked:''}</button>)}
          {kind==='stale'&&<button type="button" className="text-btn" onClick={()=>choose(i)}>解除失效关联</button>}
        </li>
      })}</ol></details>}
      {!!plan.preserve.length&&<p>保留排程 · {plan.preserve.join('、')}</p>}
      {!!plan.removeFromSchedule.length&&<p>移出排程 · {plan.removeFromSchedule.join('、')}</p>}
      {plan.constraints.map((c,i)=><p key={i}>{c}</p>)}
      {plan.missing.slice(1).map((c,i)=><p key={i}><strong>{c}</strong></p>)}
      {preview.ok&&day&&<DayPreview result={day} options={plan.timing} update={timing=>setPlan({...plan,timing})}
        end={preview.window.end.slice(11)} maxEnd={preview.range.end.slice(11)==='24:00'?'23:59':preview.range.end.slice(11)}/>}
      <details className="schedule-analysis"><summary>查看原安排与空档</summary><ReleasePreview result={preview}/></details>
      {session?.clarification&&<p role="status">{session.clarification}</p>}
      {session?.changes.map((change,i)=><p key={i}>{change}</p>)}
      {!!session?.history.length&&<details><summary>查看补充记录</summary>{session.history.map((q,i)=><p key={i}>{q}</p>)}</details>}
      <details className="planning-usage"><summary>规划诊断 · {usage.requests?'模型请求 '+usage.requests+' 次':'本地计算'} · {usage.tokens==null?'Token 未知':usage.tokens+' tokens'}</summary>
        <div>本地补充 {session?.revision??0} 次 · 解析复用 {usage.hits} 次 · 请求耗时 {usage.elapsedMs} ms</div>
        <div>{usage.cost==null?'费用未知':'费用约 ¥'+usage.cost.toFixed(5)}{usage.unrecorded?' · 用量记录不完整':''}{usage.failure?' · 失败阶段 '+usage.failure:''}</div>
        <small>仅统计本次规划的意图解析，不含其他聊天或查询。</small>
      </details>
      <details><summary>查看原文</summary>{plan.source}</details>
      <p className="muted-paragraph">未修改任务和排程。{session?'可继续输入“第二项改为45分钟”或“先做年审”。':'模型解析会发送原文和日期，可能产生费用。'}</p>
      {status&&<p role="status">{status}</p>}
      <div className="modal-actions">
        {!session&&<button type="button" className="secondary-btn" onClick={edit}>返回修改</button>}
        {backup&&<button type="button" className="secondary-btn" onClick={()=>{setPlan(backup);setBackup(undefined);setStatus('已恢复本地方案。')}}>恢复本地方案</button>}
        {!session&&!backup&&<button type="button" className="secondary-btn" disabled={busy||!configId} onClick={refine}>{busy?'正在解析…':'用模型解析'}</button>}
        <button type="button" className="primary-btn" disabled={busy} onClick={()=>resume(bindPlanningItems(plan,matches),usage)}>继续补充</button>
        {!plan.simulate&&day&&canWrite&&advice.step!=='empty'&&<button className="primary-btn" type="button" disabled={busy||!day.complete} onClick={review}>核对全部变更</button>}
        {!session&&!plan.simulate&&<button type="button" className="secondary-btn" disabled={busy} onClick={send}>按原流程发送原文</button>}
      </div>
    </div>
}
