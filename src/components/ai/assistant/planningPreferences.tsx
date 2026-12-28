import {ShareEditor} from './shareEditor'
import { useState } from 'react'
import type {Project} from '../../../types'
import {schedulableProjects} from '../../../lib/schedulePlan'
import {loadWeekDefaults,projectShares} from '../../../lib/ai/agent/preferences'
import { Modal } from '../../common'
import { breakLabels, type DailyBreak, type MemoryCommand, validPreferences, type PlanningPreferences } from '../../../lib/ai/agent/preferences'

export function PreferenceEditor({ current, onSave, projects, userId }: {
  projects:Project[]; userId:string
  current?: PlanningPreferences
  onSave: (value?: PlanningPreferences, shares?:Record<string,number>) => void
}) {
  const [draft, setDraft] = useState<PlanningPreferences>(current ?? { start: '09:00', end: '18:00', weekdays: false })
  const list=schedulableProjects(projects).filter(p=>p.status==='active'||p.status==='todo')
  const [saved]=useState(()=>loadWeekDefaults(userId))
  const [shares,setShares]=useState(()=>projectShares(list.map(p=>p.id),saved?.weights&&Object.values(saved.weights).some(Boolean)?saved.weights:Object.fromEntries(list.map(p=>[p.id,p.priority==='high'?3:p.priority==='medium'?2:1]))))
  const [edited,setEdited]=useState(false)
  const valid = validPreferences(draft)
  return <details className="planning-preferences" open={!!current}>
    <summary>规划记忆 · {current ? '已启用' : '未启用'}</summary>
    <small>也可直接发送“记住我晚上七点到十点学习”“查看记忆”或“清除记忆”。按账号保存在此浏览器，新建会话后仍生效。分析和阶段规划时会发给模型，请勿填写敏感信息。固定休息每天生效，AI 排程会避开这些时间，不移动已有任务。</small>
    <ShareEditor list={list} weights={shares} initialMode={saved?'自定占比':'优先级推荐'} onChange={next=>{setShares(next);setEdited(true)}}/>
    {edited&&!Object.values(shares).some(Boolean)&&<small>未选择项目，保存后恢复优先级推荐。</small>}
    <label>可用时间从<input type="time" step={900} value={draft.start} onChange={e => setDraft({...draft, start:e.target.value})}/></label>
    <label>可用时间至<input type="time" step={900} value={draft.end} onChange={e => setDraft({...draft, end:e.target.value})}/></label>
    <strong>每日固定休息</strong>
    <small>指定用餐时段后，单日排程可以用它安排对应餐食。未指定用途的休息需逐次确认。</small>
    {draft.breaks?.map((b,i) => <div className="planning-break" key={i}>
      {(['start','end'] as const).map(field => <input key={field} type="time" step={900}
        aria-label={'休息 ' + (i+1) + (field === 'start' ? ' 开始' : ' 结束')} value={b[field]}
        onChange={e => setDraft({...draft, breaks:draft.breaks?.map((row,j) => i === j ? {...row,[field]:e.target.value} : row)})}/>)}
      <select aria-label={'休息 '+(i+1)+' 用途'} value={b.purpose??''} onChange={e=>{
        const purpose=(e.target.value||undefined) as DailyBreak['purpose']
        setDraft({...draft,breaks:draft.breaks?.map((row,j)=>i===j?{...row,purpose}:row)})
      }}>
        <option value="">未指定用途</option>
        {Object.entries(breakLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}
      </select>
      <button type="button" className="text-btn" onClick={() => setDraft({...draft, breaks:draft.breaks?.filter((_,j)=>i!==j)})}>移除</button>
    </div>)}
    <button type="button" className="secondary-btn small" disabled={(draft.breaks?.length ?? 0)>=16}
      onClick={() => setDraft({...draft, breaks:[...(draft.breaks ?? []), {start:'12:00',end:'13:00'}]})}>＋ 添加休息时段</button>
    <label>周计划和阶段排程跳过周末<input type="checkbox" checked={draft.weekdays} onChange={e => setDraft({...draft, weekdays:e.target.checked})}/></label>
    {!valid && <small role="alert">请按 15 分钟选择时间，结束时间应晚于开始时间。</small>}
    <div className="modal-actions">
      {(current||saved) && <button type="button" className="text-btn" onClick={() => onSave()}>清除记忆</button>}
      <button type="button" className="secondary-btn" disabled={!valid} onClick={() => onSave(draft,edited?shares:undefined)}>保存记忆</button>
    </div>
  </details>
}

export function MemoryPreview({ command, current, onClose, onSave }: {
  command: MemoryCommand
  current?: PlanningPreferences
  onClose: () => void
  onSave: (next?: PlanningPreferences) => void
}) {
  const next = command.kind === 'save' ? command.value : undefined
  const view = command.kind === 'view'
  const describe = (p?: PlanningPreferences) => p
    ? [p.start + ' – ' + p.end, p.weekdays ? '跳过周末' : '包含周末', p.breaks?.map(b=>b.start+'–'+b.end+(b.purpose?' '+breakLabels[b.purpose]:'')).join('、') || '无']
    : ['—','—','—']
  const before = describe(current), after = describe(next)
  const changed = !view && before.some((v,i) => v !== after[i])
  return <Modal title={view ? '规划记忆' : next ? '更新规划记忆' : '清除规划记忆'} onClose={onClose}>
    <div className="agent-settings">
      <div className="ai-op-grid">
        <div className="ai-op-grid-head"><span>偏好</span><span>当前</span><span>{!view && '确认后'}</span></div>
        {['每日时段','阶段排程','固定休息'].map((label,i) =>
          <div key={label} className={'ai-op-row' + (!view && before[i] !== after[i] ? ' changed' : '')}>
            <span>{label}</span><span>{before[i]}</span><span>{!view && after[i]}</span>
          </div>)}
      </div>
      <small>{!current && !next ? '当前没有保存的规划记忆。' : next && !current ? '首次保存时，未指定的时段和周末选项采用上方默认值。' : ''}
        仅保存在当前浏览器的本账号下。分析和阶段规划时会提供给模型。清除记忆不会删除历史对话。</small>
      <div className="modal-actions">
        <button className="secondary-btn" onClick={onClose}>{changed ? '取消' : '关闭'}</button>
        {changed && <button className={next ? 'primary-btn' : 'danger-btn'} onClick={() => onSave(next)}>{next ? '确认保存' : '确认清除'}</button>}
      </div>
    </div>
  </Modal>
}
