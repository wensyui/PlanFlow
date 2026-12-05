import { useMemo, useState } from 'react'
import { FolderKanban, Plus, Search, SlidersHorizontal, X } from 'lucide-react'
import type { Project, ProjectStatus } from '../types'
import { projectStatusLabel } from '../lib/plan'
import { EmptyState, Select } from './common'
import { ProjectCard } from './project'

type ArchiveFilter = 'active' | 'archived' | 'all'
type ProjectSort = 'priority' | 'progress' | 'name' | 'start-desc' | 'end-asc'

const priorityRank = { high: 0, medium: 1, low: 2 }

export function ProjectListPage({projects,onNewProject,onOpenProject,onEditProject,onDuplicate,onPin,onDeleteProject,onArchiveProject}:{projects:Project[];onNewProject:()=>void;onOpenProject:(id:string)=>void;onEditProject:(project:Project)=>void;onDuplicate:(project:Project)=>void;onPin:(id:string)=>void;onDeleteProject:(project:Project)=>void;onArchiveProject:(project:Project)=>void}) {
  const [query,setQuery] = useState('')
  const [status,setStatus] = useState<'all'|ProjectStatus>('all')
  const [category,setCategory] = useState('all')
  const [archive,setArchive] = useState<ArchiveFilter>('active')
  const [sort,setSort] = useState<ProjectSort>('priority')
  const categories = useMemo(() => [...new Set(projects.map(project => project.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-CN')), [projects])
  const visible = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    const filtered = projects.filter(project => {
      if (archive === 'active' && project.status === 'archived') return false
      if (archive === 'archived' && project.status !== 'archived') return false
      if (status !== 'all' && project.status !== status) return false
      if (category !== 'all' && project.category !== category) return false
      if (keyword && !`${project.title} ${project.description} ${project.category} ${project.notes ?? ''} ${project.stages.flatMap(stage => stage.tasks.map(task => `${task.title} ${(task.tags ?? []).join(' ')}`)).join(' ')}`.toLowerCase().includes(keyword)) return false
      return true
    })
    return [...filtered].sort((a, b) => {
      if (sort === 'name') return a.title.localeCompare(b.title, 'zh-CN')
      if (sort === 'progress') {
        const progressOf = (project: Project) => { const tasks = project.stages.flatMap(stage => stage.tasks); return tasks.length ? tasks.filter(task => task.status === 'done').length / tasks.length : 0 }
        return progressOf(b) - progressOf(a) || a.title.localeCompare(b.title, 'zh-CN')
      }
      if (sort === 'start-desc') return (b.startDate || '').localeCompare(a.startDate || '')
      if (sort === 'end-asc') return (a.endDate || '9999-99-99').localeCompare(b.endDate || '9999-99-99')
      return priorityRank[a.priority] - priorityRank[b.priority] || a.title.localeCompare(b.title, 'zh-CN')
    })
  }, [projects, archive, status, category, query, sort])
  const hasFilters = query.trim() || status !== 'all' || category !== 'all' || archive !== 'active' || sort !== 'priority'
  const clearFilters = () => { setQuery(''); setStatus('all'); setCategory('all'); setArchive('active'); setSort('priority') }
  return <>
    <div className="page-heading"><div><div className="eyebrow">PROJECTS</div><h1>项目管理</h1><p>独立查看全部项目，按状态、分类、归档和自定义排序筛选。</p></div><div className="page-actions"><button type="button" className="primary-btn" onClick={onNewProject}><Plus size={16}/> 新建项目</button></div></div>
    <section className="panel project-list-toolbar">
      <div className="project-list-search"><Search size={15}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="搜索项目、任务或标签" aria-label="搜索项目"/></div>
      <label>状态<Select aria-label="项目状态筛选" value={status} onChange={e=>setStatus(e.target.value as 'all'|ProjectStatus)}><option value="all">全部状态</option>{(['todo','active','paused','done','archived'] as ProjectStatus[]).map(value=><option key={value} value={value}>{projectStatusLabel[value]}</option>)}</Select></label>
      <label>分类<Select aria-label="项目分类筛选" value={category} onChange={e=>setCategory(e.target.value)}><option value="all">全部分类</option>{categories.map(value=><option key={value} value={value}>{value}</option>)}</Select></label>
      <label>归档<Select aria-label="归档筛选" value={archive} onChange={e=>setArchive(e.target.value as ArchiveFilter)}><option value="active">未归档</option><option value="archived">仅归档</option><option value="all">全部</option></Select></label>
      <label>排序<Select aria-label="项目排序" value={sort} onChange={e=>setSort(e.target.value as ProjectSort)}><option value="priority">优先级</option><option value="progress">完成进度</option><option value="name">名称</option><option value="start-desc">开始日期（新→旧）</option><option value="end-asc">预计结束（近→远）</option></Select></label>
      {hasFilters&&<button type="button" className="text-btn" onClick={clearFilters}><X size={13}/> 清除筛选</button>}
    </section>
    <div className="section-heading project-list-summary"><div><h2>筛选结果</h2><p>共 {visible.length} 个项目 · 全部 {projects.length} 个</p></div><span className="project-list-filter-icon"><SlidersHorizontal size={15}/></span></div>
    {visible.length===0?<section className="panel"><EmptyState icon={<FolderKanban/>} title="没有匹配的项目" desc={hasFilters?'调整筛选条件，或清除筛选查看全部项目。':'创建一个项目，把大目标拆成可以执行的小步骤。'} action={hasFilters?<button type="button" className="secondary-btn" onClick={clearFilters}>清除筛选</button>:<button type="button" className="primary-btn" onClick={onNewProject}><Plus size={15}/> 新建项目</button>}/></section>:<div className="project-grid project-list-grid">{visible.map(project=><ProjectCard key={project.id} project={project} onClick={()=>onOpenProject(project.id)} onEdit={()=>onEditProject(project)} onDuplicate={()=>onDuplicate(project)} onPin={()=>onPin(project.id)} onDelete={()=>onDeleteProject(project)} onArchive={()=>onArchiveProject(project)}/>)}</div>}
  </>
}
