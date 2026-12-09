import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = mkdtempSync(path.join(root, 'node_modules', '.tmp', 'planflow-ai-write-'))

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
    path.join(root, 'src', 'lib', 'taskWrites.ts'),
    path.join(root, 'src', 'lib', 'ai', 'writeProtocol.ts'),
    path.join(root, 'src', 'lib', 'ai', 'writeOperations.ts'),
    path.join(root, 'src', 'lib', 'ai', 'writeSession.ts'),
    '--outDir', outDir,
    '--rootDir', root,
    '--module', 'commonjs',
    '--moduleResolution', 'node',
    '--target', 'es2022',
    '--skipLibCheck',
    '--esModuleInterop',
  ], { cwd: root, stdio: 'inherit' })

  const require = createRequire(import.meta.url)
  const {
    buildWriteCandidate,
    executeWriteCandidate,
    fingerprintProjects,
    validateWriteCandidate,
  } = require(path.join(outDir, 'src', 'lib', 'ai', 'writeOperations.js'))
  const { AiWriteSession } = require(path.join(outDir, 'src', 'lib', 'ai', 'writeSession.js'))
  const { parseAiWriteProposal } = require(path.join(outDir, 'src', 'lib', 'ai', 'writeProtocol.js'))

  const NOW = '2026-12-09T10:00:00.000Z'
  const TODAY = '2026-12-09'
  const WRITE = new Set(['plan:write'])
  const READ_ONLY = new Set(['plan:read'])

  const task = (id, extra = {}) => ({
    id,
    title: `任务-${id}`,
    description: '描述',
    status: 'todo',
    priority: 'medium',
    startDate: '2026-12-01',
    dueDate: '2026-12-10',
    estimatedHours: 2,
    completionCriteria: '',
    steps: [],
    cautions: [],
    subtasks: [],
    notes: [],
    resources: [],
    actualHours: 1,
    ...extra,
  })

  const project = (id, extra = {}, tasks = [task('t1', {
    status: 'doing',
    title: '旧标题',
    subtasks: [{ id: 's1', title: '子任务', done: false }, { id: 's2', title: '已完成子任务', done: true }],
  }), task('t2', { status: 'done', completedAt: '2026-12-05' })]) => ({
    id,
    title: `项目-${id}`,
    description: '',
    category: '工作',
    color: '#6d75df',
    priority: 'medium',
    status: 'active',
    startDate: '2026-12-01',
    endDate: '2026-12-31',
    stages: [{
      id: `${id}-s1`,
      title: '阶段一',
      description: '',
      startDate: '2026-12-01',
      endDate: '2026-12-31',
      tasks,
    }],
    ...extra,
  })

  const metaProject = () => ({
    id: '__planflow_meta__',
    title: '系统',
    description: '',
    category: '系统',
    color: '#000000',
    priority: 'low',
    status: 'archived',
    startDate: '',
    endDate: '',
    stages: [],
    isSystem: true,
    planflowMeta: {
      schemaVersion: 1,
      reviews: [],
      timeEntries: [{
        id: 'e1', taskId: 't2', projectId: 'p1', stageId: 'p1-s1',
        startedAt: '2026-12-05T10:00:00.000Z', endedAt: '2026-12-05T11:00:00.000Z', seconds: 3600,
        taskTitle: '旧任务', projectTitle: '旧项目', stageTitle: '旧阶段',
      }],
      focusSessions: [{
        id: 'f1', taskId: 't2', projectId: 'p1', stageId: 'p1-s1', mode: 'focus',
        startedAt: '2026-12-05T11:00:00.000Z', endedAt: '2026-12-05T11:30:00.000Z',
        minutes: 30, seconds: 1800, completed: true,
        taskTitle: '旧任务', projectTitle: '旧项目', stageTitle: '旧阶段',
      }],
      activeTimer: {
        taskId: 't2', projectId: 'p1', stageId: 'p1-s1', startedAt: '2026-12-09T09:00:00.000Z',
        accumulatedSeconds: 0, runningSince: '2026-12-09T09:00:00.000Z', deviceId: 'd1',
      },
      activePomodoro: {
        mode: 'focus', taskId: 't2', startedAt: '2026-12-09T09:00:00.000Z', endsAt: null,
        remainingSeconds: 600, deviceId: 'd1',
      },
      pomodoroSettings: { focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15, longBreakEvery: 4 },
      checkinTasks: [],
      checkinRecords: [],
      tombstones: [],
      hourlySummaries: [],
      checkinSummaries: [],
      overdueMarks: [],
    },
  })

  const buildProjects = () => [project('p1'), metaProject()]
  const deepFreeze = value => {
    if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value
    Object.freeze(value)
    for (const child of Object.values(value)) deepFreeze(child)
    return value
  }
  const clone = value => JSON.parse(JSON.stringify(value))
  const options = (extra = {}) => ({ permissions: WRITE, now: NOW, today: TODAY, operationId: 'op-test', ...extra })
  const build = (proposal, projects = buildProjects(), extra = {}) => buildWriteCandidate(projects, proposal, options(extra))
  const createProposal = { type: 'create_task', projectId: 'p1', stageId: 'p1-s1', title: '新任务', priority: 'high', dueDate: '2026-12-20' }
  const updateProposal = { type: 'update_task', projectId: 'p1', stageId: 'p1-s1', taskId: 't1', title: '新标题', status: 'done' }
  const deleteProposal = { type: 'delete_task', projectId: 'p1', stageId: 'p1-s1', taskId: 't2' }

  const tests = []
  const test = (name, fn) => tests.push([name, fn])

  test('write permission is explicit and never granted by read-only contexts', () => {
    assert.equal(build(createProposal, buildProjects(), { permissions: READ_ONLY }).code, 'permission_denied')
    assert.equal(build(createProposal, buildProjects(), { permissions: new Set() }).code, 'permission_denied')
    const candidate = build(createProposal).value
    assert.equal(validateWriteCandidate(candidate, buildProjects(), { permissions: READ_ONLY, now: NOW }).code, 'permission_denied')
    assert.equal(executeWriteCandidate(candidate, buildProjects(), { permissions: READ_ONLY, now: NOW }).code, 'permission_denied')
  })

  test('create candidate has operationId, defaults, before/after and fingerprints', () => {
    const result = build(createProposal)
    assert.equal(result.ok, true)
    const candidate = result.value
    assert.equal(candidate.operationId, 'op-test')
    assert.equal(candidate.type, 'create_task')
    assert.deepEqual(candidate.target, { projectId: 'p1', stageId: 'p1-s1' })
    assert.equal(candidate.before, null)
    assert.deepEqual(candidate.after, {
      title: '新任务',
      startDate: TODAY,
      dueDate: '2026-12-20',
      priority: 'high',
      status: 'todo',
    })
    assert.equal(candidate.expectedTaskFingerprint, null)
    assert.equal(candidate.expectedDocumentFingerprint, fingerprintProjects(buildProjects()))
    assert.equal(Date.parse(candidate.expiresAt) - Date.parse(candidate.createdAt), 10 * 60_000)
    assert.equal(candidate.requiresSecondConfirm, false)
    assert.equal(candidate.labels.projectTitle, '项目-p1')
  })

  test('operation ids are client-generated and model-supplied ids are rejected', () => {
    const first = build(createProposal, buildProjects(), { operationId: undefined }).value
    const second = build(createProposal, buildProjects(), { operationId: undefined }).value
    assert.notEqual(first.operationId, second.operationId)
    assert.equal(build({ ...createProposal, operationId: 'model-id' }).code, 'invalid_proposal')
  })

  test('update candidate keeps before/after snapshots and rejects no-ops', () => {
    const result = build(updateProposal)
    assert.equal(result.ok, true)
    const candidate = result.value
    assert.equal(candidate.before.title, '旧标题')
    assert.equal(candidate.after.title, '新标题')
    assert.equal(candidate.after.status, 'done')
    assert.equal(candidate.requiresSecondConfirm, false)
    assert.equal(build({ ...updateProposal, title: '旧标题', status: 'doing' }).code, 'no_changes')
  })

  test('delete candidate requires a second confirmation and a full before snapshot', () => {
    const candidate = build(deleteProposal).value
    assert.equal(candidate.before.taskId, 't2')
    assert.equal(candidate.after, null)
    assert.equal(candidate.requiresSecondConfirm, true)
    assert.ok(candidate.expectedTaskFingerprint)
  })

  test('proposal shape rejects unknown fields, missing targets and field abuse', () => {
    const cases = [
      [{ ...createProposal, description: '越权' }, 'extra field'],
      [{ ...createProposal, type: 'delete_project' }, 'unknown type'],
      [{ ...createProposal, projectId: undefined }, 'missing project'],
      [{ ...createProposal, stageId: '' }, 'missing stage'],
      [{ ...createProposal, taskId: 't1' }, 'create with task id'],
      [{ ...createProposal, title: ' ' }, 'empty title'],
      [{ ...createProposal, title: 'a'.repeat(201) }, 'long title'],
      [{ ...createProposal, dueDate: '2026-13-01' }, 'bad date'],
      [{ ...createProposal, startDate: '2026-12-20', dueDate: '2026-12-10' }, 'date order'],
      [{ ...createProposal, status: 'archived' }, 'bad status'],
      [{ ...createProposal, priority: 'urgent' }, 'bad priority'],
      [{ ...updateProposal, title: undefined, status: undefined }, 'empty update'],
      [{ ...deleteProposal, title: 'x' }, 'delete with fields'],
      [{ ...deleteProposal, taskId: undefined }, 'delete without task'],
      [[], 'array'],
      ['text', 'string'],
    ]
    for (const [proposal, label] of cases) {
      const result = build(proposal)
      assert.equal(result.ok, false, label)
      assert.equal(result.code, 'invalid_proposal', `${label}: ${JSON.stringify(result)}`)
    }
    assert.equal(parseAiWriteProposal(createProposal).ok, true)
  })

  test('targets must exist and locked projects are rejected', () => {
    assert.equal(build({ ...createProposal, projectId: 'missing' }).code, 'not_found')
    assert.equal(build({ ...createProposal, stageId: 'missing' }).code, 'not_found')
    assert.equal(build({ ...updateProposal, taskId: 'missing' }).code, 'not_found')
    const archived = [project('p1', { status: 'archived' }), metaProject()]
    assert.equal(build(createProposal, archived).code, 'project_locked')
    const template = [project('p1', { isTemplate: true }), metaProject()]
    assert.equal(build(createProposal, template).code, 'project_locked')
  })

  test('document and task fingerprints invalidate stale candidates', () => {
    const projects = buildProjects()
    const candidate = build(createProposal, projects).value
    const changedProject = clone(projects)
    changedProject[0].stages[0].tasks[0].title = '并行修改'
    assert.equal(validateWriteCandidate(candidate, changedProject, { permissions: WRITE, now: NOW }).code, 'stale')

    const updateCandidate = build(updateProposal, projects).value
    const taskChanged = clone(projects)
    taskChanged[0].stages[0].tasks[0].notes.push({ id: 'n', date: TODAY, content: '并发记录' })
    const patchedCandidate = { ...updateCandidate, expectedDocumentFingerprint: fingerprintProjects(taskChanged) }
    assert.equal(validateWriteCandidate(patchedCandidate, taskChanged, { permissions: WRITE, now: NOW }).code, 'stale')

    const metaChanged = clone(projects)
    metaChanged[1].planflowMeta.reviews.push({ id: 'r', weekStart: '2026-12-07', done: '', unfinished: '', reasons: '', next: '', createdAt: NOW })
    assert.equal(validateWriteCandidate(candidate, metaChanged, { permissions: WRITE, now: NOW }).code, 'stale')
  })

  test('expired candidates are rejected before any apply', () => {
    const candidate = build(createProposal).value
    const late = new Date(Date.parse(NOW) + 10 * 60_000 + 1).toISOString()
    assert.equal(validateWriteCandidate(candidate, buildProjects(), { permissions: WRITE, now: late }).code, 'expired')
  })

  test('execute creates a task through the shared document helpers', () => {
    const candidate = build(createProposal).value
    const result = executeWriteCandidate(candidate, buildProjects(), {
      permissions: WRITE,
      now: NOW,
      newTaskId: 'ai-new-task',
    })
    assert.equal(result.ok, true)
    const next = result.value.projects
    const tasks = next[0].stages[0].tasks
    assert.equal(tasks.length, 3)
    const created = tasks.find(item => item.id === 'ai-new-task')
    assert.ok(created)
    assert.equal(created.title, '新任务')
    assert.equal(created.startDate, TODAY)
    assert.equal(created.dueDate, '2026-12-20')
    assert.equal(created.priority, 'high')
    assert.equal(created.status, 'todo')
    assert.equal(created.estimatedHours, 2)
    assert.deepEqual(created.subtasks, [])
  })

  test('execute update preserves unrelated fields and applies status cascades', () => {
    const candidate = build(updateProposal).value
    const result = executeWriteCandidate(candidate, buildProjects(), { permissions: WRITE, now: NOW })
    assert.equal(result.ok, true)
    const task = result.value.projects[0].stages[0].tasks.find(item => item.id === 't1')
    assert.equal(task.title, '新标题')
    assert.equal(task.status, 'done')
    assert.equal(task.actualHours, 1)
    assert.equal(task.description, '描述')
    assert.ok(task.subtasks.every(item => item.done))
    assert.equal(typeof task.completedAt, 'string')
    assert.equal(task.completedAt.length, 10)
  })

  test('execute delete reuses the shared cleanup semantics', () => {
    const candidate = build(deleteProposal).value
    const result = executeWriteCandidate(candidate, buildProjects(), { permissions: WRITE, now: NOW })
    assert.equal(result.ok, true)
    const next = result.value.projects
    assert.ok(!next[0].stages[0].tasks.some(item => item.id === 't2'))
    const meta = next[1].planflowMeta
    assert.equal(meta.activeTimer, null)
    assert.equal(meta.activePomodoro, null)
    assert.equal(meta.timeEntries[0].taskTitle, '任务-t2')
    assert.equal(meta.timeEntries[0].projectTitle, '项目-p1')
    assert.equal(meta.timeEntries[0].stageTitle, '阶段一')
    assert.equal(meta.focusSessions[0].taskId, undefined)
    assert.equal(meta.focusSessions[0].taskTitle, '任务-t2')
    assert.deepEqual(meta.tombstones, [])
  })

  test('session prevents duplicates and does not mark failed applies', () => {
    const session = new AiWriteSession()
    const candidate = build(createProposal).value
    let calls = 0
    const first = session.confirm(candidate, buildProjects(), {
      permissions: WRITE,
      now: NOW,
      newTaskId: 'ai-1',
      apply: () => { calls += 1 },
    })
    assert.equal(first.ok, true)
    assert.equal(first.value.status, 'applied')
    assert.equal(calls, 1)
    assert.equal(session.hasApplied(candidate.operationId), true)
    const duplicate = session.confirm(candidate, buildProjects(), {
      permissions: WRITE,
      now: NOW,
      apply: () => { calls += 1 },
    })
    assert.equal(duplicate.code, 'duplicate')
    assert.equal(calls, 1)

    const failing = new AiWriteSession()
    const other = build(updateProposal).value
    const failed = failing.confirm(other, buildProjects(), {
      permissions: WRITE,
      now: NOW,
      apply: () => { throw new Error('sync failed') },
    })
    assert.equal(failed.code, 'apply_failed')
    assert.equal(failing.hasApplied(other.operationId), false)

    const rejected = failing.confirm(other, buildProjects(), {
      permissions: WRITE,
      now: NOW,
      apply: () => ({ ok: false, error: 'offline' }),
    })
    assert.equal(rejected.code, 'apply_failed')
    assert.equal(rejected.error, 'offline')
    assert.equal(failing.hasApplied(other.operationId), false)
  })

  test('cancelling a candidate never changes data or marks it applied', () => {
    const session = new AiWriteSession()
    const projects = buildProjects()
    const candidate = build(deleteProposal, projects).value
    assert.equal(session.hasApplied(candidate.operationId), false)
    assert.deepEqual(projects, buildProjects())
  })

  test('execution never mutates a deep-frozen document', () => {
    const projects = deepFreeze(buildProjects())
    const snapshot = JSON.stringify(projects)
    const create = executeWriteCandidate(build(createProposal).value, projects, { permissions: WRITE, now: NOW, newTaskId: 'ai-freeze' })
    assert.equal(create.ok, true)
    const update = executeWriteCandidate(build(updateProposal).value, projects, { permissions: WRITE, now: NOW })
    assert.equal(update.ok, true)
    const remove = executeWriteCandidate(build(deleteProposal).value, projects, { permissions: WRITE, now: NOW })
    assert.equal(remove.ok, true)
    assert.equal(JSON.stringify(projects), snapshot)
  })

  let failed = 0
  for (const [name, fn] of tests) {
    try {
      await fn()
      console.log(`PASS ${name}`)
    } catch (error) {
      failed += 1
      console.error(`FAIL ${name}`)
      console.error(error)
    }
  }
  if (failed > 0) {
    console.error(`${failed} test(s) failed`)
    process.exitCode = 1
  } else {
    console.log(`ALL ${tests.length} AI WRITE OPERATION TESTS PASSED`)
  }
} finally {
  rmSync(outDir, { recursive: true, force: true })
}
