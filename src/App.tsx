import { useEffect, useMemo, useState } from 'react'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import {
  Activity, Archive, ArrowLeft, ArrowRight, Bell, CalendarDays, Check, CheckCircle2,
  ChevronDown, ChevronRight, Circle, CircleHelp, Clock3, Cloud, Copy, Download,
  FolderKanban, LayoutDashboard, ListTodo, LogIn, LogOut, Menu, MoreHorizontal,
  Pencil, Plus, RefreshCw, Settings, Sparkles, Target, Trash2, X, Zap,
  BookOpen, Link as LinkIcon, Play, Pause, Flag, PanelLeftClose, PanelLeftOpen
} from 'lucide-react'
import type { Priority, Project, Stage, Status, Task } from './types'
import { cloneDemo } from './data'

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string | undefined
const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined
const supabase: SupabaseClient | null = SUPABASE_URL && SUPABASE_KEY ? createClient(SUPABASE_URL, SUPABASE_KEY) : null
const STORAGE_KEY = 'planflow-v1-projects'
const today = new Date().toISOString().slice(0, 10)
const uid = () => Math.random().toString(36).slice(2, 10)
const fmt = (d: string) => d ? new Date(`${d}T00:00:00`).toLocaleDateString('zh-CN', { month: 'short', day: 'numeric' }) : '未设置'
const allTasks = (p: Project) => p.stages.flatMap(s => s.tasks)
const doneCount = (p: Project) => allTasks(p).filter(t => t.status === 'done').length
const progress = (p: Project) => allTasks(p).length ? Math.round(doneCount(p) / allTasks(p).length * 100) : 0
const stageProgress = (s: Stage) => s.tasks.length ? Math.round(s.tasks.filter(t => t.status === 'done').length / s.tasks.length * 100) : 0
const statusLabel: Record<Status, string> = { todo: '待开始', doing: '进行中', done: '已完成', paused: '已暂停' }
const priorityLabel: Record<Priority, string> = { high: '高优先级', medium: '中优先级', low: '低优先级' }
const emptyTask = (): Task => ({ id: uid(), title: '', description: '', status: 'todo', priority: 'medium', startDate: today, dueDate: '', estimatedHours: 2, completionCriteria: '', steps: [], cautions: [], subtasks: [], notes: [], resources: [] })

