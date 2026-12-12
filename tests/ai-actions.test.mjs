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
  const { buildAiActionCandidate, editAiActionCandidate, executeAiActionCandidate } = require(path.join(outDir, 'src', 'lib', 'ai', 'actions', 'candidate.js'))
  const { AiActionSession } = require(path.join(outDir, 'src', 'lib', 'ai', 'actions', 'session.js'))
  const { getPlanMeta, upsertPlanMeta, defaultPlanMeta } = require(path.join(outDir, 'src', 'lib', 'meta.js'))
  const { findScheduleConflict } = require(path.join(outDir, 'src', 'lib', 'schedulePlan.js'))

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

  test('manual schedule conflict rule is shared and ignores the target task', () => {
    const projects = scheduleProjects()
    assert.match(
      findScheduleConflict(projects, { id: 's1' }, '2026-12-09T10:30', '2026-12-09T11:30'),
      /与「任务-s4」时间冲突/,
    )
    assert.equal(findScheduleConflict(projects, { id: 's4' }, '2026-12-09T10:30', '2026-12-09T11:30'), null)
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

  for (const [name, fn] of tests) {
    await fn()
    console.log(`PASS ${name}`)
  }
  console.log(`ALL ${tests.length} AI ACTION TESTS PASSED`)
} finally {
  rmSync(outDir, { recursive: true, force: true })
}
