import { ArrowRight, CalendarDays, CheckCircle2, Clock3, FolderKanban, Plus, Sparkles, Target } from 'lucide-react'
import type { Project, Stage, Task } from '../types'
import { allTasks, greetingForHour, pickTodayFocus } from '../lib/plan'
import { EmptyState, Metric } from './common'
import { ProjectCard } from './project'
import { TaskLine } from './task'

type TaskRef = { p: Project; s: Stage; t: Task }

export function HomePage({traffic,dayStrip,today,liveProjects,sortedLiveProjects,totals,todayTasks,upcoming,onNewProject,onOpenProject,onSeeAll,onOpenTask,onDoneTask,onDuplicate,onPin,onEditProject,onDeleteProject,onArchiveProject,onOpenDailyPlan}:{traffic?:React.ReactNode;dayStrip?:React.ReactNode;today:string;liveProjects:Project[];sortedLiveProjects:Project[];totals:{tasks:number;done:number};todayTasks:TaskRef[];upcoming:TaskRef[];onNewProject:()=>void;onOpenProject:(id:string)=>void;onSeeAll:()=>void;onOpenTask:(ref:TaskRef)=>void;onDoneTask:(ref:TaskRef)=>void;onDuplicate:(project:Project)=>void;onPin:(id:string)=>void;onEditProject:(project:Project)=>void;onDeleteProject:(project:Project)=>void;onArchiveProject:(project:Project)=>void;onOpenDailyPlan:()=>void}) {
  const dateLabel = new Date(`${today}T00:00:00`).toLocaleDateString(document.documentElement.dataset.style === 'sketch' ? 'zh-CN' : 'en-US',{weekday:'long',month:'long',day:'numeric',year:'numeric'}).toUpperCase()
  const now = new Date()
  const focus = pickTodayFocus(liveProjects, today, now.getHours() * 60 + now.getMinutes())
  const range = (slot: { start: string; end: string }) => `${slot.start.slice(11,16)}–${slot.end.slice(11,16)}`
  const doing = liveProjects.flatMap(allTasks).filter(task=>task.status==='doing').length
  const todo = liveProjects.flatMap(allTasks).filter(task=>task.status==='todo').length
  return <>
    <div className="welcome-row"><div><div className="eyebrow">{dateLabel}</div><h1><span className="welcome-greeting">{greetingForHour(new Date().getHours())}</span>，今天也向目标推进一点。</h1><p>把注意力放在下一步，进度自然会发生。</p></div><button className="primary-btn" onClick={onNewProject}><Plus size={17}/> 新建项目</button></div>
    {dayStrip}
    <div className="metric-grid home-metrics"><Metric icon={<FolderKanban/>} label="项目总数" value={sortedLiveProjects.length.toString()} hint={`${sortedLiveProjects.filter(project=>project.status==='active').length} 个进行中`} tone="violet"/><Metric icon={<CheckCircle2/>} label="已完成任务" value={totals.done.toString()} hint={`共 ${totals.tasks} 项任务`} tone="green"/><Metric icon={<Target/>} label="整体完成率" value={`${totals.tasks?Math.round(totals.done/totals.tasks*100):0}%`} hint="所有项目汇总" tone="blue"/><Metric icon={<Clock3/>} label="进行中的任务" value={doing.toString()} hint={`另有 ${todo} 项待开始`} tone="amber"/></div>
    <section className="focus-panel panel"><div className="focus-main"><span className="muted-label">当前关注</span><b>{focus.current?.task.title||'当前时段空闲'}</b><small>{focus.current?`${focus.current.project.title} · ${focus.current.stage.title}`:'今天这个时段没有安排任务'}</small>{focus.current&&<small className="focus-time">{range(focus.current.slot)}</small>}</div><div className="focus-next"><span className="muted-label">下一项</span><b>{focus.next?.task.title||'今天没有后续安排'}</b><small>{focus.next?`${range(focus.next.slot)} · ${focus.next.project.title}`:'可以从待安排任务中拖入时间轴'}</small></div><button className="secondary-btn small" onClick={onOpenDailyPlan}>进入今日计划 <ArrowRight size={14}/></button></section>
    {traffic}
    <div className="section-heading home-project-heading"><div><h2>我的项目</h2><p>持续关注的重要目标</p></div><button className="text-btn" onClick={onSeeAll}>查看全部 <ArrowRight size={15}/></button><button type="button" className="primary-btn journal-create" onClick={onNewProject}><Plus size={16}/> 新建项目</button></div>
    <div className="project-grid">{sortedLiveProjects.map(project=><ProjectCard key={project.id} project={project} onClick={()=>onOpenProject(project.id)} onDuplicate={()=>onDuplicate(project)} onPin={()=>onPin(project.id)} onEdit={()=>onEditProject(project)} onDelete={()=>onDeleteProject(project)} onArchive={()=>onArchiveProject(project)}/>)}</div>
    <div className="home-lower">
      <section className="panel today-panel"><div className="panel-heading"><div><h3>需要关注</h3><p>逾期或今天到期的任务</p></div><div className="panel-heading-actions"><span className="small-count">{todayTasks.length} 项</span></div></div>{todayTasks.length?todayTasks.map(ref=><TaskLine key={ref.t.id} {...ref} today={today} onOpen={()=>onOpenTask(ref)} onDone={()=>onDoneTask(ref)}/>):<EmptyState icon={<CheckCircle2/>} title="今天没有紧急任务" desc="可以利用这段时间推进重要项目。"/>}</section>
      <section className="panel next-panel"><div className="panel-heading"><div><h3>接下来要做</h3><p>按截止日期排列</p></div><CalendarDays size={18} className="muted-icon"/></div>{upcoming.length?upcoming.map(ref=><TaskLine key={ref.t.id} {...ref} today={today} onOpen={()=>onOpenTask(ref)}/>):<EmptyState icon={<Sparkles/>} title="计划很清爽" desc="给项目添加截止日期，安排下一步。"/>}</section>
    </div>
  </>
}