function App() {
  const [projects, setProjects] = useState<Project[]>(() => {
    try { const saved = localStorage.getItem(STORAGE_KEY); return saved ? JSON.parse(saved) : cloneDemo() } catch { return cloneDemo() }
  })
  const [page, setPage] = useState<'home' | 'projects' | 'calendar' | 'stats'>('home')
  const [activeProjectId, setActiveProjectId] = useState('demo-thesis')
  const [selectedTask, setSelectedTask] = useState<{ projectId: string; stageId: string; taskId: string } | null>(null)
  const [expandedStages, setExpandedStages] = useState<string[]>(['st2', 'st3'])
  const [search, setSearch] = useState('')
  const [showProjectModal, setShowProjectModal] = useState(false)
  const [showTaskModal, setShowTaskModal] = useState<{ stageId: string; task?: Task } | null>(null)
  const [editingProject, setEditingProject] = useState<Project | null>(null)
  const [mobileMenu, setMobileMenu] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [toast, setToast] = useState('')
  const [userEmail, setUserEmail] = useState<string | null>(null)
  const [authOpen, setAuthOpen] = useState(false)
  const [authEmail, setAuthEmail] = useState('')
  const [authPassword, setAuthPassword] = useState('')
  const [syncing, setSyncing] = useState(false)
  const [cloudReady, setCloudReady] = useState(false)

  const activeProject = projects.find(p => p.id === activeProjectId) || projects[0]
  const selected = selectedTask ? (() => {
    const p = projects.find(x => x.id === selectedTask.projectId)
    const s = p?.stages.find(x => x.id === selectedTask.stageId)
    const t = s?.tasks.find(x => x.id === selectedTask.taskId)
    return p && s && t ? { project: p, stage: s, task: t } : null
  })() : null

  useEffect(() => { if (!supabase) localStorage.setItem(STORAGE_KEY, JSON.stringify(projects)) }, [projects])
  useEffect(() => {
    if (!supabase) return
    supabase.auth.getSession().then(({ data }) => { if (data.session) { setUserEmail(data.session.user.email || null); loadCloud(data.session.user.id) } })
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      setUserEmail(session?.user.email || null)
      if (session?.user) loadCloud(session.user.id)
      else { setCloudReady(false); setProjects(cloneDemo()) }
    })
    return () => listener.subscription.unsubscribe()
  }, [])
  useEffect(() => {
    if (!supabase || !userEmail) return
    let channel: any = null
    let cancelled = false
    supabase.auth.getUser().then(({ data }) => {
      if (!data.user || cancelled) return
      channel = supabase.channel(`planflow-${data.user.id}`)
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'user_projects', filter: `user_id=eq.${data.user.id}` }, payload => {
          const incoming = (payload.new as { projects?: Project[] }).projects
          if (Array.isArray(incoming)) setProjects(incoming)
        })
        .subscribe()
    })
    return () => { cancelled = true; if (channel) void supabase.removeChannel(channel) }
  }, [userEmail])

  async function loadCloud(userId: string) {
    if (!supabase) return
    setSyncing(true)
    const { data, error } = await supabase.from('user_projects').select('projects').eq('user_id', userId).maybeSingle()
    if (!error && data?.projects && Array.isArray(data.projects) && data.projects.length) setProjects(data.projects as Project[])
    else if (!error && !data) {
      const initial = cloneDemo()
      await supabase.from('user_projects').upsert({ user_id: userId, projects: initial })
      setProjects(initial)
    }
    setCloudReady(!error)
    setSyncing(false)
  }
  async function persistCloud(next: Project[]) {
    if (!supabase || !userEmail) return
    const { data } = await supabase.auth.getUser()
    if (!data.user) return
    setSyncing(true)
    const { error } = await supabase.from('user_projects').upsert({ user_id: data.user.id, projects: next, updated_at: new Date().toISOString() })
    setSyncing(false)
    if (error) notify(`云端保存失败：${error.message}`)
    else setCloudReady(true)
  }
  function updateProjects(updater: (prev: Project[]) => Project[]) {
    setProjects(prev => {
      const next = updater(prev)
      if (supabase && userEmail) void persistCloud(next)
      else localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
      return next
    })
  }
  function notify(msg: string) { setToast(msg); window.setTimeout(() => setToast(''), 2600) }
  async function signIn(e: React.FormEvent) {
    e.preventDefault(); if (!supabase) return
    const { error } = await supabase.auth.signInWithPassword({ email: authEmail, password: authPassword })
    if (error) notify(error.message); else { setAuthOpen(false); notify('登录成功') }
  }
  async function signUp() {
    if (!supabase) return
    const { error } = await supabase.auth.signUp({ email: authEmail, password: authPassword })
    if (error) notify(error.message); else notify('注册请求已提交，请检查邮箱确认邮件')
  }
  async function signOut() { await supabase?.auth.signOut(); notify('已退出登录') }

  function patchProject(projectId: string, fn: (p: Project) => Project) { updateProjects(prev => prev.map(p => p.id === projectId ? fn(p) : p)) }
  function patchTask(projectId: string, stageId: string, taskId: string, fn: (t: Task) => Task) {
    patchProject(projectId, p => ({ ...p, stages: p.stages.map(s => s.id === stageId ? { ...s, tasks: s.tasks.map(t => t.id === taskId ? fn(t) : t) } : s) }))
  }
  function toggleSubtask(projectId: string, stageId: string, taskId: string, subtaskId: string) {
    patchTask(projectId, stageId, taskId, t => {
      const subtasks = t.subtasks.map(s => s.id === subtaskId ? { ...s, done: !s.done } : s)
      const done = subtasks.length > 0 && subtasks.every(s => s.done)
      return { ...t, subtasks, status: done ? 'done' : t.status === 'done' ? 'doing' : t.status }
    })
  }
  function toggleStage(id: string) { setExpandedStages(v => v.includes(id) ? v.filter(x => x !== id) : [...v, id]) }
  function createProject(form: HTMLFormElement) {
    const fd = new FormData(form)
    const p: Project = { id: uid(), title: String(fd.get('title') || '新项目'), description: String(fd.get('description') || ''), category: String(fd.get('category') || '个人项目'), color: String(fd.get('color') || '#6d75df'), priority: fd.get('priority') as Priority, status: 'active', startDate: String(fd.get('startDate') || today), endDate: String(fd.get('endDate') || ''), stages: [{ id: uid(), title: '阶段一', description: '添加阶段说明', startDate: today, endDate: '', tasks: [] }] }
    updateProjects(prev => [p, ...prev]); setActiveProjectId(p.id); setPage('projects'); setShowProjectModal(false); notify('项目已创建')
  }
  function saveProject(form: HTMLFormElement) {
    if (!editingProject) return
    const fd = new FormData(form)
    patchProject(editingProject.id, p => ({ ...p, title: String(fd.get('title')), description: String(fd.get('description')), category: String(fd.get('category')), priority: fd.get('priority') as Priority, startDate: String(fd.get('startDate')), endDate: String(fd.get('endDate')) }))
    setEditingProject(null); notify('项目已更新')
  }
  function addStage(projectId: string) {
    const stage: Stage = { id: uid(), title: '新阶段', description: '补充阶段目标和说明', startDate: today, endDate: '', tasks: [] }
    patchProject(projectId, p => ({ ...p, stages: [...p.stages, stage] })); setExpandedStages(v => [...v, stage.id]); notify('阶段已添加')
  }
  function renameStage(projectId: string, stage: Stage) {
    const name = window.prompt('阶段名称', stage.title); if (!name?.trim()) return
    patchProject(projectId, p => ({ ...p, stages: p.stages.map(s => s.id === stage.id ? { ...s, title: name.trim() } : s) }))
  }
  function removeStage(projectId: string, stageId: string) {
    if (!window.confirm('删除这个阶段及其中的全部任务？')) return
    patchProject(projectId, p => ({ ...p, stages: p.stages.filter(s => s.id !== stageId) })); notify('阶段已删除')
  }
  function saveTask(form: HTMLFormElement) {
    if (!showTaskModal || !activeProject) return
    const fd = new FormData(form); const old = showTaskModal.task
    const parseLines = (key: string) => String(fd.get(key) || '').split('\n').map(x => x.trim()).filter(Boolean)
    const t: Task = { ...(old || emptyTask()), title: String(fd.get('title') || ''), description: String(fd.get('description') || ''), priority: fd.get('priority') as Priority, status: (fd.get('status') as Status) || 'todo', dueDate: String(fd.get('dueDate') || ''), estimatedHours: Number(fd.get('hours') || 0), completionCriteria: String(fd.get('criteria') || ''), steps: parseLines('steps'), cautions: parseLines('cautions') }
    patchProject(activeProject.id, p => ({ ...p, stages: p.stages.map(s => s.id === showTaskModal.stageId ? { ...s, tasks: old ? s.tasks.map(x => x.id === old.id ? t : x) : [...s.tasks, t] } : s) }))
    setShowTaskModal(null); notify(old ? '任务已更新' : '任务已创建')
  }
  function deleteTask(projectId: string, stageId: string, taskId: string) {
    if (!window.confirm('确定删除这个任务吗？')) return
    patchProject(projectId, p => ({ ...p, stages: p.stages.map(s => s.id === stageId ? { ...s, tasks: s.tasks.filter(t => t.id !== taskId) } : s) })); setSelectedTask(null); notify('任务已删除')
  }
  function addSubtask(title: string) {
    if (!selected || !title.trim()) return
    patchTask(selected.project.id, selected.stage.id, selected.task.id, t => ({ ...t, subtasks: [...t.subtasks, { id: uid(), title: title.trim(), done: false }] }))
    notify('子任务已添加')
  }
  function addNote() {
    if (!selected) return
    const input = document.getElementById('note-input') as HTMLTextAreaElement
    if (!input?.value.trim()) return
    patchTask(selected.project.id, selected.stage.id, selected.task.id, t => ({ ...t, notes: [{ id: uid(), date: today, content: input.value.trim() }, ...t.notes] }))
    input.value = ''; notify('执行记录已保存')
  }
  function exportData() {
    const blob = new Blob([JSON.stringify(projects, null, 2)], { type: 'application/json' }); const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `planflow-backup-${today}.json`; a.click(); URL.revokeObjectURL(url); notify('备份文件已导出')
  }
  function importData(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]; if (!file) return
    const reader = new FileReader(); reader.onload = () => { try { const value = JSON.parse(String(reader.result)); if (!Array.isArray(value)) throw new Error('格式不正确'); updateProjects(() => value); notify('数据恢复成功') } catch { notify('导入失败，请选择 PlanFlow JSON 备份') } }; reader.readAsText(file); e.target.value = ''
  }
  function resetDemo() { if (!window.confirm('将当前项目恢复为初始示例数据？当前修改会被覆盖。建议先导出备份。')) return; updateProjects(() => cloneDemo()); setActiveProjectId('demo-thesis'); setSelectedTask(null); notify('示例数据已恢复') }
  function duplicateDemo(p: Project) { const copy = JSON.parse(JSON.stringify(p)) as Project; copy.id = uid(); copy.title += '（我的副本）'; copy.isDemo = false; copy.stages.forEach(s => { s.id = uid(); s.tasks.forEach(t => { t.id = uid(); t.subtasks.forEach(st => st.id = uid()) }) }); updateProjects(prev => [copy, ...prev]); setActiveProjectId(copy.id); notify('已复制为自己的项目') }

  const todayTasks = useMemo(() => projects.flatMap(p => p.stages.flatMap(s => s.tasks.map(t => ({ p, s, t })))).filter(x => x.t.status !== 'done' && (x.t.dueDate === today || (x.t.dueDate && x.t.dueDate < today))).slice(0, 5), [projects])
  const upcoming = useMemo(() => projects.flatMap(p => p.stages.flatMap(s => s.tasks.map(t => ({ p, s, t })))).filter(x => x.t.status !== 'done' && x.t.dueDate && x.t.dueDate >= today).sort((a,b) => a.t.dueDate.localeCompare(b.t.dueDate)).slice(0, 5), [projects])
  const totals = projects.reduce((a,p) => ({ tasks: a.tasks + allTasks(p).length, done: a.done + doneCount(p) }), { tasks: 0, done: 0 })
  const filteredProjects = projects.filter(p => `${p.title} ${p.description} ${p.category}`.toLowerCase().includes(search.toLowerCase()))

  return <div className="app-shell">
    <aside className={`sidebar ${collapsed ? 'collapsed' : ''} ${mobileMenu ? 'mobile-open' : ''}`}>
      <div className="brand"><div className="brand-mark"><Target size={19}/></div>{!collapsed && <div><b>PlanFlow</b><span>把计划变成进度</span></div>}<button className="icon-btn collapse-btn" onClick={() => setCollapsed(!collapsed)} title="收起导航">{collapsed ? <PanelLeftOpen size={17}/> : <PanelLeftClose size={17}/>}</button></div>
      <div className="nav-label">工作空间</div>
      <nav className="main-nav">
        <NavButton icon={<LayoutDashboard size={18}/>} label="总览" active={page === 'home'} collapsed={collapsed} onClick={() => {setPage('home');setMobileMenu(false)}}/>
        <NavButton icon={<FolderKanban size={18}/>} label="我的项目" active={page === 'projects'} collapsed={collapsed} onClick={() => {setPage('projects');setMobileMenu(false)}} count={projects.length}/>
        <NavButton icon={<ListTodo size={18}/>} label="今日任务" active={false} collapsed={collapsed} onClick={() => {setPage('home');setMobileMenu(false)}} count={todayTasks.length}/>
        <NavButton icon={<CalendarDays size={18}/>} label="日历" active={page === 'calendar'} collapsed={collapsed} onClick={() => {setPage('calendar');setMobileMenu(false)}}/>
        <NavButton icon={<Activity size={18}/>} label="复盘统计" active={page === 'stats'} collapsed={collapsed} onClick={() => {setPage('stats');setMobileMenu(false)}}/>
      </nav>
      <div className="sidebar-bottom">
        {!collapsed && <div className="sync-card"><div className="sync-icon"><Cloud size={16}/></div><div><b>{supabase ? (userEmail ? '云端同步已连接' : '连接云端账号') : '本地体验模式'}</b><span>{supabase ? (userEmail || '登录后开启多端同步') : '数据保存在当前浏览器'}</span></div></div>}
        <NavButton icon={<Settings size={18}/>} label="设置与数据" active={false} collapsed={collapsed} onClick={() => {setPage('stats');setMobileMenu(false)}}/>
        {userEmail ? <NavButton icon={<LogOut size={18}/>} label="退出登录" collapsed={collapsed} onClick={signOut}/> : supabase ? <NavButton icon={<LogIn size={18}/>} label="登录 / 注册" collapsed={collapsed} onClick={() => setAuthOpen(true)}/> : null}
      </div>
    </aside>
    {mobileMenu && <div className="mobile-scrim" onClick={() => setMobileMenu(false)}/>}
    <main className="main-area">
      <header className="topbar"><button className="icon-btn mobile-menu-btn" onClick={() => setMobileMenu(true)}><Menu size={20}/></button><div className="breadcrumb">工作空间 <ChevronRight size={14}/> <b>{page === 'home' ? '总览' : page === 'projects' ? '我的项目' : page === 'calendar' ? '日历' : '复盘统计'}</b></div><div className="top-actions"><div className={`sync-status ${syncing ? 'busy' : ''}`}><span className="sync-dot"/>{syncing ? '同步中' : supabase && userEmail ? (cloudReady ? '已同步' : '连接中') : '本地保存'}</div><button className="icon-btn" title="通知"><Bell size={18}/></button><div className="avatar">{userEmail ? userEmail[0].toUpperCase() : 'P'}</div></div></header>
      <div className="content-wrap">
        {page === 'home' && <>
          <div className="welcome-row"><div><div className="eyebrow">TUESDAY · DECEMBER 1, 2026</div><h1>早上好，今天也向目标推进一点。</h1><p>把注意力放在下一步，进度自然会发生。</p></div><button className="primary-btn" onClick={() => setShowProjectModal(true)}><Plus size={17}/> 新建项目</button></div>
          <div className="metric-grid"><Metric icon={<FolderKanban/>} label="进行中的项目" value={projects.filter(p => p.status === 'active').length.toString()} hint="持续推进中" tone="violet"/><Metric icon={<CheckCircle2/>} label="已完成任务" value={totals.done.toString()} hint={`共 ${totals.tasks} 项任务`} tone="green"/><Metric icon={<Target/>} label="整体完成率" value={`${totals.tasks ? Math.round(totals.done/totals.tasks*100) : 0}%`} hint="所有项目汇总" tone="blue"/><Metric icon={<Clock3/>} label="待处理任务" value={projects.flatMap(allTasks).filter(t=>t.status==='todo'||t.status==='doing').length.toString()} hint="保持节奏，逐步完成" tone="amber"/></div>
          <div className="section-heading"><div><h2>我的项目</h2><p>持续关注的重要目标</p></div><button className="text-btn" onClick={() => setPage('projects')}>查看全部 <ArrowRight size={15}/></button></div>
          <div className="project-grid">{projects.slice(0,3).map(p => <ProjectCard key={p.id} project={p} onClick={() => {setActiveProjectId(p.id);setPage('projects')}} onDuplicate={() => duplicateDemo(p)}/>)}</div>
          <div className="home-lower"><section className="panel today-panel"><div className="panel-heading"><div><h3>需要关注</h3><p>逾期或今天到期的任务</p></div><span className="small-count">{todayTasks.length} 项</span></div>{todayTasks.length ? todayTasks.map(x => <TaskLine key={x.t.id} {...x} onOpen={() => {setActiveProjectId(x.p.id);setSelectedTask({projectId:x.p.id,stageId:x.s.id,taskId:x.t.id})}} onDone={() => patchTask(x.p.id,x.s.id,x.t.id,t=>({...t,status:'done'}))}/>) : <EmptyState icon={<CheckCircle2/>} title="今天没有紧急任务" desc="可以利用这段时间推进重要项目。"/>}</section>
            <section className="panel next-panel"><div className="panel-heading"><div><h3>接下来要做</h3><p>按截止日期排列</p></div><CalendarDays size={18} className="muted-icon"/></div>{upcoming.length ? upcoming.map(x => <TaskLine key={x.t.id} {...x} compact onOpen={() => {setActiveProjectId(x.p.id);setSelectedTask({projectId:x.p.id,stageId:x.s.id,taskId:x.t.id})}}/> ) : <EmptyState icon={<Sparkles/>} title="计划很清爽" desc="给项目添加截止日期，安排下一步。"/>}</section></div>
        </>}
        {page === 'projects' && <>
          {!activeProject ? <EmptyState icon={<FolderKanban/>} title="还没有项目" desc="创建一个项目，把大目标拆成可以执行的小步骤。" action={<button className="primary-btn" onClick={()=>setShowProjectModal(true)}><Plus size={16}/> 新建项目</button>}/> : <>
            <div className="project-page-title"><button className="back-link" onClick={()=>setPage('home')}><ArrowLeft size={16}/> 总览</button><div className="project-title-row"><div><div className="eyebrow">{activeProject.category} · 项目详情</div><h1>{activeProject.title}</h1><p>{activeProject.description}</p></div><div className="title-actions"><button className="secondary-btn" onClick={()=>setEditingProject(activeProject)}><Pencil size={15}/> 编辑项目</button><button className="primary-btn" onClick={()=>addStage(activeProject.id)}><Plus size={16}/> 添加阶段</button></div></div></div>
            <div className="project-overview panel"><div className="overview-main"><div className="overview-top"><div><span className="muted-label">项目整体进度</span><div className="big-progress">{progress(activeProject)}<small>%</small></div></div><div className="overview-dates"><div><span>开始日期</span><b>{fmt(activeProject.startDate)}</b></div><div><span>预计完成</span><b>{fmt(activeProject.endDate)}</b></div></div></div><Progress value={progress(activeProject)} color={activeProject.color}/><div className="progress-foot"><span>{doneCount(activeProject)} / {allTasks(activeProject).length} 个任务已完成</span><span>{activeProject.stages.length} 个阶段</span></div></div><div className="overview-next"><div className="next-icon"><Zap size={19}/></div><span>当前项目</span><b>{activeProject.stages.find(s=>s.tasks.some(t=>t.status==='doing'))?.title || '准备开始'}</b><small>建议从进行中的任务继续</small></div></div>
            <div className="section-heading stage-heading"><div><h2>项目路线图</h2><p>按阶段拆解目标，逐步推进</p></div><span className="muted-label">{activeProject.stages.length} 个阶段</span></div>
            <div className="stage-list">{activeProject.stages.map((stage,index)=><StageBlock key={stage.id} stage={stage} index={index} project={activeProject} expanded={expandedStages.includes(stage.id)} onToggle={()=>toggleStage(stage.id)} onAddTask={()=>setShowTaskModal({stageId:stage.id})} onEditStage={()=>renameStage(activeProject.id,stage)} onDeleteStage={()=>removeStage(activeProject.id,stage.id)} onOpenTask={t=>setSelectedTask({projectId:activeProject.id,stageId:stage.id,taskId:t.id})} onEditTask={t=>setShowTaskModal({stageId:stage.id,task:t})} onDeleteTask={t=>deleteTask(activeProject.id,stage.id,t.id)} onStatus={(t,status)=>patchTask(activeProject.id,stage.id,t.id,x=>({...x,status,subtasks:status==='done'?x.subtasks.map(st=>({...st,done:true})):x.subtasks}))}/>)}</div>
            <div className="project-footer-actions"><button className="secondary-btn" onClick={()=>duplicateDemo(activeProject)}><Copy size={15}/> 复制项目</button><button className="danger-text" onClick={()=>{if(window.confirm('确定删除整个项目及其任务吗？')){updateProjects(prev=>prev.filter(p=>p.id!==activeProject.id));setActiveProjectId(projects.find(p=>p.id!==activeProject.id)?.id||'');setPage('home')}}}><Trash2 size={15}/> 删除项目</button></div>
          </>}
          <div className="all-projects-strip"><div className="section-heading"><div><h2>切换项目</h2><p>你的其他规划</p></div><button className="primary-btn small" onClick={()=>setShowProjectModal(true)}><Plus size={15}/> 新建</button></div><div className="project-switcher">{projects.map(p=><button key={p.id} className={`switch-chip ${activeProjectId===p.id?'active':''}`} onClick={()=>setActiveProjectId(p.id)}><span style={{background:p.color}}/>{p.title}</button>)}</div></div>
        </>}
        {page === 'calendar' && <CalendarPage projects={projects} onOpen={(p,s,t)=>{setActiveProjectId(p.id);setSelectedTask({projectId:p.id,stageId:s.id,taskId:t.id})}}/>}
        {page === 'stats' && <StatsPage projects={projects} totals={totals} onExport={exportData} onImport={importData} onReset={resetDemo} userEmail={userEmail} onLogin={()=>setAuthOpen(true)}/>}
      </div>
      <footer className="footer"><span>PlanFlow · 把计划变成进度</span><span>{supabase ? (userEmail ? '云端数据空间' : '尚未登录') : '本地体验版'} · v1.0</span></footer>
    </main>

    {selected && <TaskDrawer project={selected.project} stage={selected.stage} task={selected.task} onClose={()=>setSelectedTask(null)} onToggleSubtask={id=>toggleSubtask(selected.project.id,selected.stage.id,selected.task.id,id)} onStatus={status=>patchTask(selected.project.id,selected.stage.id,selected.task.id,t=>({...t,status,subtasks:status==='done'?t.subtasks.map(st=>({...st,done:true})):t.subtasks}))} onAddNote={addNote} onAddSubtask={addSubtask} onEdit={()=>{setShowTaskModal({stageId:selected.stage.id,task:selected.task});setSelectedTask(null)}} onDelete={()=>deleteTask(selected.project.id,selected.stage.id,selected.task.id)}/>}
    {showProjectModal && <ProjectModal onClose={()=>setShowProjectModal(false)} onSubmit={createProject}/>}
    {editingProject && <ProjectModal project={editingProject} onClose={()=>setEditingProject(null)} onSubmit={saveProject}/>}
    {showTaskModal && <TaskModal task={showTaskModal.task} onClose={()=>setShowTaskModal(null)} onSubmit={saveTask}/>}
    {authOpen && <Modal title="登录 PlanFlow" onClose={()=>setAuthOpen(false)}><form className="form-stack" onSubmit={signIn}><p className="form-hint">使用 Supabase 账号在不同设备间同步你的项目。</p><label>邮箱<input type="email" value={authEmail} onChange={e=>setAuthEmail(e.target.value)} required placeholder="name@example.com"/></label><label>密码<input type="password" value={authPassword} onChange={e=>setAuthPassword(e.target.value)} required minLength={6} placeholder="至少 6 位"/></label><div className="modal-actions"><button type="button" className="secondary-btn" onClick={signUp}>注册账号</button><button className="primary-btn" type="submit"><LogIn size={15}/> 登录</button></div></form></Modal>}
    {toast && <div className="toast"><CheckCircle2 size={17}/>{toast}</div>}
  </div>
}

