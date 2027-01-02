import { LayoutGrid } from 'lucide-react'
import { registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { useEffect, useRef, useState } from 'react'
import type { Project } from '../types'
import { isAndroidApp } from './androidNotifications'
import { getPlanMeta } from '../lib/meta'
import { applyStamps, widgetData, type Stamp } from '../lib/widgets'
import { readAck, readDraft } from '../cloudDraft'
import { readRawProjects } from '../storage'

type Page='home'|'schedule'|'important-days'|'checkin'
const names=['当前重点','每日计划','重要日','打卡','番茄钟']
const themes={auto:'跟随应用',flow:'科技极简',sketch:'治愈手账',ink:'古风',volt:'粉色高压电',black:'高压电 · 黑',night:'极简 · 深色'}
type Config={theme:string; pin:string; private:boolean; art:boolean; size:number; opacity:number; radius:number; single:boolean}
type Instance={id:number;kind:number;config:Config}
type Status={registered:boolean;supported:boolean;count:number;instances:Instance[]}
type Action={owner:string;page:Page;task?:string}
const widget=registerPlugin<{
  publish(options:{cloudVersion?:number;dirty?:boolean;snapshot:string;owner:string;ack:string[]}):Promise<void>
  pending(options:{owner:string}):Promise<{ops:Stamp[]}>
  inspect(options:{kind:number}):Promise<Status>
  pin(options:{kind:number}):Promise<{requested:boolean}>
  configure(options:{id:number;config:Config;owner:string}):Promise<void>
  addListener(name:'open',cb:(e:Action)=>void):Promise<PluginListenerHandle>
}>('WidgetBridge')

function saved(owner:string,projects:Project[]){
  const stored=owner==='local'?JSON.parse(readRawProjects()||'[]'):
    readDraft(owner).draft?.projects ?? readAck(owner).ack?.projects
  if(!stored)return false
  const a=getPlanMeta(stored), b=getPlanMeta(projects)
  return JSON.stringify(a.checkinRecords)===JSON.stringify(b.checkinRecords)
    && JSON.stringify(a.tombstones)===JSON.stringify(b.tombstones)
}

export function useTodayWidget(projects:Project[],day:string,owner:string|null,ready:boolean,cloudVersion:number,dirty:boolean,blocked:boolean,
  commit:(ops:Stamp[])=>void, open:(page:Page,task?:string)=>void){
  const [message,setMessage]=useState('')
  const [version,refresh]=useState(0)
  const [action,setAction]=useState<Action>()
  const publishing=useRef(0)
  useEffect(()=>{
    if(!isAndroidApp)return
    const handle=widget.addListener('open',setAction)
    const wake=()=>{if(!document.hidden)refresh(n=>n+1)}
    const observer=new MutationObserver(wake)
    observer.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme','data-style']})
    document.addEventListener('visibilitychange',wake)
    window.addEventListener('focus',wake)
    return ()=>{observer.disconnect();document.removeEventListener('visibilitychange',wake);window.removeEventListener('focus',wake);void handle.then(h=>h.remove())}
  },[])
  useEffect(()=>{
    if(!action || !ready)return
    if(action.owner===owner && ['home','schedule','checkin','important-days'].includes(action.page))open(action.page,action.task)
    setAction(undefined)
  },[action,ready,owner])
  useEffect(()=>{
    if(!isAndroidApp)return
    const sequence=++publishing.current
    async function sync(){
      if(!owner || !ready)return widget.publish({snapshot:'',owner:'',ack:[]})
      const {ops}=await widget.pending({owner})
      if(sequence!==publishing.current)return
      if(ops.length && !blocked){
        const meta=getPlanMeta(projects)
        if(applyStamps(meta,ops)!==meta){commit(ops);return}
        if(!saved(owner,projects)){setMessage('桌面打卡仍在本机队列，等待保存。');return}
      }
      const {style,theme}=document.documentElement.dataset
      const snapshot=JSON.stringify({...widgetData(projects,day),theme:style==='sketch'?'sketch':theme==='dark'?'night':'flow'})
      await widget.publish({snapshot,cloudVersion,dirty,owner,ack:blocked?[]:ops.map(op=>op.id)})
      if(sequence===publishing.current)setMessage(blocked?'存在数据冲突，桌面打卡等待处理。':'')
    }
    void sync().catch(()=>setMessage('组件刷新失败，请重新打开应用'))
    return ()=>{publishing.current++}
  },[projects,day,owner,ready,blocked,version,cloudVersion,dirty])
  return <WidgetSettings owner={ready?owner:null} projects={projects} publishError={message}/>
}

function WidgetSettings({owner,projects,publishError}:{owner:string|null;projects:Project[];publishError:string}){
  const [kind,select]=useState(0)
  const [status,setStatus]=useState<Status>()
  const [message,setMessage]=useState('')
  const [revision,refresh]=useState(0)
  useEffect(()=>{
    let live=true
    const inspect=()=>{void widget.inspect({kind}).then(value=>{if(live)setStatus(value)}).catch(()=>{if(live)setMessage('系统检测失败')})}
    inspect()
    const resume=()=>{if(!document.hidden)inspect()}
    document.addEventListener('visibilitychange',resume)
    return ()=>{live=false;document.removeEventListener('visibilitychange',resume)}
  },[kind,revision,owner])
  async function pin(){
    try{
      const result=await widget.pin({kind})
      setMessage(result.requested?'已请求添加，请在桌面确认。':'请从桌面插件列表手动添加。')
    }catch{setMessage('添加请求失败，请从桌面插件列表添加。')}
  }
  const meta=getPlanMeta(projects)
  const targets=kind===2?(meta.importantDays??[]).filter(d=>!d.archived):kind===3?meta.checkinTasks:[]
  return <section className="panel device-panel widget-settings">
    <h3><LayoutGrid size={19}/>桌面小组件</h3>
    {kind===0 && <small>2×2 显示当前任务，3×2 展开时间信息，4×2 可预告下一项。按计划时间自动切换。</small>}
    <div className="widget-tabs">{names.map((name,i)=><button key={name} type="button" aria-pressed={i===kind} onClick={()=>{select(i);setStatus(undefined);setMessage('');refresh(n=>n+1)}}>{name}</button>)}</div>
    <p>{['显示当前与下一项，拉高查看更多安排。','按开始时间列出时段和时长。','默认展示重要日列表，可固定首项。','桌面点击先记录到本机，打开应用后保存。','桌面显示倒计时，点击控制会打开应用。'][kind]}</p>
    {status&&<small>系统组件列表：{status.registered?'已识别':'未发现'} · 快捷添加：{status.supported?'支持':'不支持'} · 已绑定：{status.count} 个</small>}
    <div className="device-actions"><button type="button" className="primary-btn small" onClick={pin}>添加到桌面</button> <button type="button" className="secondary-btn small" onClick={()=>refresh(n=>n+1)}>重新检测</button></div>
    <details><summary>如何在一加手机上添加？</summary><p>长按桌面，进入「卡片 → 全部卡片」，选择底部的「插件」。添加后回到这里调整外观或隐藏标题。</p></details>
    <p role="status">{publishError||message}</p>
    {owner && status?.instances?.map(instance=><Editor key={owner+':'+instance.id} item={instance} targets={targets} owner={owner} report={setMessage}/>)}
  </section>
}

function Editor({item,targets,owner,report}:{item:Instance;targets:{id:string;title:string}[];owner:string;report:(s:string)=>void}){
  const [config,set]=useState(item.config)
  const theme=config.theme==='auto'?document.documentElement.dataset.style==='sketch'?'sketch':document.documentElement.dataset.theme==='dark'?'night':'flow':config.theme
  const title=config.private?'••••':targets.find(t=>t.id===config.pin)?.title || targets[0]?.title || ['当前与下一项','今日时间轴','距离重要日','今日打卡','专注中'][item.kind]
  const patch=(v:Partial<Config>)=>set(c=>({...c,...v}))
  return <details open><summary>{names[item.kind]} · #{item.id}</summary>
    <div className="widget-controls">
      <div className="widget-sample" data-look={theme} style={{borderRadius:config.radius,opacity:config.opacity/100,fontSize:config.size}}>
        <small>{names[item.kind]} · 样式示例</small>
        <b>{title}</b>
        <span>{['10:00–11:30','●  10:00–11:30　90 分钟','还有 18 天','1 次　✓ 已打卡','23:45'][item.kind]}</span>
      </div>
      <label>主题<select value={config.theme} onChange={e=>patch({theme:e.target.value})}>{Object.entries(themes).map(([v,t])=><option key={v} value={v}>{t}</option>)}</select></label>
      {(item.kind===2 || item.kind===3)&&<label>固定首项<select value={config.pin} onChange={e=>patch({pin:e.target.value})}><option value="">自动排序</option>{targets.map(t=><option value={t.id} key={t.id}>{t.title}</option>)}</select></label>}
      <label>字号<select value={config.size} onChange={e=>patch({size:Number(e.target.value)})}>{[13,15,17].map(v=><option key={v} value={v}>{v} sp</option>)}</select></label>
      <label>圆角<select value={config.radius} onChange={e=>patch({radius:Number(e.target.value)})}>{[8,18,28].map(v=><option key={v} value={v}>{v} dp</option>)}</select></label>
      <label>背景不透明度 {config.opacity}%<input type="range" min="0" max="100" step="5" value={config.opacity} onChange={e=>patch({opacity:Number(e.target.value)})}/></label>
      {(['private','art','single'] as const).map((flag,i)=>flag==='single'&&![2,3].includes(item.kind)?null:<label key={flag}><input type="checkbox" checked={config[flag]} onChange={e=>patch({[flag]:e.target.checked})}/>{['隐藏标题','显示装饰','只显示一项'][i]}</label>)}
      <button type="button" className="secondary-btn small" onClick={()=>void widget.configure({id:item.id,owner,config}).then(()=>report('桌面组件已更新')).catch(()=>report('保存失败，请重新检测'))}>保存到桌面</button>
    </div>
  </details>
}
