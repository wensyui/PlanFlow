import { useState } from 'react'
import { validPreferences, type PlanningPreferences } from '../../../lib/ai/agent/preferences'

export function PreferenceEditor({ current, onSave }: {
  current?: PlanningPreferences
  onSave: (value?: PlanningPreferences) => void
}) {
  const [draft, setDraft] = useState(current ?? { goal: '', start: '09:00', end: '18:00', weekdays: true })
  const valid = validPreferences(draft)
  return <details className="planning-preferences" open={!!current}>
    <summary>规划记忆 · {current ? '已启用' : '未启用'}</summary>
    <small>按账号保存在此浏览器，新建会话后仍生效。分析和阶段规划时会发给模型，请勿填写敏感信息。单次要求优先。</small>
    <label>近期目标<input maxLength={160} placeholder="例如，准备暑期实习" value={draft.goal} onChange={e => setDraft({...draft, goal:e.target.value})}/></label>
    <label>可用时间从<input type="time" step={900} value={draft.start} onChange={e => setDraft({...draft, start:e.target.value})}/></label>
    <label>可用时间至<input type="time" step={900} value={draft.end} onChange={e => setDraft({...draft, end:e.target.value})}/></label>
    <label>阶段排程跳过周末<input type="checkbox" checked={draft.weekdays} onChange={e => setDraft({...draft, weekdays:e.target.checked})}/></label>
    {!valid && <small role="alert">请按 15 分钟选择时间，结束时间应晚于开始时间。</small>}
    <div className="modal-actions">
      {current && <button type="button" className="text-btn" onClick={() => onSave()}>清除记忆</button>}
      <button type="button" className="secondary-btn" disabled={!valid} onClick={() => onSave({...draft, goal:draft.goal.trim()})}>保存记忆</button>
    </div>
  </details>
}