function NavButton({icon,label,active,collapsed,onClick,count}:{icon:React.ReactNode;label:string;active?:boolean;collapsed?:boolean;onClick:()=>void;count?:number}) { return <button className={`nav-item ${active?'active':''}`} onClick={onClick} title={collapsed?label:undefined}>{icon}{!collapsed&&<><span>{label}</span>{count!==undefined&&<small>{count}</small>}</>}</button> }
function Metric({icon,label,value,hint,tone}:{icon:React.ReactNode;label:string;value:string;hint:string;tone:string}) { return <div className="metric-card"><div className={`metric-icon ${tone}`}>{icon}</div><div className="metric-copy"><span>{label}</span><b>{value}</b><small>{hint}</small></div></div> }
function Progress({value,color}:{value:number;color?:string}) { return <div className="progress-track"><div className="progress-fill" style={{width:`${value}%`,background:color||'var(--accent)'}}/></div> }
function ProjectCard({project,onClick,onDuplicate}:{project:Project;onClick:()=>void;onDuplicate:()=>void}) { return <div className="project-card" onClick={onClick} role="button" tabIndex={0} onKeyDown={e=>e.key==='Enter'&&onClick()}><div className="project-card-top"><div className="project-symbol" style={{background:`${project.color}18`,color:project.color}}><FolderKanban size={19}/></div><button className="icon-btn tiny" onClick={e=>{e.stopPropagation();onDuplicate()}} title="复制项目"><MoreHorizontal size={18}/></button></div><div className="project-card-title">{project.title}</div><p>{project.description}</p><div className="project-card-progress"><div><span>完成进度</span><b>{progress(project)}%</b></div><Progress value={progress(project)} color={project.color}/></div><div className="project-card-foot"><span><CheckCircle2 size={14}/>{doneCount(project)}/{allTasks(project).length} 任务</span><span><CalendarDays size={14}/>{fmt(project.endDate)}</span></div></div> }
function TaskLine({p,s,t,onOpen,onDone,compact}:{p:Project;s:Stage;t:Task;onOpen:()=>void;onDone?:()=>void;compact?:boolean}) { return <div className="task-line"><button className={`task-check ${t.status==='done'?'checked':''}`} onClick={e=>{e.stopPropagation();onDone?.()}} disabled={!onDone} title={onDone?'标记完成':'查看任务'}>{t.status==='done'?<Check size={13}/>:<Circle size={15}/>}</button><button className="task-line-main" onClick={onOpen}><b>{t.title}</b><span>{p.title} · {s.title}</span></button><div className="task-line-end">{t.dueDate&&<small className={t.dueDate<today?'overdue':''}>{compact?fmt(t.dueDate):fmt(t.dueDate)}</small>}<PriorityDot priority={t.priority}/></div></div> }
function PriorityDot({priority}:{priority:Priority}) { return <span className={`priority-dot ${priority}`} title={priorityLabel[priority]}/> }
function EmptyState({icon,title,desc,action}:{icon:React.ReactNode;title:string;desc:string;action?:React.ReactNode}) { return <div className="empty-state"><div className="empty-icon">{icon}</div><b>{title}</b><p>{desc}</p>{action}</div> }
function StageBlock({stage,index,project,expanded,onToggle,onAddTask,onEditStage,onDeleteStage,onOpenTask,onEditTask,onDeleteTask,onStatus}:{stage:Stage;index:number;project:Project;expanded:boolean;onToggle:()=>void;onAddTask:()=>void;onEditStage:()=>void;onDeleteStage:()=>void;onOpenTask:(t:Task)=>void;onEditTask:(t:Task)=>void;onDeleteTask:(t:Task)=>void;onStatus:(t:Task,status:Status)=>void}) {
  const [menu,setMenu]=useState(false)
  return <section className={`stage-card ${expanded?'expanded':''}`}><div className="stage-head"><button className="stage-toggle" onClick={onToggle}><div className={`stage-number ${stageProgress(stage)===100?'complete':''}`}>{stageProgress(stage)===100?<Check size={15}/>:String(index+1).padStart(2,'0')}</div><div className="stage-info"><div className="stage-title-row"><h3>{stage.title}</h3><span className="stage-count">{stage.tasks.filter(t=>t.status==='done').length}/{stage.tasks.length}</span></div><p>{stage.description}</p><div className="stage-progress-row"><Progress value={stageProgress(stage)} color={project.color}/><span>{stageProgress(stage)}%</span></div></div><ChevronDown className={`stage-chevron ${expanded?'open':''}`} size={18}/></button><div className="stage-actions"><button className="icon-btn tiny" onClick={onAddTask} title="添加任务"><Plus size={17}/></button><div className="menu-wrap"><button className="icon-btn tiny" onClick={()=>setMenu(!menu)}><MoreHorizontal size={18}/></button>{menu&&<div className="mini-menu"><button onClick={()=>{onEditStage();setMenu(false)}}><Pencil size={14}/> 重命名阶段</button><button className="danger-option" onClick={()=>{onDeleteStage();setMenu(false)}}><Trash2 size={14}/> 删除阶段</button></div>}</div></div></div>
    {expanded&&<div className="stage-body">{stage.tasks.length?stage.tasks.map(t=><div className="stage-task" key={t.id}><button className={`task-status-icon ${t.status}`} onClick={()=>onStatus(t,t.status==='done'?'doing':'done')}>{t.status==='done'?<Check size={14}/>:t.status==='doing'?<Play size={13}/>:<Circle size={14}/>}</button><button className="stage-task-main" onClick={()=>onOpenTask(t)}><b className={t.status==='done'?'strike':''}>{t.title}</b><span>{t.description||'点击查看任务详情和执行要求'}</span><div className="task-meta"><span className={`status-pill ${t.status}`}>{statusLabel[t.status]}</span><span><CalendarDays size={12}/>{fmt(t.dueDate)}</span><span><ListTodo size={12}/>{t.subtasks.filter(x=>x.done).length}/{t.subtasks.length} 子任务</span></div></button><div className="task-actions"><button className="icon-btn tiny" onClick={()=>onEditTask(t)} title="编辑"><Pencil size={14}/></button><button className="icon-btn tiny" onClick={()=>onDeleteTask(t)} title="删除"><Trash2 size={14}/></button><button className="icon-btn tiny open-task" onClick={()=>onOpenTask(t)}><ChevronRight size={17}/></button></div></div>):<div className="stage-empty">这个阶段还没有任务。<button className="text-btn" onClick={onAddTask}>添加第一个任务 <Plus size={14}/></button></div>}<button className="add-task-row" onClick={onAddTask}><Plus size={15}/> 添加任务</button></div>}
  </section>
}
function Modal({title,onClose,children}:{title:string;onClose:()=>void;children:React.ReactNode}) { return <div className="modal-backdrop" onMouseDown={e=>e.target===e.currentTarget&&onClose()}><div className="modal"><div className="modal-head"><h3>{title}</h3><button className="icon-btn" onClick={onClose}><X size={19}/></button></div>{children}</div></div> }
function ProjectModal({project,onClose,onSubmit}:{project?:Project;onClose:()=>void;onSubmit:(form:HTMLFormElement)=>void}) { return <Modal title={project?'编辑项目':'创建新项目'} onClose={onClose}><form className="form-stack" onSubmit={e=>{e.preventDefault();onSubmit(e.currentTarget)}}><label>项目名称<input name="title" required defaultValue={project?.title} placeholder="例如：本科毕业设计"/></label><label>项目简介<textarea name="description" rows={3} defaultValue={project?.description} placeholder="描述这个项目要达成什么目标"/></label><div className="form-two"><label>项目分类<input name="category" defaultValue={project?.category||'个人项目'} placeholder="学习 / 工作 / 生活"/></label><label>优先级<select name="priority" defaultValue={project?.priority||'medium'}><option value="high">高</option><option value="medium">中</option><option value="low">低</option></select></label></div><div className="form-two"><label>开始日期<input name="startDate" type="date" defaultValue={project?.startDate||today}/></label><label>预计结束<input name="endDate" type="date" defaultValue={project?.endDate}/></label></div>{!project&&<label>主题颜色<input name="color" type="color" defaultValue="#6d75df"/></label>}<div className="modal-actions"><button type="button" className="secondary-btn" onClick={onClose}>取消</button><button className="primary-btn" type="submit"><Check size={15}/> {project?'保存修改':'创建项目'}</button></div></form></Modal> }
function TaskModal({task,onClose,onSubmit}:{task?:Task;onClose:()=>void;onSubmit:(form:HTMLFormElement)=>void}) { return <Modal title={task?'编辑任务':'添加任务'} onClose={onClose}><form className="form-stack" onSubmit={e=>{e.preventDefault();onSubmit(e.currentTarget)}}><label>任务名称<input name="title" required defaultValue={task?.title} placeholder="例如：整理实验数据"/></label><label>任务描述<textarea name="description" rows={2} defaultValue={task?.description} placeholder="这项任务需要完成什么？"/></label><div className="form-two"><label>优先级<select name="priority" defaultValue={task?.priority||'medium'}><option value="high">高</option><option value="medium">中</option><option value="low">低</option></select></label><label>任务状态<select name="status" defaultValue={task?.status||'todo'}><option value="todo">待开始</option><option value="doing">进行中</option><option value="paused">已暂停</option><option value="done">已完成</option></select></label></div><div className="form-two"><label>截止日期<input name="dueDate" type="date" defaultValue={task?.dueDate}/></label><label>预计耗时（小时）<input name="hours" type="number" min="0" step="0.5" defaultValue={task?.estimatedHours||2}/></label></div><label>执行步骤 <small>每行一项</small><textarea name="steps" rows={4} defaultValue={task?.steps.join('\n')} placeholder={'确认数据来源\n整理文件目录\n检查结果'}/></label><label>注意事项 <small>每行一项</small><textarea name="cautions" rows={3} defaultValue={task?.cautions.join('\n')} placeholder={'保留原始文件\n记录使用的参数'}/></label><label>完成标准<textarea name="criteria" rows={2} defaultValue={task?.completionCriteria} placeholder="怎样才算真正完成？"/></label><div className="modal-actions"><button type="button" className="secondary-btn" onClick={onClose}>取消</button><button className="primary-btn" type="submit"><Check size={15}/> 保存任务</button></div></form></Modal> }
function TaskDrawer({project,stage,task,onClose,onToggleSubtask,onStatus,onAddNote,onAddSubtask,onEdit,onDelete}:{project:Project;stage:Stage;task:Task;onClose:()=>void;onToggleSubtask:(id:string)=>void;onStatus:(s:Status)=>void;onAddNote:()=>void;onAddSubtask:(title:string)=>void;onEdit:()=>void;onDelete:()=>void}) {
  const completed=task.subtasks.filter(s=>s.done).length
  return <div className="drawer-backdrop" onMouseDown={e=>e.target===e.currentTarget&&onClose()}><aside className="task-drawer"><div className="drawer-top"><div className="drawer-breadcrumb">{project.title} <ChevronRight size={13}/> {stage.title}</div><div className="drawer-tools"><button className="icon-btn" onClick={onEdit}><Pencil size={16}/></button><button className="icon-btn" onClick={onDelete}><Trash2 size={16}/></button><button className="icon-btn" onClick={onClose}><X size={19}/></button></div></div><div className="drawer-content"><div className="drawer-label">任务工作台</div><h2>{task.title}</h2><p className="drawer-desc">{task.description||'暂无任务描述'}</p><div className="drawer-tags"><span className={`status-pill ${task.status}`}>{statusLabel[task.status]}</span><span className={`priority-label ${task.priority}`}><Flag size={12}/>{priorityLabel[task.priority]}</span>{task.dueDate&&<span className="tag-muted"><CalendarDays size={13}/>{fmt(task.dueDate)} 截止</span>}</div><div className="drawer-progress"><div><b>执行进度</b><span>{completed}/{task.subtasks.length} 项子任务</span></div><Progress value={task.subtasks.length?completed/task.subtasks.length*100:task.status==='done'?100:0}/></div>
      <section className="detail-section"><div className="detail-heading"><h3><ListTodo size={17}/> 执行清单</h3><span>{completed}/{task.subtasks.length}</span></div>{task.subtasks.length?task.subtasks.map(s=><label className={`check-row ${s.done?'is-done':''}`} key={s.id}><input type="checkbox" checked={s.done} onChange={()=>onToggleSubtask(s.id)}/><span className="custom-check"><Check size={12}/></span><span>{s.title}</span></label>):<p className="muted-paragraph">还没有子任务，可以在下面添加具体执行项。</p>}<form className="add-subtask-form" onSubmit={e=>{e.preventDefault();const input=e.currentTarget.elements.namedItem('subtask') as HTMLInputElement;if(input.value.trim()){onAddSubtask(input.value);input.value=''}}}><input name="subtask" placeholder="添加一个子任务…"/><button className="secondary-btn small" type="submit"><Plus size={13}/> 添加</button></form></section>
      {task.steps.length>0&&<section className="detail-section"><div className="detail-heading"><h3><Play size={17}/> 具体执行步骤</h3></div><ol className="step-list">{task.steps.map((s,i)=><li key={i}><span>{i+1}</span>{s}</li>)}</ol></section>}
      {task.cautions.length>0&&<section className="detail-section caution-section"><div className="detail-heading"><h3><CircleHelp size={17}/> 注意事项</h3></div><ul className="caution-list">{task.cautions.map((s,i)=><li key={i}>{s}</li>)}</ul></section>}
      {task.completionCriteria&&<section className="detail-section"><div className="detail-heading"><h3><Target size={17}/> 完成标准</h3></div><div className="criteria-box">{task.completionCriteria}</div></section>}
      {task.resources.length>0&&<section className="detail-section"><div className="detail-heading"><h3><BookOpen size={17}/> 参考资料</h3></div>{task.resources.map(r=><a className="resource-link" href={r.url} target="_blank" rel="noreferrer" key={r.id}><LinkIcon size={14}/>{r.title}</a>)}</section>}
      <section className="detail-section"><div className="detail-heading"><h3><Activity size={17}/> 执行记录</h3><span>{task.notes.length} 条</span></div><div className="note-editor"><textarea id="note-input" rows={3} placeholder="记录今天推进了什么、遇到什么问题……"/><button className="primary-btn small" onClick={onAddNote}>添加记录</button></div>{task.notes.map(n=><div className="note-item" key={n.id}><span>{fmt(n.date)}</span><p>{n.content}</p></div>)}</section>
      </div><div className="drawer-bottom"><button className="secondary-btn" onClick={()=>onStatus(task.status==='paused'?'doing':'paused')}>{task.status==='paused'?<Play size={15}/>:<Pause size={15}/>} {task.status==='paused'?'继续任务':'暂停任务'}</button><button className="primary-btn" onClick={()=>onStatus(task.status==='done'?'doing':'done')}>{task.status==='done'?<RefreshCw size={15}/>:<Check size={15}/>} {task.status==='done'?'重新打开':'标记完成'}</button></div></aside></div>
}
function CalendarPage({projects,onOpen}:{projects:Project[];onOpen:(p:Project,s:Stage,t:Task)=>void}) { const items=projects.flatMap(p=>p.stages.flatMap(s=>s.tasks.map(t=>({p,s,t})))).filter(x=>x.t.dueDate).sort((a,b)=>a.t.dueDate.localeCompare(b.t.dueDate)); const [month,setMonth]=useState(new Date()); const first=new Date(month.getFullYear(),month.getMonth(),1); const offset=(first.getDay()+6)%7; const days=new Date(month.getFullYear(),month.getMonth()+1,0).getDate(); return <><div className="page-heading"><div><div className="eyebrow">PLAN YOUR TIME</div><h1>日历</h1><p>按截止日期查看各个项目的任务安排。</p></div></div><section className="panel calendar-panel"><div className="calendar-head"><button className="icon-btn" onClick={()=>setMonth(new Date(month.getFullYear(),month.getMonth()-1,1))}><ArrowLeft size={17}/></button><h2>{month.getFullYear()}年{month.getMonth()+1}月</h2><button className="icon-btn" onClick={()=>setMonth(new Date(month.getFullYear(),month.getMonth()+1,1))}><ArrowRight size={17}/></button><button className="text-btn" onClick={()=>setMonth(new Date())}>今天</button></div><div className="calendar-grid">{['一','二','三','四','五','六','日'].map(d=><div className="calendar-weekday" key={d}>周{d}</div>)}{Array.from({length:offset},(_,i)=><div className="calendar-cell blank" key={`b${i}`}/>)}{Array.from({length:days},(_,i)=>{const date=`${month.getFullYear()}-${String(month.getMonth()+1).padStart(2,'0')}-${String(i+1).padStart(2,'0')}`;const dayItems=items.filter(x=>x.t.dueDate===date);return <div className={`calendar-cell ${date===today?'today':''}`} key={date}><span className="calendar-day">{i+1}</span>{dayItems.slice(0,2).map(x=><button key={x.t.id} className={`calendar-event ${x.t.status}`} onClick={()=>onOpen(x.p,x.s,x.t)} title={x.t.title}>{x.t.title}</button>)}{dayItems.length>2&&<small>+{dayItems.length-2} 项</small>}</div>})}</div></section><section className="panel agenda-panel"><div className="panel-heading"><div><h3>有截止日期的任务</h3><p>按时间顺序排列</p></div></div>{items.slice(0,12).map(x=><TaskLine key={x.t.id} {...x} onOpen={()=>onOpen(x.p,x.s,x.t)}/>)}</section></> }
function StatsPage({projects,totals,onExport,onImport,onReset,userEmail,onLogin}:{projects:Project[];totals:{tasks:number;done:number};onExport:()=>void;onImport:(e:React.ChangeEvent<HTMLInputElement>)=>void;onReset:()=>void;userEmail:string|null;onLogin:()=>void}) { const pct=totals.tasks?Math.round(totals.done/totals.tasks*100):0; return <><div className="page-heading"><div><div className="eyebrow">YOUR PROGRESS</div><h1>复盘与设置</h1><p>回顾当前规划进度，并管理你的数据。</p></div></div><div className="stats-grid"><div className="panel stat-large"><span>所有项目任务完成率</span><b>{pct}%</b><Progress value={pct}/><small>已完成 {totals.done} 项 / 共 {totals.tasks} 项</small></div><div className="panel stat-large"><span>项目数量</span><b>{projects.length}</b><small>包含示例项目和你创建的项目</small></div></div><section className="panel stats-projects"><div className="panel-heading"><div><h3>项目进度</h3><p>每个项目的当前完成情况</p></div></div>{projects.map(p=><div className="stat-project-row" key={p.id}><div><b>{p.title}</b><small>{doneCount(p)} / {allTasks(p).length} 个任务</small></div><Progress value={progress(p)} color={p.color}/><strong>{progress(p)}%</strong></div>)}</section><section className="panel settings-panel"><div className="panel-heading"><div><h3>数据与账号</h3><p>管理数据备份和云端同步</p></div></div><div className="setting-row"><div className="setting-icon"><Cloud size={18}/></div><div><b>云端同步</b><small>{userEmail?`当前账号：${userEmail}`:'当前使用本地模式。配置 Supabase 并登录后可开启多端同步。'}</small></div>{userEmail?<span className="status-pill done">已连接</span>:<button className="secondary-btn small" onClick={onLogin}>登录账号</button>}</div><div className="setting-row"><div className="setting-icon"><Download size={18}/></div><div><b>导出数据备份</b><small>将项目、阶段、任务和执行记录导出为 JSON 文件。</small></div><button className="secondary-btn small" onClick={onExport}>导出 JSON</button></div><div className="setting-row"><div className="setting-icon"><Archive size={18}/></div><div><b>导入数据备份</b><small>从之前导出的 PlanFlow JSON 文件恢复数据。</small></div><label className="secondary-btn small file-button">选择文件<input type="file" accept="application/json,.json" onChange={onImport}/></label></div><div className="setting-row"><div className="setting-icon"><RefreshCw size={18}/></div><div><b>恢复示例数据</b><small>重新载入内置毕业设计和学习计划示例。当前修改将被覆盖。</small></div><button className="secondary-btn small" onClick={onReset}>恢复示例</button></div></section></> }
export default App
