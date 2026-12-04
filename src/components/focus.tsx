import { useState } from 'react'
import { Clock, Pause, Play, Square, Timer, SkipForward, Trash2, Zap } from 'lucide-react'
import type { ActivePomodoro, ActiveTimer, FocusSession, PomodoroMode, PomodoroSettings, Project, Stage, Task, TimeEntry } from '../types'
import { localDateString } from '../date'
import { fmt } from '../lib/plan'
import { weekStartOf } from '../lib/reviews'
import { formatDuration } from '../lib/meta'
import { Modal, Progress } from './common'

export interface FocusTaskRef { project: Project; stage: Stage; task: Task }

const modeLabel: Record<PomodoroMode, string> = { focus: '专注', short: '短休息', long: '长休息' }

export function FocusCenter({activeTimer,timerTask,timerSeconds,activePomodoro,pomodoroRemaining,settings,timeEntries,focusSessions,tasks,taskLabel,onStartTimer,onPauseTimer,onResumeTimer,onFinishTimer,onStartPomodoro,onPausePomodoro,onResumePomodoro,onSkipPomodoro,onSaveSettings,onOpenTask,onDeleteTimeEntry,onDeleteFocusSession,onClose}:{activeTimer:ActiveTimer|null;timerTask:FocusTaskRef|null;timerSeconds:number;activePomodoro:ActivePomodoro|null;pomodoroRemaining:number;settings:PomodoroSettings;timeEntries:TimeEntry[];focusSessions:FocusSession[];taskLabel:(taskId:string)=>string;onStartTimer:(taskId:string)=>void;onPauseTimer:()=>void;onResumeTimer:()=>void;onFinishTimer:()=>void;onStartPomodoro:(mode:PomodoroMode,taskId:string)=>void;onPausePomodoro:()=>void;onResumePomodoro:()=>void;onSkipPomodoro:()=>void;onSaveSettings:(settings:PomodoroSettings)=>void;onOpenTask:(taskId:string)=>void;onDeleteTimeEntry:(entry:TimeEntry)=>void;onDeleteFocusSession:(session:FocusSession)=>void;onClose:()=>void;tasks:{id:string;title:string}[]}) {
  const [selectedTask,setSelectedTask] = useState('')
  const [mode,setMode] = useState<PomodoroMode>('focus')
  const [draft,setDraft] = useState(settings)
  const [tab,setTab] = useState<'timer'|'pomodoro'|'history'>('timer')
  const recentTimer = timeEntries.slice(0,8)
  const recentFocus = focusSessions.slice(0,8)
  const todayText = localDateString()
  const weekText = weekStartOf(todayText)
  const focusDay = (value:string) => localDateString(new Date(value))
  const todayFocusMinutes = focusSessions.filter(session=>session.completed&&focusDay(session.endedAt)===todayText&&session.mode==='focus').reduce((sum,session)=>sum+session.minutes,0)
  const weekFocusMinutes = focusSessions.filter(session=>session.completed&&focusDay(session.endedAt)>=weekText&&session.mode==='focus').reduce((sum,session)=>sum+session.minutes,0)
  const modeMinutes = mode === 'focus' ? settings.focusMinutes : mode === 'short' ? settings.shortBreakMinutes : settings.longBreakMinutes
  const pomodoroTotal = activePomodoro ? (activePomodoro.mode === 'focus' ? settings.focusMinutes : activePomodoro.mode === 'short' ? settings.shortBreakMinutes : settings.longBreakMinutes) * 60 : 0
  const pomodoroProgress = pomodoroTotal > 0 && activePomodoro ? Math.max(0, Math.min(100, (1 - pomodoroRemaining / pomodoroTotal) * 100)) : 0

  return <Modal title="计时与专注" onClose={onClose}>
    <div className="focus-center">
      <div className="segmented focus-tabs"><button className={tab==='timer'?'active':''} onClick={()=>setTab('timer')}>任务计时</button><button className={tab==='pomodoro'?'active':''} onClick={()=>setTab('pomodoro')}>番茄钟</button><button className={tab==='history'?'active':''} onClick={()=>setTab('history')}>历史</button></div>
      {tab==='timer'&&<div className="focus-section">
        {activeTimer&&<div className="active-timer-card">
          <div className="active-timer-head"><span className="muted-label">正在计时</span><b>{timerTask?.task.title || '任务已删除'}</b><small>{timerTask ? `${timerTask.project.title} · ${timerTask.stage.title}` : '可结束并保存本次记录'}</small></div>
          <div className="timer-digits">{formatDuration(timerSeconds)}</div>
          <div className="timer-actions">{activeTimer.runningSince?<button className="secondary-btn" onClick={onPauseTimer}><Pause size={15}/> 暂停</button>:<button className="primary-btn" onClick={onResumeTimer}><Play size={15}/> 继续</button>}<button className="danger-btn" onClick={onFinishTimer}><Square size={14}/> 结束并保存</button></div>
        </div>}
        {!activeTimer&&<div className="focus-start">
          <p className="form-hint">选择一个未完成任务开始计时。同一账号同一时间只允许一个计时器。</p>
          <label>任务<select value={selectedTask} onChange={e=>setSelectedTask(e.target.value)}><option value="">选择任务…</option>{tasks.map(option=><option key={option.id} value={option.id}>{option.title}</option>)}</select></label>
          <button className="primary-btn" disabled={!selectedTask} onClick={()=>onStartTimer(selectedTask)}><Play size={15}/> 开始计时</button>
        </div>}
        <div className="focus-stats"><span><Clock size={15}/> 最近计时 {timeEntries.length} 条</span><span><Timer size={15}/> 今日专注 {todayFocusMinutes} 分钟</span><span><Timer size={15}/> 本周 {weekFocusMinutes} 分钟</span></div>
      </div>}
      {tab==='pomodoro'&&<div className="focus-section">
        <div className="segmented">{(['focus','short','long'] as PomodoroMode[]).map(value=><button key={value} className={mode===value?'active':''} onClick={()=>setMode(value)} disabled={Boolean(activePomodoro)}>{modeLabel[value]} {value==='focus'?settings.focusMinutes:value==='short'?settings.shortBreakMinutes:settings.longBreakMinutes}m</button>)}</div>
        {activePomodoro?<div className="pomodoro-card">
          <span className="muted-label">{modeLabel[activePomodoro.mode]}中{activePomodoro.taskId?` · ${taskLabel(activePomodoro.taskId)}`:''}</span>
          <div className="timer-digits">{formatDuration(pomodoroRemaining)}</div>
          <Progress value={pomodoroProgress}/>
          <div className="timer-actions">{activePomodoro.endsAt?<button className="secondary-btn" onClick={onPausePomodoro}><Pause size={15}/> 暂停</button>:<button className="primary-btn" onClick={onResumePomodoro}><Play size={15}/> 继续</button>}<button className="secondary-btn" onClick={onSkipPomodoro}><SkipForward size={15}/> 跳过</button></div>
        </div>:<div className="focus-start">
          <p className="form-hint">专注时关联任务，完成后自动记录到专注历史。</p>
          <label>关联任务<select value={selectedTask} onChange={e=>setSelectedTask(e.target.value)}><option value="">不关联任务</option>{tasks.map(option=><option key={option.id} value={option.id}>{option.title}</option>)}</select></label>
          <button className="primary-btn" onClick={()=>onStartPomodoro(mode,selectedTask)}><Zap size={15}/> 开始{modeLabel[mode]}（{modeMinutes} 分钟）</button>
        </div>}
        <div className="pomodoro-settings"><h4>时长设置</h4><div className="form-three"><label>专注<input type="number" min="1" max="180" value={draft.focusMinutes} onChange={e=>setDraft({...draft,focusMinutes:Number(e.target.value)})}/></label><label>短休息<input type="number" min="1" max="60" value={draft.shortBreakMinutes} onChange={e=>setDraft({...draft,shortBreakMinutes:Number(e.target.value)})}/></label><label>长休息<input type="number" min="1" max="120" value={draft.longBreakMinutes} onChange={e=>setDraft({...draft,longBreakMinutes:Number(e.target.value)})}/></label></div><button className="secondary-btn small" onClick={()=>onSaveSettings(draft)}>保存时长</button></div>
      </div>}
      {tab==='history'&&<div className="focus-section">
        <div className="focus-history"><h4>计时历史</h4>{recentTimer.length===0?<p className="muted-paragraph">还没有计时记录。</p>:recentTimer.map(entry=><div className="focus-history-row" key={entry.id}><span><b>{entry.taskTitle || taskLabel(entry.taskId)}</b><small>{fmt(entry.startedAt.slice(0,10))} · {formatDuration(entry.seconds)}</small></span><button className="icon-btn tiny" onClick={()=>onOpenTask(entry.taskId)} aria-label="打开任务">↗</button><button className="icon-btn tiny danger-icon" onClick={()=>onDeleteTimeEntry(entry)} aria-label="删除计时记录"><Trash2 size={12}/></button></div>)}</div>
        <div className="focus-history"><h4>专注历史</h4>{recentFocus.length===0?<p className="muted-paragraph">还没有专注记录。</p>:recentFocus.map(session=><div className="focus-history-row" key={session.id}><span><b>{modeLabel[session.mode]} · {session.minutes} 分钟</b><small>{fmt(session.endedAt.slice(0,10))}{session.completed?' · 完成':' · 跳过'}{session.taskId?` · ${session.taskTitle || taskLabel(session.taskId)}`:''}</small></span><button className="icon-btn tiny danger-icon" onClick={()=>onDeleteFocusSession(session)} aria-label="删除专注记录"><Trash2 size={12}/></button></div>)}</div>
      </div>}
    </div>
  </Modal>
}

