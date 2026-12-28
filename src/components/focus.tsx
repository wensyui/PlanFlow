import { FocusTaskPicker } from './focusTaskPicker'
import {WorkLog,type WorkProps} from './workLog'
import { useState } from 'react'
import { BellRing, Check, Clock, Pause, Pencil, Play, RotateCcw, Settings2, SkipForward, Square, Timer, Trash2, Zap } from 'lucide-react'
import type { ActivePomodoro, ActiveTimer, FocusSession, PomodoroMode, PomodoroSettings, Project, Stage, Task, TimeEntry } from '../types'
import { localDateString } from '../date'
import { fmt } from '../lib/plan'
import { weekStartOf } from '../lib/reviews'
import { formatDuration } from '../lib/meta'
import { nextPhase, phaseLabel, phaseMinutes } from '../lib/pomodoro'
import { Modal, Progress } from './common'

export interface FocusTaskRef { project: Project; stage: Stage; task: Task }

const modeLabel: Record<PomodoroMode, string> = { focus: '专注', short: '短休息', long: '长休息' }

type PermissionState = NotificationPermission | 'unsupported'

export function FocusCenter({work,activeTimer,timerTask,timerSeconds,activePomodoro,pomodoroRemaining,settings,timeEntries,focusSessions,projects,taskLabel,notificationPermission,onStartTimer,onPauseTimer,onResumeTimer,onFinishTimer,onStartPomodoro,onPausePomodoro,onResumePomodoro,onFinishEarly,onSkipPomodoro,onResetPomodoro,onRequestNotifications,onSaveSettings,onOpenTask,onDeleteTimeEntry,onDeleteFocusSession,onClose}:{work:WorkProps;activeTimer:ActiveTimer|null;timerTask:FocusTaskRef|null;timerSeconds:number;activePomodoro:ActivePomodoro|null;pomodoroRemaining:number;settings:PomodoroSettings;timeEntries:TimeEntry[];focusSessions:FocusSession[];taskLabel:(taskId:string)=>string;notificationPermission:PermissionState;onStartTimer:(taskId:string)=>void;onPauseTimer:()=>void;onResumeTimer:()=>void;onFinishTimer:()=>void;onStartPomodoro:(taskId:string)=>void;onPausePomodoro:()=>void;onResumePomodoro:()=>void;onFinishEarly:()=>void;onSkipPomodoro:()=>void;onResetPomodoro:()=>void;onRequestNotifications:()=>void;onSaveSettings:(settings:PomodoroSettings)=>void;onOpenTask:(taskId:string)=>void;onDeleteTimeEntry:(entry:TimeEntry)=>void;onDeleteFocusSession:(session:FocusSession)=>void;onClose:()=>void;projects:Project[]}) {
  const [selection,setSelectedTask] = useState('')
  const tasks = projects.flatMap(project=>project.stages.flatMap(stage=>stage.tasks.filter(task=>task.status!=='done').map(task=>({project,stage,task}))))
  const selectedTask = tasks.some(row=>row.task.id===selection) ? selection : ''
  const picker = {tasks,timeEntries,focusSessions,value:selectedTask,onChange:setSelectedTask}
  const [draft,setDraft] = useState(settings)
  const [settingsOpen,setSettingsOpen] = useState(false)
  const [tab,setTab] = useState<'timer'|'pomodoro'|'history'|'manual'>(work.initial?'manual':'timer')
  const [edit,setEdit]=useState<TimeEntry>()
  const recentTimer = timeEntries
  const recentFocus = focusSessions.slice(0,8)
  const todayText = localDateString()
  const weekText = weekStartOf(todayText)
  const focusDay = (value:string) => localDateString(new Date(value))
  const todayFocusMinutes = focusSessions.filter(session=>session.completed&&focusDay(session.endedAt)===todayText&&session.mode==='focus').reduce((sum,session)=>sum+session.minutes,0)
  const weekFocusMinutes = focusSessions.filter(session=>session.completed&&focusDay(session.endedAt)>=weekText&&session.mode==='focus').reduce((sum,session)=>sum+session.minutes,0)
  const pomodoroTotal = activePomodoro ? (activePomodoro.minutes ?? phaseMinutes(activePomodoro.mode, settings)) * 60 : 0
  const pomodoroProgress = pomodoroTotal > 0 && activePomodoro ? Math.max(0, Math.min(100, (1 - pomodoroRemaining / pomodoroTotal) * 100)) : 0
  const cycleCount = activePomodoro?.cycleFocusCount ?? 0
  const nextTransition = activePomodoro ? nextPhase(activePomodoro.mode, cycleCount, settings) : null
  const nextMinutes = nextTransition ? phaseMinutes(nextTransition.mode, settings) : settings.focusMinutes
  const roundText = activePomodoro
    ? activePomodoro.mode === 'focus'
      ? `第 ${Math.min(settings.longBreakEvery, cycleCount + 1)} / ${settings.longBreakEvery} 轮专注`
      : `已完成 ${cycleCount} / ${settings.longBreakEvery} 轮`
    : ''

  return <Modal title="计时与专注" onClose={onClose}>
    <div className="focus-center">
      <div className="segmented focus-tabs"><button className={tab==='timer'?'active':''} onClick={()=>setTab('timer')}>任务计时</button><button className={tab==='pomodoro'?'active':''} onClick={()=>setTab('pomodoro')}>番茄钟</button><button className={tab==='history'?'active':''} onClick={()=>setTab('history')}>历史</button><button className={tab==='manual'?'active':''} onClick={()=>{setEdit(undefined);setTab('manual')}}>补录</button></div>
      {tab==='manual'&&<WorkLog key={edit?.id||'new'} work={work} edit={edit} close={()=>{setEdit(undefined);setTab('history')}}/>}
      {tab==='timer'&&<div className="focus-section">
        {activeTimer&&<div className="active-timer-card">
          <div className="active-timer-head"><span className="muted-label">正在计时</span><b>{timerTask?.task.title || '任务已删除'}</b><small>{timerTask ? `${timerTask.project.title} · ${timerTask.stage.title}` : '可结束并保存本次记录'}</small></div>
          <div className="timer-digits">{formatDuration(timerSeconds)}</div>
          <div className="timer-actions">{activeTimer.runningSince?<button className="secondary-btn" onClick={onPauseTimer}><Pause size={15}/> 暂停</button>:<button className="primary-btn" onClick={onResumeTimer}><Play size={15}/> 继续</button>}<button className="danger-btn" onClick={onFinishTimer}><Square size={14}/> 结束并保存</button></div>
        </div>}
        {!activeTimer&&<div className="focus-start">
          <p className="form-hint">选择一个未完成任务开始计时。同一账号同一时间只允许一个计时器。</p>
          <FocusTaskPicker {...picker}/>
          <button className="primary-btn" disabled={!selectedTask} onClick={()=>onStartTimer(selectedTask)}><Play size={15}/> 开始计时</button>
        </div>}
        <div className="focus-stats"><span><Clock size={15}/> 最近计时 {timeEntries.length} 条</span><span><Timer size={15}/> 今日专注 {todayFocusMinutes} 分钟</span><span><Timer size={15}/> 本周 {weekFocusMinutes} 分钟</span></div>
      </div>}
      {tab==='pomodoro'&&<div className="focus-section">
        <div className="pomodoro-tab-head">
          <span className="pomodoro-tab-title">{activePomodoro ? '自动循环进行中' : '自动循环'}</span>
          <button type="button" className={`text-btn pomodoro-settings-toggle ${settingsOpen?'active':''}`} onClick={()=>setSettingsOpen(value=>!value)} aria-expanded={settingsOpen} aria-controls="pomodoro-settings"><Settings2 size={14}/> {settingsOpen?'收起设置':'番茄钟设置'}</button>
        </div>
        {activePomodoro?<div className={`pomodoro-card phase-${activePomodoro.mode}`}>
          <div className="pomodoro-phase-head">
            <span className={`pomodoro-phase-badge ${activePomodoro.mode}`}>{phaseLabel(activePomodoro.mode)}</span>
            {activePomodoro.taskId&&<span className="pomodoro-task-label">{taskLabel(activePomodoro.taskId)}</span>}
          </div>
          <div className="timer-digits" role="timer" aria-live="off">{formatDuration(pomodoroRemaining)}</div>
          <Progress value={pomodoroProgress}/>
          <div className="pomodoro-rounds">
            <span>{roundText}</span>
            {nextTransition&&<span>下一阶段：{phaseLabel(nextTransition.mode)} {nextMinutes} 分钟</span>}
          </div>
          <div className="timer-actions">{activePomodoro.endsAt?<button className="primary-btn" onClick={onPausePomodoro}><Pause size={15}/> 暂停</button>:<button className="primary-btn" onClick={onResumePomodoro}><Play size={15}/> 继续</button>}<button className="secondary-btn" onClick={onFinishEarly}><Square size={13}/> 提前结束</button><button className="secondary-btn" onClick={onSkipPomodoro}><SkipForward size={15}/> 跳过</button><button className="text-btn pomodoro-reset" onClick={onResetPomodoro}><RotateCcw size={13}/> 重置</button></div>
        </div>:<div className="focus-start">
          <FocusTaskPicker {...picker} optional/>
          <button className="primary-btn pomodoro-start" onClick={()=>onStartPomodoro(selectedTask)}><Zap size={15}/> 开始专注（{settings.focusMinutes} 分钟）</button>
          <p className="pomodoro-cycle-summary">专注 {settings.focusMinutes} 分钟 · 短休息 {settings.shortBreakMinutes} 分钟 · 每 {settings.longBreakEvery} 轮长休息 {settings.longBreakMinutes} 分钟</p>
        </div>}
        <div className="pomodoro-notify-row" data-notification={notificationPermission}>
          <span><BellRing size={14}/>{notificationPermission==='granted'?'系统提醒已开启':notificationPermission==='denied'?'通知已被阻止，阶段切换仍会播放提示音':notificationPermission==='unsupported'?'当前浏览器不支持系统通知':'阶段切换时发送系统通知'}</span>
          {notificationPermission==='default'&&<button type="button" className="secondary-btn small" onClick={onRequestNotifications}>开启系统提醒</button>}
          {notificationPermission==='granted'&&<Check size={16} className="pomodoro-notify-ok"/>}
        </div>
        {settingsOpen&&<div className="pomodoro-settings" id="pomodoro-settings"><div className="form-two"><label>专注（分钟）<input type="number" min="1" max="180" value={draft.focusMinutes} onChange={e=>setDraft({...draft,focusMinutes:Number(e.target.value)})}/></label><label>短休息（分钟）<input type="number" min="1" max="180" value={draft.shortBreakMinutes} onChange={e=>setDraft({...draft,shortBreakMinutes:Number(e.target.value)})}/></label><label>长休息（分钟）<input type="number" min="1" max="180" value={draft.longBreakMinutes} onChange={e=>setDraft({...draft,longBreakMinutes:Number(e.target.value)})}/></label><label>长休息间隔（轮）<input type="number" min="2" max="12" value={draft.longBreakEvery} onChange={e=>setDraft({...draft,longBreakEvery:Number(e.target.value)})}/></label></div><p className="form-hint">修改只影响下一阶段；正在进行的阶段保持原时长。</p><button type="button" className="secondary-btn small pomodoro-save" onClick={()=>{onSaveSettings(draft);setSettingsOpen(false)}}>保存设置</button></div>}
      </div>}
      {tab==='history'&&<div className="focus-section">
        <div className="focus-history"><h4>计时历史</h4>{recentTimer.length===0?<p className="muted-paragraph">还没有计时记录。</p>:recentTimer.map(entry=><div className="focus-history-row" key={entry.id}><span><b>{entry.taskTitle || taskLabel(entry.taskId)}</b><small>{fmt(focusDay(entry.startedAt))} · {formatDuration(entry.seconds)} · {entry.source==='manual'?'补录':'计时'} {entry.note}</small></span>{entry.source==='manual'&&<button type="button" className="secondary-btn small" onClick={()=>{setEdit(entry);setTab('manual')}}><Pencil size={13}/>编辑</button>}<button className="icon-btn tiny" onClick={()=>onOpenTask(entry.taskId)} aria-label="打开任务">↗</button><button className="icon-btn tiny danger-icon" onClick={()=>onDeleteTimeEntry(entry)} aria-label="删除计时记录"><Trash2 size={12}/></button></div>)}</div>
        <div className="focus-history"><h4>专注历史</h4>{recentFocus.length===0?<p className="muted-paragraph">还没有专注记录。</p>:recentFocus.map(session=><div className="focus-history-row" key={session.id}><span><b>{modeLabel[session.mode]} · {session.minutes} 分钟</b><small>{fmt(session.endedAt.slice(0,10))}{session.completed?' · 完成':' · 提前结束'}{session.taskId?` · ${session.taskTitle || taskLabel(session.taskId)}`:''}</small></span><button className="icon-btn tiny danger-icon" onClick={()=>onDeleteFocusSession(session)} aria-label="删除专注记录"><Trash2 size={12}/></button></div>)}</div>
      </div>}
    </div>
  </Modal>
}
