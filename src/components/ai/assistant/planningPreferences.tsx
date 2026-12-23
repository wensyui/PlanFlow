import { useState } from 'react'
import { Modal } from '../../common'
import { type MemoryCommand, validPreferences, type PlanningPreferences } from '../../../lib/ai/agent/preferences'

export function PreferenceEditor({ current, onSave }: {
  current?: PlanningPreferences
  onSave: (value?: PlanningPreferences) => void
}) {
  const [draft, setDraft] = useState<PlanningPreferences>(current ?? { goal: '', start: '09:00', end: '18:00', weekdays: true })
  const valid = validPreferences(draft)
  return <details className="planning-preferences" open={!!current}>
    <summary>规划记忆 · {current ? '已启用' : '未启用'}</summary>
    <small>也可直接发送“记住我晚上七点到十点学习”“查看记忆”或“清除记忆”。按账号保存在此浏览器，新建会话后仍生效。分析和阶段规划时会发给模型，请勿填写敏感信息。固定休息每天生效，AI 排程会避开这些时间，不移动已有任务。</small>
    <label>近期目标<input maxLength={160} placeholder="例如，准备暑期实习" value={draft.goal} onChange={e => setDraft({...draft, goal:e.target.value})}/></label>
    <label>可用时间从<input type="time" step={900} value={draft.start} onChange={e => setDraft({...draft, start:e.target.value})}/></label>
    <label>可用时间至<input type="time" step={900} value={draft.end} onChange={e => setDraft({...draft, end:e.target.value})}/></label>
    <strong>每日固定休息</strong>
    <small>可分别添加用餐和午休。也可发送“记住每天 12:00 到 13:30 午休，18:00 到 19:00 吃饭”。</small>
    {draft.breaks?.map((b,i) => <div className="planning-break" key={i}>
      {(['start','end'] as const).map(field => <input key={field} type="time" step={900}
        aria-label={'休息 ' + (i+1) + (field === 'start' ? ' 开始' : ' 结束')} value={b[field]}
        onChange={e => setDraft({...draft, breaks:draft.breaks?.map((row,j) => i === j ? {...row,[field]:e.target.value} : row)})}/>)}
      <button type="button" className="text-btn" onClick={() => setDraft({...draft, breaks:draft.breaks?.filter((_,j)=>i!==j)})}>移除</button>
    </div>)}
    <button type="button" className="secondary-btn small" disabled={(draft.breaks?.length ?? 0)>=16}
      onClick={() => setDraft({...draft, breaks:[...(draft.breaks ?? []), {start:'12:00',end:'13:00'}]})}>＋ 添加休息时段</button>
    <label>阶段排程跳过周末<input type="checkbox" checked={draft.weekdays} onChange={e => setDraft({...draft, weekdays:e.target.checked})}/></label>
    {!valid && <small role="alert">请按 15 分钟选择时间，结束时间应晚于开始时间。</small>}
    <div className="modal-actions">
      {current && <button type="button" className="text-btn" onClick={() => onSave()}>清除记忆</button>}
      <button type="button" className="secondary-btn" disabled={!valid} onClick={() => onSave({...draft, goal:draft.goal.trim()})}>保存记忆</button>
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
    ? [p.goal || '未设置', p.start + ' – ' + p.end, p.weekdays ? '跳过周末' : '包含周末', p.breaks?.map(b=>b.start+'–'+b.end).join('、') || '无']
    : ['—','—','—','—']
  const before = describe(current), after = describe(next)
  const changed = !view && before.some((v,i) => v !== after[i])
  return <Modal title={view ? '规划记忆' : next ? '更新规划记忆' : '清除规划记忆'} onClose={onClose}>
    <div className="agent-settings">
      <div className="ai-op-grid">
        <div className="ai-op-grid-head"><span>偏好</span><span>当前</span><span>{!view && '确认后'}</span></div>
        {['近期目标','每日时段','阶段排程','固定休息'].map((label,i) =>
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
