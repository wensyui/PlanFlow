import { DayCardActions } from './dayCard'
import { lunarLabel,supportsLunar } from '../lib/lunarDay'
import { useState } from 'react'
import { ChevronRight, MoreHorizontal, Plus } from 'lucide-react'
import { ConfirmDialog, Modal, Select } from './common'
import { useMobileFormGuard } from '../lib/mobileDirtyForm'
import { distance, homeDays, modes, normalizeDays, rank, repeats, timing } from '../lib/importantDays'
import type { ImportantDay as Day } from '../lib/importantDays'
import type { Project } from '../types'

export type DayPanel = {id:string, view:'detail'|'edit'|'menu'|'delete'|'new'}
interface Props {
  days:Day[]
  today:string
  open:(panel:DayPanel|null)=>void
}
export function DayStrip({days,today,open,more}:{more:()=>void}&Props) {
  const visible=homeDays(days,today)
  if(!visible.length) return null
  return <div className="id-strip"><div>{visible.map(d=><button key={d.id} onClick={()=>open({id:d.id,view:'detail'})}>
    <span>{d.title}</span><strong>{timing(d,today).label}</strong>
  </button>)}</div><button aria-label="查看全部重要日" onClick={more}><ChevronRight size={16}/></button></div>
}

const categories=['学习','工作','生活','纪念','生日','旅行','财务','其他']
const options=(items:string[])=>items.map(v=><option value={v} key={v}>{v}</option>)
const flags={weekdaysOnly:'倒计时只算工作日',pushEnabled:'同时发送 Web 推送',showOnHome:'首页展示',showOnCalendar:'日历展示',pinned:'置顶',includeStartDay:'起始当天算第 1 天'}
type Flag=keyof typeof flags
type Save=(id:string,change:Partial<Day>|null,create?:boolean)=>void

export function DayPage({days,today,open}:Props) {
  const [filter,setFilter]=useState('全部')
  const [category,setCategory]=useState('')
  const [sort,setSort]=useState('默认排序')
  const [list,setList]=useState(false)
  const active=days.filter(d=>!d.archived)
  const group=(d:Day)=>d.archived?'已归档':d.repeat!=='none'?'周期':timing(d,today).up?'正计时':'倒计时'
  const match=(d:Day,f:string)=>f==='全部'?!d.archived:group(d)===f
  const rows=days.filter(d=>match(d,filter)&&(!category||category===d.category)).sort((a,b)=>{
    if(sort==='创建时间') return b.createdAt.localeCompare(a.createdAt)
    if(sort==='自定义排序') return a.sortOrder-b.sortOrder
    if(sort==='默认排序') return Number(b.pinned)-Number(a.pinned)||rank(a,today)-rank(b,today)
    return (Math.abs(timing(a,today).left)-Math.abs(timing(b,today).left))*(sort==='由近到远'?1:-1)
  })
  const section=(d:Day)=>sort!=='默认排序'||d.archived?'':d.pinned?'置顶':timing(d,today).up||d.date<today&&d.repeat==='none'?'已经过去':'即将到来'
  return <section className="id-page">
    <div className="id-bar"><h2>重要日</h2><button className="primary-btn small" onClick={()=>open({id:'',view:'new'})}><Plus size={16}/>新建重要日</button></div>
    <div className="id-tabs">{['全部','倒计时','正计时','周期','已归档'].map(f=><button key={f} aria-pressed={filter===f} onClick={()=>setFilter(f)}>{f} {days.filter(d=>match(d,f)).length}</button>)}</div>
    <div className="id-bar"><Select aria-label="分类筛选" value={category} onChange={e=>setCategory(e.target.value)}><option value="">全部分类</option>{options([...new Set(days.map(d=>d.category).filter(Boolean))])}</Select>
      <button className="text-btn id-layout" onClick={()=>setList(!list)}>{list?'卡片视图':'列表视图'}</button>
      <Select aria-label="重要日排序" value={sort} onChange={e=>setSort(e.target.value)}>{options(['默认排序','由近到远','由远到近','创建时间','自定义排序'])}</Select></div>
    {!rows.length&&<p className="muted-paragraph">{active.length?'没有符合条件的重要日':'暂无重要日'}</p>}
    {[...new Set(rows.map(section))].map(s=><div key={s}>{s&&<h3>{s}</h3>}<div className={list?'id-grid id-list':'id-grid'}>
      {rows.filter(d=>section(d)===s).map(d=>{
        const {label,date}=timing(d,today)
        return <div className="id-item" key={d.id} data-category={d.category}>
        <button className="id-main" onClick={()=>open({id:d.id,view:'detail'})}><span><i data-empty={!d.icon} style={{borderColor:d.color}}>{d.icon||'●'}</i>{d.title}</span><strong>{label.split(/(\d+)/).map((part,i)=>i%2?<b key={i}>{part}</b>:part)}</strong><small>{date} {d.category}</small></button>
        <button aria-label={d.title+'更多操作'} onClick={()=>open({id:d.id,view:'menu'})}><MoreHorizontal size={18}/></button>
      </div>})}
    </div></div>)}
  </section>
}

