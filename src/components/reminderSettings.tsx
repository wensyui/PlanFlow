import { useEffect, useState } from 'react'
import type { ReminderSettings } from '../types'
import { defaultReminders, REMINDER_INTERVAL, scheduledTime, validTime } from '../lib/reminders'
import { Select } from './common'

export function ReminderTime({label, value, onChange}: {label: string; value: string; onChange: (time: string) => void}) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  return <div className="reminder-time">
    <label>{label}<input type="time" value={draft} onBlur={()=>setDraft(value)} onChange={e=>{
      const time = e.target.value
      setDraft(time)
      if (validTime(time)) onChange(time)
    }}/></label>
    {validTime(draft) && <small>计划于 {scheduledTime(draft)} 提醒{scheduledTime(draft)!==draft && `，提前 ${Number(draft.slice(3)) % REMINDER_INTERVAL} 分钟`}</small>}
  </div>
}

export function ReminderPreferences({value, save}: {value?: ReminderSettings; save: (settings: ReminderSettings) => void}) {
  const settings = value ?? defaultReminders
  const update = (patch: Partial<ReminderSettings>) => save({...settings,...patch})
  return <div className="reminder-preferences">
    <h3>通知与提醒</h3>
    <label className="reminder-check"><input type="checkbox" checked={settings.dailyPlanEnabled} onChange={e=>update({dailyPlanEnabled:e.target.checked})}/>今日计划提醒</label>
    <small>每天汇总今天截止和已逾期的未完成任务，跳过已关闭提醒的任务。</small>
    {settings.dailyPlanEnabled && <ReminderTime label="今日计划提醒时间" value={settings.dailyPlanTime} onChange={dailyPlanTime=>update({dailyPlanTime})}/>}
    <label>任务截止提醒<Select value={value ? String(settings.taskAdvanceDays) : 'legacy'} onChange={e=>update({taskAdvanceDays:Number(e.target.value) as ReminderSettings['taskAdvanceDays']})}>
      {!value && <option value="legacy" disabled>沿用原规则</option>}
      <option value="0">当天提醒</option><option value="1">提前 1 天</option><option value="3">提前 3 天</option><option value="7">提前 1 周</option>
    </Select></label>
    <small>{!value && '当前高优先级任务沿用原提醒规则。'}修改任一偏好后，有截止日期的任务统一按所选日期提醒，提前提醒后截止当天再提醒一次。</small>
    <ReminderTime label="任务提醒时间" value={settings.taskReminderTime} onChange={taskReminderTime=>update({taskReminderTime})}/>
    <label className="reminder-check"><input type="checkbox" checked={settings.overdueEnabled} onChange={e=>update({overdueEnabled:e.target.checked})}/>逾期后每天提醒</label>
    <small>打卡时间在各打卡任务中设置。系统每 {REMINDER_INTERVAL} 分钟检查一次，08:35 按 08:30 处理。实际送达可能延迟。偏好自动保存，后台推送需登录并开启本设备系统通知。</small>
  </div>
}
