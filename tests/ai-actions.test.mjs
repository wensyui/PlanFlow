import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = mkdtempSync(path.join(root, 'node_modules', '.tmp', 'planflow-ai-actions-'))

try {
  const tsc = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc')
  execFileSync(process.execPath, [
    tsc,
    path.join(root, 'src', 'date.ts'),
    path.join(root, 'src', 'types.ts'),
    path.join(root, 'src', 'stableJson.ts'),
    path.join(root, 'src', 'taskStatus.ts'),
    path.join(root, 'src', 'lib', 'plan.ts'),
    path.join(root, 'src', 'lib', 'meta.ts'),
    path.join(root, 'src', 'lib', 'schedulePlan.ts'),
    path.join(root, 'src', 'lib', 'tombstones.ts'),
    path.join(root, 'src', 'lib', 'validation.ts'),
    path.join(root, 'src', 'lib', 'taskWrites.ts'),
    path.join(root, 'src', 'lib', 'ai', 'writeProtocol.ts'),
    path.join(root, 'src', 'lib', 'ai', 'writeOperations.ts'),
    path.join(root, 'src', 'lib', 'ai', 'writeSession.ts'),
    path.join(root, 'src', 'lib', 'ai', 'planBuilder.ts'),
    path.join(root, 'src', 'lib', 'ai', 'actions', 'protocol.ts'),
    path.join(root, 'src', 'lib', 'ai', 'actions', 'targets.ts'),
    path.join(root, 'src', 'lib', 'ai', 'checkinWrites.ts'),
    path.join(root, 'src', 'lib', 'ai', 'projectWrites.ts'),
    path.join(root, 'src', 'lib', 'ai', 'actions', 'candidate.ts'),
    path.join(root, 'src', 'lib', 'ai', 'actions', 'session.ts'),
    path.join(root, 'src', 'lib', 'ai', 'actions', 'index.ts'),
    '--outDir', outDir,
    '--rootDir', root,
    '--module', 'commonjs',
    '--moduleResolution', 'node',
    '--target', 'es2022',
    '--skipLibCheck',
    '--esModuleInterop',
  ], { cwd: root, stdio: 'inherit' })

  const require = createRequire(import.meta.url)
  const { parseAiActionProposal } = require(path.join(outDir, 'src', 'lib', 'ai', 'actions', 'protocol.js'))
  const { buildStagePlan, buildTaskBatch, buildAiActionCandidate, editAiActionCandidate, executeAiActionCandidate } = require(path.join(outDir, 'src', 'lib', 'ai', 'actions', 'candidate.js'))
  const { AiActionSession } = require(path.join(outDir, 'src', 'lib', 'ai', 'actions', 'session.js'))
  const { getPlanMeta, upsertPlanMeta, defaultPlanMeta } = require(path.join(outDir, 'src', 'lib', 'meta.js'))
  const { findScheduleConflict } = require(path.join(outDir, 'src', 'lib', 'schedulePlan.js'))
  const { buildPlanProject } = require(path.join(outDir, 'src', 'lib', 'ai', 'planBuilder.js'))

  const NOW = '2026-12-09T10:00:00.000Z'
  const TODAY = '2026-12-09'
  const permissions = new Set(['plan:write'])
  const options = (extra = {}) => ({
    permissions,
    now: NOW,
    today: TODAY,
    newTaskId: 'new-task',
    newProjectId: 'new-project',
    newStageId: 'new-stage',
    ...extra,
  })

  function project() {
    return {
      id: 'p1', title: '毕业设计', description: '', category: '学习', color: '#6d75df',
      priority: 'high', status: 'active', isDemo: false, pinned: false, notes: '',
      startDate: '2026-11-01', endDate: '2027-01-01',
      stages: [{
        id: 's1', title: '阶段一', description: '', status: 'doing',
        startDate: '2026-11-01', endDate: '2027-01-01',
        tasks: [{
          id: 't1', title: '新增手机电脑', description: '', status: 'doing', priority: 'high',
          startDate: '', dueDate: '2026-12-01', estimatedHours: 0, actualHours: 0,
          subtasks: [], steps: [], cautions: [], notes: '', resources: [], tags: [],
        }],
      }],
    }
  }

  function projectsWithMeta() {
    const base = defaultPlanMeta()
    return upsertPlanMeta([project()], {
      ...base,
      checkinTasks: [{
        id: 'c1', title: '洗澡', description: '', startDate: '', endDate: '',
        createdAt: '2026-12-01T00:00:00.000Z',
      }],
      checkinRecords: [
        { id: 'r1', taskId: 'c1', date: '2026-12-08', checkedAt: '2026-12-08T08:00:00.000Z' },
        { id: 'r2', taskId: 'c1', date: '2026-12-09', checkedAt: '2026-12-09T08:00:00.000Z' },
      ],
      checkinSummaries: [{
        id: 'sum1', taskId: 'c1', taskTitle: '洗澡', month: '2026-12', totalDays: 2,
        generatedAt: '2026-12-01T00:00:00.000Z',
      }],
    })
  }

  function scheduleProjects() {
    const projects = projectsWithMeta()
    const stage = projects[0].stages[0]
    const base = stage.tasks[0]
    const make = (id, status, plannedStart = '', plannedEnd = '') => ({
      ...base,
      id,
      title: `任务-${id}`,
      allowParallel: true, // These fixtures exercise independent reservations.
      status,
      plannedStart,
      plannedEnd,
    })
    stage.tasks = [
      make('s1', 'todo'),
      make('s2', 'doing'),
      make('s3', 'done'),
      make('s4', 'todo', '2026-12-09T10:00', '2026-12-09T11:00'),
    ]
    return projects
  }

  function scheduleAction(blocks, overrides = {}) {
    return parseAiActionProposal({
      type: 'schedule.plan',
      changes: {
        date: '2026-12-09',
        availableStart: '09:00',
        availableEnd: '12:00',
        blocks,
        ...overrides,
      },
    }, { today: TODAY })
  }

  function block(taskId, start, end) {
    return { projectId: 'p1', stageId: 's1', taskId, start, end }
  }

  const tests = []
  const test = (name, fn) => tests.push([name, fn])

  test('important day cards revalidate date, recurrence and visibility before applying',()=>{
    const projects = projectsWithMeta()
    const day = buildAiActionCandidate(projects,{type:'important_day.create',target:{},changes:{title:'生日',date:TODAY}},options())
    assert.equal(day.ok,true)
    assert.equal(editAiActionCandidate(day.value,{date:'2026-02-30'},projects,options()).ok,false)
    const edited = editAiActionCandidate(day.value,{repeat:'yearly',showOnHome:true,showOnCalendar:false},projects,options())
    assert.equal(edited.ok,true,JSON.stringify(edited))
    const saved = executeAiActionCandidate(edited.value,projects,options())
    const item = getPlanMeta(saved.value.projects).importantDays[0]
    assert.equal(item.repeat,'yearly')
    assert.equal(item.showOnHome,true)
    assert.equal(item.showOnCalendar,false)
  })

  test('inbox capture creates only after confirmation and supports a schedule preview',()=>{
    const target={projectId:'__planflow_inbox__',stageId:'__planflow_capture__'}
    const projects=projectsWithMeta()
    const parsed=parseAiActionProposal({type:'task.create',target,changes:{title:'取快递'}},{today:TODAY})
    assert.equal(parsed.ok,true)
    const built=buildAiActionCandidate(projects,parsed.value,options())
    assert.equal(built.ok,true,JSON.stringify(built))
    assert.equal(projects.some(p=>p.id===target.projectId),false)
    const result=executeAiActionCandidate(built.value,projects,options())
    assert.equal(result.ok,true,JSON.stringify(result))
    const next=result.value.projects
    const task=next.find(p=>p.id===target.projectId).stages[0].tasks[0]
    assert.equal(task.capturedOn,TODAY)
    const edit = buildAiActionCandidate(next,{type:'task.update',target:{...target,taskId:task.id},changes:{priority:'high'}},options())
    assert.equal(edit.ok,true,JSON.stringify(edit))
    assert.equal(executeAiActionCandidate(edit.value,next,options()).ok,true)
    const transfer = parseAiActionProposal({type:'task.transfer',target:{taskId:task.id,projectId:'p1',stageId:'s1'},changes:{}})
    assert.equal(transfer.ok,true)
    const preview = buildAiActionCandidate(next,transfer.value,options())
    assert.equal(preview.ok,true,JSON.stringify(preview))
    const moved = executeAiActionCandidate(preview.value,next,options())
    assert.equal(moved.ok,true,JSON.stringify(moved))
    assert.equal(moved.value.projects.find(p=>p.id===target.projectId).stages[0].tasks.length,0)
    assert.deepEqual(moved.value.projects.find(p=>p.id==='p1').stages[0].tasks.at(-1),task)
    assert.equal(executeAiActionCandidate(preview.value,moved.value.projects,options()).ok,false)
    const action=parseAiActionProposal({type:'schedule.plan',target:{},changes:{date:TODAY,windows:[{start:'14:00',end:'17:00'}],
      blocks:[{...target,taskId:task.id,start:TODAY+'T14:00',end:TODAY+'T14:30'}]}},{today:TODAY})
    assert.equal(action.ok,true)
    const plan=buildAiActionCandidate(next,action.value,options())
    assert.equal(plan.ok,true,JSON.stringify(plan))
    assert.equal(task.plannedStart,undefined)
    assert.equal(executeAiActionCandidate(plan.value,next,options()).ok,true)
  })

  test('parses 12/15 with the trusted current year and rejects ambiguous shapes', () => {
    const parsed = parseAiActionProposal({
      type: 'task.update',
      target: { taskTitle: '新增手机电脑' },
      changes: { dueDate: '12/15' },
    }, { today: TODAY })
    assert.equal(parsed.ok, true)
    assert.equal(parsed.value.changes.dueDate, '2026-12-15')
    assert.equal(parseAiActionProposal({ type: 'checkin_task.create', changes: { title: '洗澡' } }, { today: TODAY }).ok, true)
    assert.equal(parseAiActionProposal({ type: 'task.delete', target: { taskTitle: 'x' }, changes: {} }, { today: TODAY }).ok, true)
    assert.equal(parseAiActionProposal({ type: 'unknown', changes: {} }, { today: TODAY }).ok, false)
    assert.equal(parseAiActionProposal({ type: 'task.update', target: {}, changes: { dueDate: '12/15' } }, { today: TODAY }).ok, false)
  })

  test('stage review repairs duplicates and deadlines without mutating source or shrinking work', () => {
    const { reviewStage, stageSchedule } = require(path.join(outDir,'src','lib','ai','actions','stageSchedule.js'))
    const projects = [project()]
    const stage = projects[0].stages[0]
    stage.endDate = '2026-12-14'
    Object.assign(stage.tasks[0], { allowParallel:true, plannedStart:'2026-12-10T09:00', plannedEnd:'2026-12-10T10:00' })
    const row = { title:'验收', reason:'检查', estimatedHours:1.5, dueDate:'2026-12-08', priority:'high' }
    const plan = { type:'stage.plan', projectId:'p1', stageId:'s1', tasks:[
      row, {...row,title:'验 收'}, {...row,title:'新增手机电脑'}, {...row,title:'发布',estimatedHours:0.5,dueDate:'2027-01-10'}] }
    const rows = plan.tasks.map(task => ({task,checked:true}))
    const opts = {schedule:true,start:'09:00',end:'10:00',weekdays:true,reminders:true}
    const result = reviewStage(projects,plan,rows,TODAY,opts)
    assert.deepEqual(result.rows.map(r=>r.checked),[true,false,false,true])
    const tasks = result.rows.filter(r=>r.checked).map(r=>r.task)
    assert.deepEqual(tasks.map(t=>t.dueDate), ['2026-12-14','2026-12-14'])
    assert.equal(stageSchedule(projects,{...plan,tasks},TODAY,opts).error,'')
    const blocked = stageSchedule(projects,{...plan,tasks},TODAY,{...opts,breaks:[{start:'09:00',end:'10:00'}]})
    assert.equal(blocked.slots.flat().length,0)
    assert.equal(reviewStage(projects,plan,result.rows,TODAY,opts).notes.length,0)
    const impossible = reviewStage(projects,plan,rows,TODAY,{...opts,end:'09:30'})
    assert.equal(impossible.shortage,1)
    assert.equal(impossible.rows[0].task.estimatedHours,1.5)
    assert.equal(row.dueDate,'2026-12-08')
    assert.ok(rows.every(r=>r.checked))
  })

  test('stage scheduling splits around busy slots, skips weekends and rejects insufficient time atomically', () => {
    const projects = [project()]
    const existing = projects[0].stages[0].tasks[0]
    Object.assign(existing,{allowParallel:true,plannedStart:'2026-12-10T09:15',plannedEnd:'2026-12-10T09:45'})
    const row = { title:'检查', reason:'检查结果', priority:'high', estimatedHours:1.75, dueDate:'2026-12-14' }
    const candidate = buildStagePlan({type:'stage.plan',projectId:'p1',stageId:'s1',tasks:[row]},projects,'combined',NOW)
    const settings = {schedule:true,weekdays:true,reminders:false,start:'09:00',end:'09:30'}
    candidate.candidate.options = settings
    const writes = []
    const session = new AiActionSession()
    const opts = options({apply: next => {writes.push(next)}})
    assert.equal(session.confirm(candidate,projects,opts).ok,false)
    assert.equal(writes.length,0)
    settings.end = '10:00'
    assert.equal(session.confirm(candidate,projects,opts).ok,true)
    const task = writes[0][0].stages[0].tasks[1]
    assert.equal(task.reminderEnabled,false)
    assert.deepEqual(task.plannedSlots.map(s=>s.start),['2026-12-10T09:00','2026-12-10T09:45','2026-12-11T09:00','2026-12-14T09:00'])
    assert.equal(task.plannedSlots.at(-1).end,'2026-12-14T09:15')
    assert.equal(projects[0].stages[0].tasks.length,1)
  })

  test('stage expansion checks dates, duplicates and stale data before a single commit', () => {
    const projects = [project()]
    const row = { title:'验收', reason:'测试验收结果', priority:'high', estimatedHours:2.5, dueDate:TODAY }
    const proposal = patch => buildStagePlan({ type:'stage.plan', projectId:'p1', stageId:'s1',
      tasks:[row, { ...row, title:'发布', ...patch }] }, projects, 'stage-op', NOW)
    const writes = []
    const session = new AiActionSession()
    const opts = options({apply: next => { writes.push(next) }})
    for (const patch of [{title:'验 收'}, {title:'新增手机电脑'}, {estimatedHours:0}, {dueDate:'2027-02-01'}]) {
      assert.equal(session.confirm(proposal(patch), projects, opts).ok, false)
    }
    assert.equal(session.confirm(proposal({}), [], opts).ok, false)
    assert.equal(writes.length, 0)
    assert.equal(session.confirm(proposal({}), projects, opts).ok, true)
    assert.equal(writes[0][0].stages[0].tasks.length, 3)
    assert.equal(writes[0][0].stages[0].tasks[1].estimatedHours, 2.5)
    assert.equal(projects[0].stages[0].tasks.length, 1)
    assert.equal(session.confirm(proposal({}), projects, opts).ok, false)
  })

  test('batch validates all targets before one commit and refuses replay', () => {
    const projects = [project()]
    const tasks = projects[0].stages[0].tasks
    tasks.push({ ...tasks[0], id: 't2', title: '第二项' })
    const action = taskId => ({ type: 'task.update', target: { projectId: 'p1', stageId: 's1', taskId },
      changes: { dueDate: '2026-12-15', priority: 'low' } })
    const candidate = id => buildTaskBatch({ type: 'task.batch', actions: [action('t1'), action(id)] }, projects, 'both', NOW)
    const session = new AiActionSession()
    const writes = []
    const opts = options({ apply: next => { writes.push(next) } })
    for (const id of ['t1', 'missing']) assert.equal(session.confirm(candidate(id), projects, opts).ok, false)
    assert.equal(session.confirm(candidate('t2'), [project()], opts).ok, false)
    assert.equal(session.confirm(candidate('t2'), projects, { ...opts, now: '2026-12-09T10:11:00Z' }).ok, false)
    assert.equal(writes.length, 0)
    assert.equal(session.confirm(candidate('t2'), projects, opts).ok, true)
    assert.equal(session.confirm(candidate('t2'), projects, opts).ok, false)
    assert.equal(writes.length, 1)
    assert.ok(writes[0][0].stages[0].tasks.every(t => t.priority === 'low' && t.dueDate === '2026-12-15'))
    assert.ok(tasks.every(t => t.priority === 'high'))
  })

  test('builds and executes a task due-date candidate by title', () => {
    const projects = projectsWithMeta()
    const action = parseAiActionProposal({
      type: 'task.update',
      target: { taskTitle: '新增手机电脑' },
      changes: { dueDate: '2026-12-15' },
    }, { today: TODAY })
    assert.equal(action.ok, true)
    const built = buildAiActionCandidate(projects, action.value, options())
    assert.equal(built.ok, true)
    assert.equal(built.value.kind, 'task')
    assert.equal(built.value.candidate.before.dueDate, '2026-12-01')
    assert.equal(built.value.candidate.after.dueDate, '2026-12-15')
    const executed = executeAiActionCandidate(built.value, projects, options())
    assert.equal(executed.ok, true)
    assert.equal(executed.value.projects[0].stages[0].tasks[0].dueDate, '2026-12-15')
  })

  test('user edits rebuild validation and the applied values', () => {
    const projects = projectsWithMeta()
    const action = parseAiActionProposal({
      type: 'task.update',
      target: { taskTitle: '新增手机电脑' },
      changes: { dueDate: '2026-12-15' },
    }, { today: TODAY })
    const built = buildAiActionCandidate(projects, action.value, options())
    assert.equal(built.ok, true)
    const edited = editAiActionCandidate(built.value, { title: '手机电脑（已改）', dueDate: '2026-12-20' }, projects, options({
      now: built.value.candidate.createdAt,
      operationId: built.value.candidate.operationId,
    }))
    assert.equal(edited.ok, true)
    assert.equal(edited.value.candidate.after.title, '手机电脑（已改）')
    assert.equal(edited.value.candidate.after.dueDate, '2026-12-20')
    const executed = executeAiActionCandidate(edited.value, projects, options())
    assert.equal(executed.ok, true)
    assert.equal(executed.value.projects[0].stages[0].tasks[0].title, '手机电脑（已改）')
    assert.equal(executed.value.projects[0].stages[0].tasks[0].dueDate, '2026-12-20')
    assert.equal(built.value.candidate.after.title, '新增手机电脑')
    assert.equal(projects[0].stages[0].tasks[0].dueDate, '2026-12-01')
  })

  test('check-in reminder survives preview edits and confirmation', () => {
    const projects = projectsWithMeta()
    const action = { type: 'checkin_task.update', target: { checkinTaskId: 'c1' }, changes: { reminderTime: '08:00' } }
    const parsed = parseAiActionProposal(action, { today: TODAY })
    const built = buildAiActionCandidate(projects, parsed.value, options())
    assert.equal(built.value.candidate.after.reminderEnabled, true)
    const edited = editAiActionCandidate(built.value, { reminderTime: '08:30' }, projects, options())
    const executed = executeAiActionCandidate(edited.value, projects, options())
    const task = getPlanMeta(executed.value.projects).checkinTasks[0]
    assert.equal(task.reminderTime, '08:30')
    assert.equal(task.reminderEnabled, true)
    assert.equal(task.title, '洗澡')
    for (const changes of [{ reminderTime: '24:00' }, { reminderEnabled: 'true' }]) {
      assert.equal(parseAiActionProposal({ ...action, changes }, { today: TODAY }).ok, false)
    }
  })

  test('creates a standing check-in without inventing start/end dates and never creates a task', () => {
    const projects = projectsWithMeta()
    const action = parseAiActionProposal({
      type: 'checkin_task.create',
      changes: { title: '洗澡' },
    }, { today: TODAY })
    assert.equal(action.ok, true)
    const built = buildAiActionCandidate(projects, action.value, options())
    assert.equal(built.ok, true)
    assert.equal(built.value.kind, 'checkin_task')
    assert.equal(built.value.candidate.after.startDate, '')
    assert.equal(built.value.candidate.after.endDate, '')
    const executed = executeAiActionCandidate(built.value, projects, options())
    assert.equal(executed.ok, true)
    const meta = getPlanMeta(executed.value.projects)
    assert.equal(meta.checkinTasks.some(task => task.title === '洗澡'), true)
    assert.equal(meta.checkinTasks.find(task => task.id === 'new-task').startDate, '')
    assert.equal(executed.value.projects[0].stages[0].tasks.length, 1)
  })

  test('important day preview, opt-in update, stale guard and confirmed deletion',()=>{
    const original=projectsWithMeta()
    const build=(projects,action)=>{
      const parsed=parseAiActionProposal(action,{today:TODAY})
      assert.equal(parsed.ok,true)
      return buildAiActionCandidate(projects,parsed.value,options())
    }
    const create={type:'important_day.create',changes:{title:'生日',date:TODAY,repeat:'yearly'}}
    assert.equal(parseAiActionProposal({...create,changes:{title:'生日',date:'2026-02-30'}}).ok,false)
    assert.equal(parseAiActionProposal({...create,changes:{...create.changes,pushEnabled:true}}).ok,false)
    const preview=build(original,create)
    assert.equal(preview.ok,true)
    assert.equal(preview.value.candidate.after.showOnHome,false)
    assert.equal(getPlanMeta(original).importantDays?.length??0,0)
    const created=executeAiActionCandidate(preview.value,original,options()).value.projects
    const target={dayTitle:'生日'}
    const update=build(created,{type:'important_day.update',target,changes:{showOnHome:true}})
    assert.equal(executeAiActionCandidate(update.value,original,options()).ok,false)
    const changed=executeAiActionCandidate(update.value,created,options()).value.projects
    assert.equal(getPlanMeta(changed).importantDays[0].showOnHome,true)
    const remove={type:'important_day.delete',target}
    const duplicate=structuredClone(changed)
    getPlanMeta(duplicate).importantDays.push({...getPlanMeta(changed).importantDays[0],id:'duplicate'})
    assert.equal(build(duplicate,remove).ok,false)
    const deletion=build(changed,remove)
    assert.equal(deletion.value.candidate.requiresSecondConfirm,true)
    const result=getPlanMeta(executeAiActionCandidate(deletion.value,changed,options()).value.projects)
    assert.equal(result.importantDays.length,0)
    assert.ok(result.tombstones.some(t=>t.kind==='importantDay'))
  })

  test('deleting a check-in removes every linked record, summary and tombstone in one update', () => {
    const projects = projectsWithMeta()
    const action = parseAiActionProposal({
      type: 'checkin_task.delete',
      target: { checkinTaskTitle: '洗澡' },
    }, { today: TODAY })
    assert.equal(action.ok, true)
    const built = buildAiActionCandidate(projects, action.value, options())
    assert.equal(built.ok, true)
    assert.equal(built.value.candidate.labels.recordCount, 2)
    assert.equal(built.value.candidate.requiresSecondConfirm, true)
    const executed = executeAiActionCandidate(built.value, projects, options())
    assert.equal(executed.ok, true)
    const meta = getPlanMeta(executed.value.projects)
    assert.equal(meta.checkinTasks.length, 0)
    assert.equal(meta.checkinRecords.length, 0)
    assert.equal((meta.checkinSummaries ?? []).length, 0)
    assert.deepEqual(meta.tombstones.map(item => item.kind).sort(), ['checkinRecord', 'checkinRecord', 'checkinTask'])
  })

  test('project create/update use the existing validation and stage structure', () => {
    const projects = projectsWithMeta()
    const create = parseAiActionProposal({
      type: 'project.create',
      changes: { title: '新项目', description: '说明', startDate: '2026-12-01', endDate: '2027-01-01' },
    }, { today: TODAY })
    const created = buildAiActionCandidate(projects, create.value, options())
    assert.equal(created.ok, true)
    const createResult = executeAiActionCandidate(created.value, projects, options())
    assert.equal(createResult.ok, true)
    const newProject = createResult.value.projects.find(item => item.id === 'new-project')
    assert.equal(newProject.stages.length, 1)
    assert.equal(newProject.stages[0].tasks.length, 0)

    const update = parseAiActionProposal({
      type: 'project.update',
      target: { projectTitle: '毕业设计' },
      changes: { title: '毕业设计（新版）', status: 'paused' },
    }, { today: TODAY })
    const updated = buildAiActionCandidate(projects, update.value, options())
    assert.equal(updated.ok, true)
    const updateResult = executeAiActionCandidate(updated.value, projects, options())
    assert.equal(updateResult.ok, true)
    assert.equal(updateResult.value.projects[0].title, '毕业设计（新版）')
    assert.equal(updateResult.value.projects[0].status, 'paused')
  })

  test('stale documents, duplicate operation ids and missing targets fail visibly', () => {
    const projects = projectsWithMeta()
    const action = parseAiActionProposal({
      type: 'checkin_task.update',
      target: { checkinTaskTitle: '洗澡' },
      changes: { title: '洗澡（晚）' },
    }, { today: TODAY })
    const built = buildAiActionCandidate(projects, action.value, options())
    assert.equal(built.ok, true)
    const changed = projects.map(item => item.id === 'p1' ? { ...item, title: '另一个项目' } : item)
    assert.equal(executeAiActionCandidate(built.value, changed, options()).ok, false)
    const missing = parseAiActionProposal({
      type: 'task.update',
      target: { taskTitle: '不存在' },
      changes: { title: 'x' },
    }, { today: TODAY })
    assert.equal(buildAiActionCandidate(projects, missing.value, options()).ok, false)

    const session = new AiActionSession()
    const candidate = buildAiActionCandidate(projects, action.value, options({ operationId: 'op-1' }))
    assert.equal(candidate.ok, true)
    let applied = 0
    const first = session.confirm(candidate.value, projects, options({
      operationId: 'op-1',
      apply: () => { applied += 1 },
    }))
    assert.equal(first.ok, true)
    const duplicate = session.confirm(candidate.value, projects, options({
      operationId: 'op-1',
      apply: () => { applied += 1 },
    }))
    assert.equal(duplicate.ok, false)
    assert.equal(duplicate.code, 'duplicate')
    assert.equal(applied, 1)
  })

  test('schedule.plan builds and executes a normal batch once', () => {
    const projects = scheduleProjects()
    const action = scheduleAction([block('s1', '2026-12-09T09:00', '2026-12-09T09:45'), block('s2', '2026-12-09T11:00', '2026-12-09T11:30')])
    assert.equal(action.ok, true)
    const built = buildAiActionCandidate(projects, action.value, options())
    assert.equal(built.ok, true)
    assert.equal(built.value.kind, 'schedule')
    assert.equal(built.value.candidate.blocks.length, 2)
    const executed = executeAiActionCandidate(built.value, projects, options())
    assert.equal(executed.ok, true)
    const tasks = executed.value.projects[0].stages[0].tasks
    assert.equal(tasks.find(task => task.id === 's1').plannedStart, '2026-12-09T09:00')
    assert.equal(tasks.find(task => task.id === 's2').plannedEnd, '2026-12-09T11:30')
    assert.equal(tasks.find(task => task.id === 's4').plannedStart, '2026-12-09T10:00')
  })

  test('schedule.plan supports multiple tasks and non-contiguous windows', () => {
    const projects = scheduleProjects()
    const action = scheduleAction([
      block('s1', '2026-12-09T09:00', '2026-12-09T09:45'),
      block('s2', '2026-12-09T14:00', '2026-12-09T15:00'),
    ], { windows: [{ start: '09:00', end: '10:00' }, { start: '14:00', end: '16:00' }] })
    assert.equal(action.ok, true)
    const built = buildAiActionCandidate(projects, action.value, options())
    assert.equal(built.ok, true)
    const executed = executeAiActionCandidate(built.value, projects, options())
    assert.equal(executed.ok, true)
    const tasks = executed.value.projects[0].stages[0].tasks
    assert.equal(tasks.find(task => task.id === 's1').plannedStart, '2026-12-09T09:00')
    assert.equal(tasks.find(task => task.id === 's2').plannedStart, '2026-12-09T14:00')
  })

  test('schedule.plan supports one task split across non-contiguous blocks', () => {
    const projects = scheduleProjects()
    const action = scheduleAction([
      block('s1', '2026-12-09T09:00', '2026-12-09T09:30'),
      block('s1', '2026-12-09T14:00', '2026-12-09T14:30'),
    ], { windows: [{ start: '09:00', end: '10:00' }, { start: '14:00', end: '16:00' }] })
    assert.equal(action.ok, true)
    const built = buildAiActionCandidate(projects, action.value, options())
    assert.equal(built.ok, true)
    const executed = executeAiActionCandidate(built.value, projects, options())
    assert.equal(executed.ok, true)
    const task = executed.value.projects[0].stages[0].tasks.find(item => item.id === 's1')
    assert.deepEqual(task.plannedSlots, [
      { start: '2026-12-09T09:00', end: '2026-12-09T09:30' },
      { start: '2026-12-09T14:00', end: '2026-12-09T14:30' },
    ])
    assert.equal(task.plannedStart, '2026-12-09T09:00')
    assert.equal(task.plannedEnd, '2026-12-09T09:30')
  })

  test('schedule.plan rejects overlapping blocks for the same task', () => {
    const projects = scheduleProjects()
    const action = scheduleAction([
      block('s1', '2026-12-09T09:00', '2026-12-09T10:00'),
      block('s1', '2026-12-09T09:30', '2026-12-09T10:30'),
    ], { windows: [{ start: '09:00', end: '11:00' }] })
    const built = buildAiActionCandidate(projects, action.value, options())
    assert.equal(built.ok, false)
    assert.match(built.error, /不能重叠/)
  })

  test('schedule.plan explicit append preserves existing slots and rechecks collisions', () => {
    const projects = scheduleProjects()
    const action = scheduleAction([block('s4','2026-12-09T09:00','2026-12-09T09:30')], {append:true})
    assert.equal(action.ok,true)
    const built = buildAiActionCandidate(projects,action.value,options())
    assert.equal(built.ok,true)
    const result = executeAiActionCandidate(built.value,projects,options())
    assert.equal(result.ok,true)
    assert.deepEqual(result.value.projects[0].stages[0].tasks.find(t=>t.id==='s4').plannedSlots.map(s=>s.start),['2026-12-09T10:00','2026-12-09T09:00'])
    const overlap = scheduleAction([block('s4','2026-12-09T10:15','2026-12-09T10:30')], {append:true})
    assert.equal(buildAiActionCandidate(projects,overlap.value,options()).ok,false)
    assert.equal(scheduleAction(action.value.changes.blocks,{append:'true'}).ok,false)
  })

  test('schedule.plan rejects every invalid batch before writing', () => {
    const cases = [
      ['missing', [block('missing', '2026-12-09T09:00', '2026-12-09T09:30')]],
      ['done', [block('s3', '2026-12-09T09:00', '2026-12-09T09:30')]],
      ['scheduled', [block('s4', '2026-12-09T09:00', '2026-12-09T09:30')]],
      ['outside', [block('s1', '2026-12-09T08:00', '2026-12-09T09:00')]],
      ['order', [block('s1', '2026-12-09T10:00', '2026-12-09T09:00')]],
      ['batch overlap', [block('s1', '2026-12-09T09:00', '2026-12-09T10:00'), block('s2', '2026-12-09T09:30', '2026-12-09T10:30')]],
      ['existing conflict', [block('s2', '2026-12-09T10:30', '2026-12-09T11:00')]],
      ['wrong date', [block('s1', '2026-12-10T09:00', '2026-12-10T09:30')]],
    ]
    for (const [label, blocks] of cases) {
      const projects = scheduleProjects()
      const snapshot = JSON.stringify(projects)
      const action = scheduleAction(blocks)
      const built = action.ok ? buildAiActionCandidate(projects, action.value, options()) : action
      assert.equal(built.ok, false, label)
      assert.equal(JSON.stringify(projects), snapshot, `${label} mutated input`)
    }
  })

  test('schedule.plan protocol enforces shape, window and block limits', () => {
    assert.equal(scheduleAction([block('s1', '2026-12-09T09:00', '2026-12-09T09:30')], { availableStart: '8:00' }).ok, false)
    assert.equal(scheduleAction([block('s1', '2026-12-09T09:00', '2026-12-09T09:30')], { date: '2026-13-01' }).ok, false)
    assert.equal(parseAiActionProposal({
      type: 'schedule.plan',
      changes: {
        date: '2026-12-09', availableStart: '09:00', availableEnd: '12:00',
        blocks: [{ ...block('s1', '2026-12-09T09:00', '2026-12-09T09:30'), title: '越权' }],
      },
    }, { today: TODAY }).ok, false)
    assert.equal(parseAiActionProposal({
      type: 'schedule.plan',
      changes: {
        date: '2026-12-09', availableStart: '09:00', availableEnd: '12:00',
        blocks: Array.from({ length: 21 }, () => block('s1', '2026-12-09T09:00', '2026-12-09T09:30')),
      },
    }, { today: TODAY }).ok, false)
  })

  test('manual schedule conflict rule includes the target task own slots unless ignored', () => {
    const projects = scheduleProjects()
    assert.match(
      findScheduleConflict(projects, { id: 's1' }, '2026-12-09T10:30', '2026-12-09T11:30'),
      /与「任务-s4」时间冲突/,
    )
    const s4Slot = { start: '2026-12-09T10:00', end: '2026-12-09T11:00' }
    assert.match(
      findScheduleConflict(projects, { id: 's4' }, '2026-12-09T10:30', '2026-12-09T11:30'),
      /与「任务-s4」时间冲突/,
    )
    assert.equal(findScheduleConflict(projects, { id: 's4' }, '2026-12-09T10:30', '2026-12-09T11:30', s4Slot), null)
  })

  test('schedule continuation detects stale documents and duplicate confirmation', () => {
    const projects = scheduleProjects()
    const action = scheduleAction([block('s1', '2026-12-09T09:00', '2026-12-09T09:30')])
    const built = buildAiActionCandidate(projects, action.value, options({ operationId: 'schedule-op-1' }))
    assert.equal(built.ok, true)
    const changed = projects.map(project => ({ ...project, title: '已变化' }))
    assert.equal(executeAiActionCandidate(built.value, changed, options()).code, 'stale')

    const session = new AiActionSession()
    let applies = 0
    const first = session.confirm(built.value, projects, options({
      operationId: 'schedule-op-1',
      apply: () => { applies += 1 },
    }))
    assert.equal(first.ok, true)
    const duplicate = session.confirm(built.value, projects, options({
      operationId: 'schedule-op-1',
      apply: () => { applies += 1 },
    }))
    assert.equal(duplicate.ok, false)
    assert.equal(duplicate.code, 'duplicate')
    assert.equal(applies, 1)
  })

  function planChanges(overrides = {}) {
    return {
      title: '考研复习计划',
      startDate: '2026-12-15',
      endDate: '2027-03-01',
      stages: [
        {
          title: '基础阶段',
          tasks: [
            {
              title: '数学基础', dueDate: '2026-12-31', priority: 'high', estimatedHours: 20,
              subtasks: [{ title: '高数', subtasks: [{ title: '极限', subtasks: [{ title: '极限习题' }] }] }],
            },
            { title: '英语单词', dueDate: '2026-12-30', priority: 'medium', estimatedHours: 10 },
          ],
        },
        {
          title: '强化阶段',
          tasks: [{ title: '真题训练', dueDate: '2027-02-20', priority: 'high', estimatedHours: 30, subtasks: [{ title: '数学真题' }] }],
        },
      ],
      ...overrides,
    }
  }

  function planAction(overrides = {}) {
    return parseAiActionProposal({
      type: 'plan.create',
      target: {},
      changes: planChanges(overrides),
    }, { today: TODAY })
  }

  function planIds() {
    let next = 0
    return () => `plan-id-${++next}`
  }

  function allPlanIds(project) {
    const ids = [project.id]
    const walk = nodes => nodes.forEach(node => { ids.push(node.id); walk(node.children ?? []) })
    for (const stage of project.stages) {
      ids.push(stage.id)
      for (const task of stage.tasks) { ids.push(task.id); walk(task.subtasks) }
    }
    return ids
  }

  test('plan.create protocol validates tree shape, dates and quantity limits', () => {
    const valid = planAction()
    assert.equal(valid.ok, true)
    assert.equal(valid.value.changes.stages.length, 2)
    assert.equal(valid.value.changes.stages[0].tasks[0].subtasks[0].subtasks[0].subtasks[0].title, '极限习题')

    const cases = [
      ['unknown top field', { title: '计划', stages: planChanges().stages, startDate: '2026-12-15', endDate: '2027-03-01', owner: 'x' }],
      ['missing title', { startDate: '2026-12-15', endDate: '2027-03-01', stages: planChanges().stages }],
      ['missing start', { title: '计划', endDate: '2027-03-01', stages: planChanges().stages }],
      ['reversed dates', { title: '计划', startDate: '2027-03-01', endDate: '2026-12-15', stages: planChanges().stages }],
      ['no stages', { title: '计划', startDate: '2026-12-15', endDate: '2027-03-01', stages: [] }],
      ['nine stages', {
        title: '计划', startDate: '2026-12-15', endDate: '2027-03-01',
        stages: Array.from({ length: 9 }, (_, index) => ({ title: `阶段${index}`, tasks: [{ title: '任务' }] })),
      }],
      ['thirty-one tasks', {
        title: '计划', startDate: '2026-12-15', endDate: '2027-03-01',
        stages: [{ title: '阶段', tasks: Array.from({ length: 31 }, (_, index) => ({ title: `任务${index}` })) }],
      }],
      ['sixty-one tasks', {
        title: '计划', startDate: '2026-12-15', endDate: '2027-03-01',
        stages: Array.from({ length: 3 }, (_, index) => ({
          title: `阶段${index}`, tasks: Array.from({ length: 21 }, (_, taskIndex) => ({ title: `任务${taskIndex}` })),
        })),
      }],
      ['four subtask levels', {
        title: '计划', startDate: '2026-12-15', endDate: '2027-03-01',
        stages: [{ title: '阶段', tasks: [{ title: '任务', subtasks: [{ title: '一级', subtasks: [{ title: '二级', subtasks: [{ title: '三级', subtasks: [{ title: '四级' }] }] }] }] }] }],
      }],
      ['too many subtasks', {
        title: '计划', startDate: '2026-12-15', endDate: '2027-03-01',
        stages: [{
          title: '阶段',
          tasks: [{
            title: '任务',
            subtasks: Array.from({ length: 20 }, (_, index) => ({
              title: `子任务${index}`, subtasks: Array.from({ length: 6 }, (_, child) => ({ title: `下级${child}` })),
            })),
          }],
        }],
      }],
      ['due date before start', {
        title: '计划', startDate: '2026-12-15', endDate: '2027-03-01',
        stages: [{ title: '阶段', tasks: [{ title: '任务', dueDate: '2026-12-01' }] }],
      }],
      ['due date after end', {
        title: '计划', startDate: '2026-12-15', endDate: '2027-03-01',
        stages: [{ title: '阶段', tasks: [{ title: '任务', dueDate: '2027-04-01' }] }],
      }],
      ['invalid hours', {
        title: '计划', startDate: '2026-12-15', endDate: '2027-03-01',
        stages: [{ title: '阶段', tasks: [{ title: '任务', estimatedHours: 1001 }] }],
      }],
      ['unknown task field', {
        title: '计划', startDate: '2026-12-15', endDate: '2027-03-01',
        stages: [{ title: '阶段', tasks: [{ title: '任务', projectId: 'p1' }] }],
      }],
    ]
    for (const [label, changes] of cases) {
      const parsed = parseAiActionProposal({ type: 'plan.create', target: {}, changes }, { today: TODAY })
      assert.equal(parsed.ok, false, label)
    }
    assert.equal(planAction({ endDate: '' }).ok, true)
  })

  test('plan.create builds and executes one complete project tree', () => {
    const projects = projectsWithMeta()
    const snapshot = JSON.stringify(projects)
    const action = planAction()
    assert.equal(action.ok, true)
    const built = buildAiActionCandidate(projects, action.value, options({ operationId: 'plan-op-1' }))
    assert.equal(built.ok, true)
    assert.equal(built.value.kind, 'plan')
    assert.deepEqual(built.value.candidate.summary, { stages: 2, tasks: 3, subtasks: 4 })
    assert.equal(JSON.stringify(projects), snapshot)

    const executed = executeAiActionCandidate(built.value, projects, options({ idFactory: planIds() }))
    assert.equal(executed.ok, true)
    assert.equal(JSON.stringify(projects), snapshot, 'execution mutated the input document')
    assert.equal(executed.value.projects.length, projects.length + 1)
    assert.equal(executed.value.projects[0].id, executed.value.resultId)
    const created = executed.value.projects[0]
    assert.equal(created.title, '考研复习计划')
    assert.equal(created.startDate, '2026-12-15')
    assert.equal(created.endDate, '2027-03-01')
    assert.equal(created.stages.length, 2)
    const math = created.stages[0].tasks[0]
    assert.equal(math.title, '数学基础')
    assert.equal(math.status, 'todo')
    assert.equal(math.startDate, '2026-12-15')
    assert.equal(math.dueDate, '2026-12-31')
    assert.equal(math.priority, 'high')
    assert.equal(math.estimatedHours, 20)
    assert.equal(math.subtasks[0].title, '高数')
    assert.equal(math.subtasks[0].children[0].title, '极限')
    assert.equal(math.subtasks[0].children[0].children[0].title, '极限习题')
    const ids = allPlanIds(created)
    assert.equal(new Set(ids).size, ids.length, 'generated IDs must be unique')
    assert.equal(executed.value.projects[1].id, 'p1')
  })

  test('plan check-in is opt-in and follows the confirmed date range', () => {
    const projects = projectsWithMeta()
    const before = getPlanMeta(projects).checkinTasks.length
    const built = buildAiActionCandidate(projects, planAction().value, options()).value
    for (const checkin of [undefined, 'weekdays', 'daily']) {
      const candidate = { ...built, candidate: { ...built.candidate, checkin } }
      const result = executeAiActionCandidate(candidate, projects, options({ idFactory: planIds() }))
      const tasks = getPlanMeta(result.value.projects).checkinTasks
      assert.equal(tasks.length, before + (checkin ? 1 : 0))
      if (checkin) {
        assert.equal(tasks[0].title, candidate.candidate.plan.title)
        assert.equal(tasks[0].endDate, candidate.candidate.plan.endDate)
        assert.equal(!!tasks[0].weekdaysOnly, checkin === 'weekdays')
      }
      assert.equal(getPlanMeta(projects).checkinTasks.length, before)
    }
  })

  test('plan.create edits rebuild validation and apply the edited tree', () => {
    const projects = projectsWithMeta()
    const built = buildAiActionCandidate(projects, planAction().value, options({ operationId: 'plan-op-edit' }))
    assert.equal(built.ok, true)
    const plan = JSON.parse(JSON.stringify(built.value.candidate.plan))
    plan.title = '考研复习计划（已调整）'
    plan.startDate = '2026-12-16'
    plan.endDate = '2027-03-10'
    plan.stages[0].title = '基础阶段（已调整）'
    plan.stages[0].tasks[0].title = '数学基础（已调整）'
    plan.stages[0].tasks[0].dueDate = '2027-01-05'
    plan.stages[0].tasks[0].priority = 'low'
    plan.stages[0].tasks[0].estimatedHours = 42
    plan.stages[0].tasks[0].subtasks[0].title = '高等数学'
    plan.stages[0].tasks[0].subtasks[0].subtasks[0].subtasks[0].title = '极限习题（已调整）'

    const edited = editAiActionCandidate(built.value, { plan }, projects, options({
      now: built.value.candidate.createdAt,
      operationId: built.value.candidate.operationId,
    }))
    assert.equal(edited.ok, true)
    const executed = executeAiActionCandidate(edited.value, projects, options({ idFactory: planIds() }))
    assert.equal(executed.ok, true)
    const created = executed.value.projects[0]
    assert.equal(created.title, '考研复习计划（已调整）')
    assert.equal(created.stages[0].title, '基础阶段（已调整）')
    assert.equal(created.stages[0].tasks[0].title, '数学基础（已调整）')
    assert.equal(created.stages[0].tasks[0].dueDate, '2027-01-05')
    assert.equal(created.stages[0].tasks[0].priority, 'low')
    assert.equal(created.stages[0].tasks[0].estimatedHours, 42)
    assert.equal(created.stages[0].tasks[0].subtasks[0].title, '高等数学')
    assert.equal(created.stages[0].tasks[0].subtasks[0].children[0].children[0].title, '极限习题（已调整）')
    assert.equal(built.value.candidate.plan.title, '考研复习计划')

    const invalid = editAiActionCandidate(built.value, {
      plan: { ...plan, startDate: '2027-04-01', endDate: '2027-03-01' },
    }, projects, options({ now: built.value.candidate.createdAt, operationId: built.value.candidate.operationId }))
    assert.equal(invalid.ok, false)
  })

  test('plan.create rejects every invalid tree before generating or writing anything', () => {
    const base = planChanges()
    const invalidPlans = [
      { ...base, startDate: '2026-13-01' },
      { ...base, startDate: '2027-03-01', endDate: '2026-12-15' },
      { ...base, stages: [] },
      {
        ...base,
        stages: [{ title: '阶段', tasks: [{ title: '任务', dueDate: '2026-12-01' }] }],
      },
      {
        ...base,
        stages: [{ title: '阶段', tasks: [{ title: '任务', subtasks: [{ title: '一', subtasks: [{ title: '二', subtasks: [{ title: '三', subtasks: [{ title: '四' }] }] }] }] }] }],
      },
      {
        ...base,
        stages: [{ title: '阶段', tasks: Array.from({ length: 31 }, (_, index) => ({ title: `任务${index}` })) }],
      },
    ]
    const projects = projectsWithMeta()
    const snapshot = JSON.stringify(projects)
    for (const plan of invalidPlans) {
      const built = buildPlanProject(plan, { idFactory: planIds(), existingIds: new Set(['p1', 's1', 't1']) })
      assert.equal(built.ok, false)
      assert.equal(JSON.stringify(projects), snapshot)
    }
  })

  test('plan.create detects stale documents and duplicate confirmation', () => {
    const projects = projectsWithMeta()
    const built = buildAiActionCandidate(projects, planAction().value, options({ operationId: 'plan-op-2' }))
    assert.equal(built.ok, true)
    const changed = projects.map(project => project.id === 'p1' ? { ...project, title: '已变化' } : project)
    const stale = executeAiActionCandidate(built.value, changed, options({ idFactory: planIds() }))
    assert.equal(stale.ok, false)
    assert.equal(stale.code, 'stale')

    const session = new AiActionSession()
    let applies = 0
    const first = session.confirm(built.value, projects, options({
      idFactory: planIds(),
      apply: () => { applies += 1 },
    }))
    assert.equal(first.ok, true)
    const duplicate = session.confirm(built.value, projects, options({
      idFactory: planIds(),
      apply: () => { applies += 1 },
    }))
    assert.equal(duplicate.ok, false)
    assert.equal(duplicate.code, 'duplicate')
    assert.equal(applies, 1)
  })

  for (const [name, fn] of tests) {
    await fn()
    console.log(`PASS ${name}`)
  }
  console.log(`ALL ${tests.length} AI ACTION TESTS PASSED`)
} finally {
  rmSync(outDir, { recursive: true, force: true })
}