export function DayDialog({canManage,panel,days,today,open,save,projects,newId}:Props&{canManage:boolean,panel:DayPanel,save:Save,projects:Project[],newId:()=>string}) {
  if(!canManage&&panel.view!=='detail') return null
  const d=days.find(x=>x.id===panel.id)
  const close=()=>open(null)
  const change=(patch:Partial<Day>)=>{save(panel.id,patch);close()}
  if(panel.view==='new'||panel.view==='edit'&&d) return <DayForm day={d} today={today} projects={projects} close={close} save={save} newId={newId}/>
  if(!d) return null
  const edit=()=>open({id:d.id,view:'edit'})
  if(panel.view==='delete') return <ConfirmDialog title="删除重要日" message={'确定删除「'+d.title+'」？'} danger confirmLabel="删除" onConfirm={()=>{save(d.id,null);close()}} onClose={close}/>
  if(panel.view==='menu') return <Modal title={d.title} onClose={close}><div className="id-menu">
    <button onClick={edit}>编辑与提醒</button>
    {!d.archived&&<><button onClick={()=>change({pinned:!d.pinned})}>{d.pinned?'取消置顶':'置顶'}</button>
    <button onClick={()=>change({showOnHome:!d.showOnHome})}>{d.showOnHome?'从首页隐藏':'在首页展示'}</button></>}
    <button onClick={()=>change({archived:!d.archived})}>{d.archived?'恢复':'归档'}</button>
    <button onClick={()=>open({id:d.id,view:'delete'})}>删除</button>
  </div></Modal>
  const t=timing(d,today)
  const project=projects.find(p=>p.id===d.projectId)
  const percent=d.startDate?Math.min(100,Math.max(0,Math.round(distance(today,d.startDate)/distance(d.date,d.startDate)*100))):null
  return <Modal title={d.icon+' '+d.title} onClose={close}><div className="id-form">
    <div className="id-summary"><b>{t.label}</b>{d.date}{d.repeat!=='none'&&' · '+repeats[d.repeat]+' · 下次 '+t.date}</div>
    {d.repeat==='lunar'&&<div>{lunarLabel(d.date)}</div>}
    {d.weekdaysOnly&&<small>工作日按周一至周五计算，不含节假日调休。提醒按自然日提前。</small>}
    <DayCardActions day={d} today={today}/>
    {percent!==null&&<div>时间进度 {percent}% <progress value={percent} max={100}/></div>}
    {project&&<div>关联项目　{project.title}</div>}
    {d.category&&<div>分类　{d.category}</div>}
    {!!d.reminderDays.length&&<div>提醒　{d.reminderDays.map(n=>n?'提前 '+n+' 天':'当天').join('、')}</div>}
    {!!d.milestones.length&&<div>纪念日　第 {d.milestones.join('、')} 天</div>}
    {d.note&&<p>{d.note}</p>}
    {canManage&&!d.archived&&(['showOnHome','showOnCalendar'] as const).map(k=><label key={k}>{flags[k]}<input type="checkbox" checked={d[k]} onChange={()=>save(d.id,{[k]:!d[k]})}/></label>)}
    {canManage&&<button className="primary-btn" onClick={edit}>编辑</button>}
  </div></Modal>
}

