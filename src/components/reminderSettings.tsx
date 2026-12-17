import { useEffect, useState } from 'react'
import { getPlanMeta } from '../lib/meta'
import { isCheckinActive } from '../lib/checkin'
import { collectPushReminders, findReceipt, type ReminderReceipt, type PushReminder } from '../lib/webPush'
import type { Project, ReminderSettings } from '../types'
import { defaultReminders, REMINDER_INTERVAL, scheduledTime, shiftDay, validTime } from '../lib/reminders'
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
    <small>只汇总今天「每日计划」时间轴上未完成且开启提醒的任务，同一任务只计一次。</small>
    {settings.dailyPlanEnabled && <ReminderTime label="今日计划提醒时间" value={settings.dailyPlanTime} onChange={dailyPlanTime=>update({dailyPlanTime})}/>}
    <label>任务截止提醒<Select value={value ? String(settings.taskAdvanceDays) : 'legacy'} onChange={e=>update({taskAdvanceDays:Number(e.target.value) as ReminderSettings['taskAdvanceDays']})}>
      {!value && <option value="legacy" disabled>沿用原规则</option>}
      <option value="0">当天提醒</option><option value="1">提前 1 天</option><option value="3">提前 3 天</option><option value="7">提前 1 周</option>
    </Select></label>
    <small>{!value && '当前高优先级任务沿用原提醒规则。'}修改任一偏好后，有截止日期的任务统一按所选日期提醒，进入提前范围后首次提醒一次，截止当天再提醒一次。</small>
    <ReminderTime label="任务提醒时间" value={settings.taskReminderTime} onChange={taskReminderTime=>update({taskReminderTime})}/>
    <label className="reminder-check"><input type="checkbox" checked={settings.overdueEnabled} onChange={e=>update({overdueEnabled:e.target.checked})}/>逾期后每天提醒</label>
    <small>打卡时间在各打卡任务中设置。系统每 {REMINDER_INTERVAL} 分钟检查一次，08:35 按 08:30 处理。实际送达可能延迟。偏好自动保存，后台推送需登录并开启本设备系统通知。</small>
  </div>
}

export function ReminderPreview({projects,today,minute,receipts}: {
  projects: Project[]; today: string; minute: string; receipts?: ReminderReceipt[]
}) {
  const meta = getPlanMeta(projects)
  const settings = meta.reminderSettings ?? defaultReminders
  const items = collectPushReminders(projects,today)
  const plan = items.find(item=>item.kind==='daily-plan')
  const tasks = items.filter(item=>'taskTitle' in item)
  const checkins = meta.checkinTasks.filter(task=>task.reminderEnabled)
  const checked = new Set(meta.checkinRecords.filter(r=>r.date===today).map(r=>r.taskId))
  const status = (item: PushReminder, time: string) => {
    const receipt = findReceipt(receipts ?? [],item,today)
    if (receipt?.status==='sent') return '推送服务已接收，本次不再发送'
    if (receipt?.status==='pending') return '正在处理或回执未确认'
    if (receipt?.status==='failed') return '最近一次发送失败'
    if (receipt?.status==='invalid') return '订阅失效，请重新开启'
    const slot = scheduledTime(time)
    return slot > minute ? `预计今天 ${slot}` : `已到 ${slot}，${receipts ? '暂无投递记录，等待定时检查' : '投递状态未知'}`
  }
  const taskCounts = new Map<string,number>()
  for (const task of tasks) {
    const label = status(task,settings.taskReminderTime)
    taskCounts.set(label,(taskCounts.get(label) ?? 0)+1)
  }
  const tomorrow = shiftDay(today,1)
  const next = collectPushReminders(projects,tomorrow).filter(item=>!findReceipt(receipts ?? [],item,tomorrow))
  return <div className="reminder-preview">
    <b>今天的提醒</b>
    <small>今日计划 · {!settings.dailyPlanEnabled ? '未开启' : plan ? status(plan,settings.dailyPlanTime) : '时间轴上没有开启提醒的未完成安排'}</small>
    {!tasks.length && <small>任务 · 没有符合截止、提前、逾期或重要提醒条件的任务</small>}
    {[...taskCounts].map(([label,count])=><small key={label}>任务 · {count} 项，{label}</small>)}
    {next.some(r=>r.kind==='daily-plan') && <small>明天的时间轴已有安排，预计明天 {scheduledTime(settings.dailyPlanTime)} 汇总</small>}
    {next.some(r=>'taskTitle' in r) && <small>按当前任务状态，预计明天 {scheduledTime(settings.taskReminderTime)} 有任务提醒</small>}
    {!checkins.length && <small>打卡 · 未开启</small>}
    {checkins.map(task=>{
      const item = items.find(r=>r.kind==='checkin' && r.taskId===task.id)
      const time = scheduledTime(task.reminderTime ?? '09:00')
      const next = isCheckinActive(task,tomorrow) ? `，下次预计明天 ${time}` : ''
      const reason = !isCheckinActive(task,today) ? '不在有效期内' : checked.has(task.id) ? '今天已打卡'+next
        : item ? status(item,time)+(findReceipt(receipts ?? [],item,today)?.status==='sent' ? next : '') : '今日无需提醒'
      return <small key={task.id}>打卡 · {task.title} · {reason}</small>
    })}
    <small>{receipts ? '本机投递记录为打开设置时的快照，推送服务接收后仍可能延迟。' : '按本地计划估算，未取得本机投递记录。'}</small>
  </div>
}