function DayForm({day,today,projects,close,save,newId}:{day?:Day,today:string,projects:Project[],close:()=>void,save:Save,newId:()=>string}) {
  const [icon,setIcon]=useState(day?.icon??'')
  const [picking,setPicking]=useState(false)
  const [repeat,setRepeat]=useState<string>(day?.repeat||'none')
  const [date,setDate]=useState(day?.date||today)
  const [category,setCategory]=useState(day?.category||'')
  const custom='__custom_category__'
  const guard=useMobileFormGuard(close)
  const [error,setError]=useState('')
  const flag=(k:Flag)=><label key={k}>{flags[k]}<input type="checkbox" name={k} defaultChecked={day ? day[k] : k==='showOnCalendar'}/></label>
  const submit=(form:HTMLFormElement)=>{
    const data=new FormData(form)
    const value=(k:string)=>String(data.get(k)||'').trim()
    const nums=(k:string)=>value(k)?value(k).split(/[,，、\s]+/).map(Number):[]
    const reminderDays=nums('reminderDays'), milestones=nums('milestones')
    if(repeat==='lunar'&&!supportsLunar) return setError('当前环境不支持农历')
    if(!value('title')) return setError('请填写名称')
    if(value('startDate')>=value('date')) return setError('开始日期应早于目标日期')
    if([...reminderDays,...milestones].some(n=>!Number.isSafeInteger(n)||n<0)||milestones.includes(0)) return setError('请填写整数天数，纪念里程碑从 1 开始')
    const id=day?.id||newId()
    const [item]=normalizeDays([{...day,...Object.fromEntries(data),id,createdAt:day?.createdAt||new Date().toISOString(),sortOrder:Number(value('sortOrder')),reminderDays,milestones,...Object.fromEntries(Object.keys(flags).map(k=>[k,data.has(k)]))}])
    if(!item) return setError('请检查日期')
    save(id,item,!day)
    close()
  }
  return <><Modal title={day?'编辑重要日':'新建重要日'} onClose={guard.requestClose}>
    <form className="form-stack id-form" ref={guard.formRef} onSubmit={e=>{e.preventDefault();submit(e.currentTarget)}}>
      <div className="id-title"><input type="hidden" name="icon" value={icon}/><button type="button" className="secondary-btn" aria-label="选择图标" aria-expanded={picking} onClick={()=>setPicking(!picking)}>{icon||'●'}</button><input name="title" aria-label="重要日名称" required placeholder="重要日名称" maxLength={100} defaultValue={day?.title}/><input type="color" aria-label="主题色" name="color" defaultValue={day?.color||'#6962dd'}/></div>
      {picking&&<div className="id-icons" role="group" aria-label="重要日图标">
        <button type="button" aria-label="不设图标" aria-pressed={!icon} onClick={()=>{setIcon('');setPicking(false)}}>●</button>
        {'📅 🎂 🎓 ❤️ 💍 🎉 🏠 ✈️ 🌱 📚 💼 💰 🏃 🏆 🏁 🎯 ⏳ ⭐ 🌙 🎁 🎵 🐾 ☕ 🚀'.split(' ').map(v=><button type="button" key={v} aria-pressed={icon===v} onClick={()=>{setIcon(v);setPicking(false)}}>{v}</button>)}
      </div>}
      <label>日期<input type="date" name="date" required value={date} onChange={e=>setDate(e.target.value)}/></label>
      <label>计时方式<Select aria-label="计时方式" name="mode" defaultValue={day?.mode}>{Object.entries(modes).map(([k,v])=><option key={k} value={k}>{v}</option>)}</Select></label>
      <label>重复<Select aria-label="重复" name="repeat" value={repeat} onChange={e=>setRepeat(e.target.value)}>{Object.entries(repeats).map(([k,v])=><option key={k} value={k}>{v}</option>)}</Select></label>
      {repeat==='lunar'&&date&&<small>按上方公历日期换算为{lunarLabel(date)}。无对应闰月时用普通月，缺少三十时用廿九。</small>}
      <label>分类<Select aria-label="分类" name="categoryChoice" value={category} onChange={e=>setCategory(e.target.value)}><option value="">未分类</option>{options([...new Set([...categories,...(day?.category?[day.category]:[])])])}<option value={custom}>自定义分类</option></Select></label>
      {category===custom?<label>分类名称<input name="category" required maxLength={30}/></label>:<input type="hidden" name="category" value={category}/>}
      {flag('showOnHome')}{flag('showOnCalendar')}{flag('pinned')}
      <label>提前提醒（天）<input name="reminderDays" placeholder="如 0,1,7（0 为当天）" defaultValue={day?.reminderDays.join(',')}/></label>
      <details><summary>更多设置</summary>
        <label>关联项目<Select aria-label="关联项目" name="projectId" defaultValue={day?.projectId}><option value="">无</option>{projects.map(p=><option key={p.id} value={p.id}>{p.title}</option>)}</Select></label>
        <label>开始日期<input type="date" name="startDate" defaultValue={day?.startDate}/></label>
        {flag('includeStartDay')}
        {flag('weekdaysOnly')}
        <small>只算周一至周五，不含节假日调休。提前提醒仍按自然日。</small>
        <label>正计时里程碑<input name="milestones" placeholder="如 100,365,520" defaultValue={day?.milestones.join(',')}/></label>
        {flag('pushEnabled')}
        <small>需先在设置中订阅推送，按任务提醒时间发送提前提醒和里程碑。</small>
        <label>排序值<input name="sortOrder" type="number" placeholder="越小越靠前" defaultValue={day?.sortOrder}/></label>
        <label>备注<textarea name="note" defaultValue={day?.note}/></label>
      </details>
      {error&&<div role="alert">{error}</div>}
      <div className="id-actions"><button className="secondary-btn" type="button" onClick={guard.requestClose}>取消</button><button className="primary-btn">保存</button></div>
    </form>
  </Modal>{guard.confirmOpen&&<ConfirmDialog title="放弃修改？" message="尚未保存重要日。" confirmLabel="放弃修改" onClose={guard.cancelDiscard} onConfirm={guard.discardAndClose}/>}</>
}
