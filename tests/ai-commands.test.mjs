import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = mkdtempSync(path.join(root, 'node_modules', '.tmp', 'planflow-ai-commands-'))

try {
  const tsc = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc')
  execFileSync(process.execPath, [
    tsc,
    path.join(root, 'src', 'date.ts'),
    path.join(root, 'src', 'types.ts'),
    path.join(root, 'src', 'storage.ts'),
    path.join(root, 'src', 'stableJson.ts'),
    path.join(root, 'src', 'data.ts'),
    path.join(root, 'src', 'lib', 'plan.ts'),
    path.join(root, 'src', 'lib', 'meta.ts'),
    path.join(root, 'src', 'lib', 'reviews.ts'),
    path.join(root, 'src', 'lib', 'statsPeriod.ts'),
    path.join(root, 'src', 'lib', 'statsMetrics.ts'),
    path.join(root, 'src', 'lib', 'webPush.ts'),
    path.join(root, 'src', 'lib', 'overdue.ts'),
    path.join(root, 'src', 'lib', 'checklist.ts'),
    path.join(root, 'src', 'lib', 'ai', 'commands', 'types.ts'),
    path.join(root, 'src', 'lib', 'ai', 'commands', 'selectors.ts'),
    path.join(root, 'src', 'lib', 'ai', 'commands', 'registry.ts'),
    path.join(root, 'src', 'lib', 'ai', 'commands', 'index.ts'),
    '--outDir', outDir,
    '--rootDir', root,
    '--module', 'commonjs',
    '--target', 'es2022',
    '--skipLibCheck',
    '--esModuleInterop',
  ], { cwd: root, stdio: 'inherit' })

  const require = createRequire(import.meta.url)
  const commands = require(path.join(outDir, 'src', 'lib', 'ai', 'commands', 'index.js'))
  const { createCommandContext, executeCommand, listCommands } = commands
  const { computePeriodMetrics } = require(path.join(outDir, 'src', 'lib', 'statsMetrics.js'))
  const { periodFor } = require(path.join(outDir, 'src', 'lib', 'statsPeriod.js'))
  const { collectPushReminders } = require(path.join(outDir, 'src', 'lib', 'webPush.js'))
  const { getPlanMeta } = require(path.join(outDir, 'src', 'lib', 'meta.js'))
  const { allTasks, doneCount, progress } = require(path.join(outDir, 'src', 'lib', 'plan.js'))

  const TODAY = '2026-12-09'
  const READ = ['plan:read']

  const task = (id, extra = {}) => ({
    id,
    title: `任务-${id}`,
    description: '绝密描述',
    status: 'todo',
    priority: 'medium',
    startDate: '',
    dueDate: '',
    estimatedHours: 2,
    completionCriteria: '绝密完成标准',
    steps: ['绝密步骤'],
    cautions: ['绝密注意'],
    subtasks: [{ id: `${id}-sub`, title: '私密子任务', done: false, children: [{ id: `${id}-sub2`, title: '私密二级子任务', done: true }] }],
    notes: [{ id: `${id}-note`, date: '', content: '绝密笔记' }],
    resources: [{ id: `${id}-res`, title: '私密资源', url: 'https://secret.example/file' }],
    actualHours: 1.5,
    tags: ['标签A'],
    ...extra,
  })

  const stage = (id, tasks, extra = {}) => ({
    id,
    title: `阶段-${id}`,
    description: '绝密阶段描述',
    startDate: '',
    endDate: '',
    tasks,
    ...extra,
  })

  const project = (id, stages, extra = {}) => ({
    id,
    title: `项目-${id}`,
    description: '绝密项目描述',
    category: '工作',
    color: '#6d75df',
    priority: 'medium',
    status: 'active',
    startDate: '2026-01-01',
    endDate: '2026-12-31',
    stages,
    notes: '绝密项目备注',
    ...extra,
  })

  const metaProject = (extraMeta = {}) => project('__planflow_meta__', [], {
    isSystem: true,
    status: 'archived',
    planflowMeta: {
      schemaVersion: 1,
      reviews: [{ id: 'rev-secret', weekStart: '2026-12-07', done: '绝密复盘', unfinished: '', reasons: '', next: '', createdAt: '2026-12-08T00:00:00.000Z' }],
      timeEntries: [{
        id: 'entry-1', taskId: 't1', projectId: 'proj-a', stageId: 's1',
        startedAt: '2026-12-09T11:00:00.000Z', endedAt: '2026-12-09T12:00:00.000Z', seconds: 3600,
      }],
      focusSessions: [{
        id: 'focus-1', taskId: 't1', projectId: 'proj-a', stageId: 's1', mode: 'focus',
        startedAt: '2026-12-08T11:30:00.000Z', endedAt: '2026-12-08T12:00:00.000Z',
        minutes: 30, seconds: 1800, completed: true,
      }],
      activeTimer: null,
      activePomodoro: null,
      pomodoroSettings: { focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15, longBreakEvery: 4 },
      checkinTasks: [{ id: 'ct-secret', title: '绝密打卡任务', description: '', startDate: '', endDate: '', createdAt: '2026-12-01T00:00:00.000Z' }],
      checkinRecords: [{ id: 'cr-secret', taskId: 'ct-secret', date: '2026-12-08', checkedAt: '2026-12-08T01:00:00.000Z' }],
      tombstones: [],
      hourlySummaries: [],
      checkinSummaries: [],
      overdueMarks: [{
        taskId: 't2', firstOverdueAt: '2026-12-08T01:00:00.000Z', firstOverdueDate: '2026-12-08',
        projectId: 'proj-a', stageId: 's1', taskTitle: '任务-t2', projectTitle: '项目-proj-a', stageTitle: '阶段-s1',
      }],
      ...extraMeta,
    },
  })

  const tasksA = [
    task('t1', { priority: 'high', dueDate: TODAY }),
    task('t2', { status: 'doing', dueDate: '2026-12-08' }),
    task('t3', { status: 'done', priority: 'high', dueDate: '2026-12-05', completedAt: '2026-12-08' }),
    task('t4', { priority: 'low' }),
    task('t5', { dueDate: '2026-12-20', plannedStart: '2026-12-09T23:00', plannedEnd: '2026-12-10T01:30' }),
    task('t6', { status: 'doing', plannedStart: '2026-12-09T09:00', plannedEnd: '2026-12-09T10:30' }),
    task('t7', { priority: 'low', plannedStart: '2026-12-08T22:00', plannedEnd: '2026-12-09T02:00' }),
    task('t8', { status: 'done', priority: 'low', plannedStart: '2026-12-09T11:00', plannedEnd: '2026-12-09T12:00' }),
    task('t10', { plannedStart: '2026-12-09T00:30', plannedEnd: '2026-12-09T01:30' }),
  ]

  const buildProjects = () => [
    project('proj-a', [
      stage('s1', tasksA),
      stage('s2', [task('t9', { priority: 'high', dueDate: '2026-12-10', tags: ['论文'] })]),
    ]),
    project('proj-arch', [stage('as1', [task('ta', { dueDate: TODAY })])], { status: 'archived' }),
    project('proj-tpl', [stage('ts1', [task('tt', { dueDate: TODAY })])], { isTemplate: true, status: 'draft' }),
    metaProject(),
  ]

  const makeContext = (projects = buildProjects(), permissions = READ, today = TODAY) =>
    createCommandContext(projects, { today, permissions })

  const run = (name, params, context = makeContext()) => executeCommand(name, params, context)

  const expectOk = (result, label) => {
    assert.equal(result.ok, true, `${label}: ${JSON.stringify(result)}`)
    return result.data
  }

  const expectError = (result, code, label) => {
    assert.equal(result.ok, false, `${label}: ${JSON.stringify(result)}`)
    assert.equal(result.error.code, code, `${label}: ${JSON.stringify(result)}`)
  }

  const deepFreeze = value => {
    if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value
    Object.freeze(value)
    for (const child of Object.values(value)) deepFreeze(child)
    return value
  }

  const TASK_VIEW_KEYS = [
    'actualHours', 'dueDate', 'estimatedHours', 'priority', 'projectId', 'projectTitle',
    'stageId', 'stageTitle', 'startDate', 'status', 'subtaskDone', 'subtaskTotal', 'tags', 'taskId', 'title',
  ]
  const PROJECT_VIEW_KEYS = [
    'category', 'doneTasks', 'endDate', 'priority', 'progress', 'projectId', 'startDate', 'status', 'title', 'totalTasks',
  ]

  const tests = []
  const test = (name, fn) => tests.push([name, fn])

  test('registry exposes exactly nine read-only commands with schemas', () => {
    const names = listCommands().map(command => command.name).sort()
    assert.deepEqual(names, [
      'query_action_targets', 'query_calendar', 'query_checkin', 'query_daily_plan', 'query_important_days',
      'query_projects', 'query_reminders', 'query_stats', 'query_tasks',
    ])
    for (const command of listCommands()) {
      assert.equal(command.permission, 'plan:read')
      assert.ok(Array.isArray(command.parameters))
      assert.equal(typeof command.description, 'string')
      assert.ok(command.description.length > 0)
    }
  })

  test('unknown and prototype-chain command names are rejected', () => {
    const context = makeContext()
    for (const name of ['drop_tables', '__proto__', 'constructor', 'toString', '', 42, null, undefined]) {
      expectError(executeCommand(name, {}, context), 'unknown_command', String(name))
    }
  })

  test('permissions are explicit and missing plan:read denies every command', () => {
    const denied = makeContext(buildProjects(), [])
    const deniedWithoutOption = createCommandContext(buildProjects(), { today: TODAY })
    for (const command of listCommands()) {
      expectError(run(command.name, {}, denied), 'permission_denied', command.name)
      expectError(executeCommand(command.name, {}, deniedWithoutOption), 'permission_denied', command.name)
    }
  })

  test('query_tasks supports filters, sorting, paging and field allowlists', () => {
    const all = expectOk(run('query_tasks', {}), 'all tasks')
    assert.equal(all.total, 10)
    assert.equal(all.truncated, false)
    assert.deepEqual(Object.keys(all.items[0]).sort(), TASK_VIEW_KEYS)
    const dueOrder = all.items.map(item => item.dueDate || '9999-12-31')
    assert.deepEqual(dueOrder, [...dueOrder].sort())

    const doing = expectOk(run('query_tasks', { status: 'doing' }), 'doing')
    assert.deepEqual(doing.items.map(item => item.taskId).sort(), ['t2', 't6'])

    const high = expectOk(run('query_tasks', { priority: 'high' }), 'high')
    assert.deepEqual(high.items.map(item => item.taskId).sort(), ['t1', 't3', 't9'])

    const range = expectOk(run('query_tasks', { dueFrom: '2026-12-08', dueTo: '2026-12-10' }), 'range')
    assert.deepEqual(range.items.map(item => item.taskId).sort(), ['t1', 't2', 't9'])

    const keyword = expectOk(run('query_tasks', { keyword: '论文' }), 'keyword')
    assert.deepEqual(keyword.items.map(item => item.taskId), ['t9'])

    const open = expectOk(run('query_tasks', { includeDone: false }), 'open')
    assert.equal(open.total, 8)
    assert.ok(open.items.every(item => item.status !== 'done'))

    const byProject = expectOk(run('query_tasks', { projectId: 'proj-a' }), 'project')
    assert.equal(byProject.total, 10)
    const byStage = expectOk(run('query_tasks', { stageId: 's2' }), 'stage')
    assert.deepEqual(byStage.items.map(item => item.taskId), ['t9'])

    const paged = expectOk(run('query_tasks', { limit: 3 }), 'paged')
    assert.equal(paged.items.length, 3)
    assert.equal(paged.total, 10)
    assert.equal(paged.truncated, true)

    const archived = expectOk(run('query_tasks', { includeArchived: true }), 'archived')
    assert.equal(archived.total, 11)
    assert.ok(archived.items.some(item => item.taskId === 'ta'))
    assert.ok(!archived.items.some(item => item.taskId === 'tt'))
  })

  test('query_tasks rejects invalid and extra parameters', () => {
    const cases = [
      [{ status: 'blocked' }, 'status'],
      [{ priority: 'urgent' }, 'priority'],
      [{ dueFrom: '2026-13-01' }, 'dueFrom'],
      [{ dueFrom: '2026-12-10', dueTo: '2026-12-09' }, 'range'],
      [{ limit: 0 }, 'limit low'],
      [{ limit: 51 }, 'limit high'],
      [{ keyword: 'a'.repeat(101) }, 'keyword'],
      [{ projectId: 42 }, 'projectId type'],
      [{ unknownKey: true }, 'unknown key'],
      [[], 'array input'],
      ['text', 'string input'],
    ]
    for (const [params, label] of cases) {
      expectError(run('query_tasks', params), 'invalid_params', label)
    }
  })

  test('query_projects returns list, detail, progress and archived scope', () => {
    const list = expectOk(run('query_projects', {}), 'list')
    assert.equal(list.total, 1)
    assert.deepEqual(Object.keys(list.items[0]).sort(), PROJECT_VIEW_KEYS)
    assert.equal(list.items[0].projectId, 'proj-a')
    assert.equal(list.items[0].totalTasks, 10)
    assert.equal(list.items[0].doneTasks, 2)
    assert.equal(list.items[0].progress, 20)

    const archived = expectOk(run('query_projects', { includeArchived: true }), 'archived')
    assert.deepEqual(archived.items.map(item => item.projectId).sort(), ['proj-a', 'proj-arch'])

    const detail = expectOk(run('query_projects', { projectId: 'proj-a' }), 'detail')
    assert.equal(detail.total, 1)
    const projectDetail = detail.items[0]
    assert.equal(projectDetail.stages.length, 2)
    assert.deepEqual(projectDetail.stages.map(item => item.stageId), ['s1', 's2'])
    assert.equal(projectDetail.stages[0].totalTasks, 9)
    assert.equal(projectDetail.stages[0].doneTasks, 2)
    assert.equal(projectDetail.stages[0].progress, 22)

    expectError(run('query_projects', { projectId: 'missing' }), 'not_found', 'missing')
    expectError(run('query_projects', { projectId: 'proj-arch' }), 'not_found', 'archived hidden')
    expectError(run('query_projects', { projectId: 'proj-tpl', includeArchived: true }), 'not_found', 'template hidden')
    expectError(run('query_projects', { status: 'dead' }), 'invalid_params', 'status')
  })

  test('query_calendar filters local due dates and enforces the range', () => {
    const twoDays = expectOk(run('query_calendar', { dateFrom: '2026-12-08', dateTo: '2026-12-09' }), 'two days')
    assert.deepEqual(twoDays.items.map(item => item.taskId).sort(), ['t1', 't2'])
    assert.equal(twoDays.from, '2026-12-08')
    assert.equal(twoDays.to, '2026-12-09')

    const doneDay = expectOk(run('query_calendar', { dateFrom: '2026-12-05', dateTo: '2026-12-05' }), 'done day')
    assert.deepEqual(doneDay.items.map(item => item.taskId), ['t3'])
    const doneHidden = expectOk(run('query_calendar', {
      dateFrom: '2026-12-05', dateTo: '2026-12-05', includeDone: false,
    }), 'done hidden')
    assert.equal(doneHidden.total, 0)

    const month = expectOk(run('query_calendar', { dateFrom: '2026-12-01', dateTo: '2026-12-31' }), 'month')
    assert.deepEqual(month.items.map(item => item.taskId).sort(), ['t1', 't2', 't3', 't5', 't9'])

    expectError(run('query_calendar', { dateFrom: '2026-01-01', dateTo: '2026-12-31' }), 'invalid_params', 'too long')
    expectError(run('query_calendar', { dateFrom: '2026-12-10', dateTo: '2026-12-09' }), 'invalid_params', 'reversed')
    expectError(run('query_calendar', { dateFrom: '2026-12-09' }), 'invalid_params', 'missing to')
    expectError(run('query_calendar', { dateFrom: '2026-02-30', dateTo: '2026-03-01' }), 'invalid_params', 'bad date')
  })

  test('query_daily_plan matches SchedulePage local-day and interval semantics', () => {
    const today = expectOk(run('query_daily_plan', {}), 'today')
    assert.equal(today.date, TODAY)
    assert.deepEqual(today.scheduled.map(item => item.taskId), ['t7', 't10', 't6', 't5'])
    assert.deepEqual(today.unscheduled.map(item => item.taskId).sort(), ['t1', 't2', 't4', 't9'])
    assert.equal(today.scheduledTotal, 4)
    assert.equal(today.unscheduledTotal, 4)
    assert.equal(today.total, 8)
    assert.equal(today.truncated, false)
    assert.ok(![...today.scheduled, ...today.unscheduled].some(item => item.taskId === 't8'))
    assert.deepEqual(
      today.scheduled.map(item => [item.taskId, item.durationMinutes]),
      [['t7', 240], ['t10', 60], ['t6', 90], ['t5', 150]],
    )

    const previousDay = expectOk(run('query_daily_plan', { date: '2026-12-08' }), 'previous day')
    assert.deepEqual(previousDay.scheduled.map(item => item.taskId), ['t7'])

    const nextDay = expectOk(run('query_daily_plan', { date: '2026-12-10' }), 'next day')
    assert.deepEqual(nextDay.scheduled.map(item => item.taskId), ['t5'])

    const scheduledOnly = expectOk(run('query_daily_plan', { includeUnscheduled: false }), 'scheduled only')
    assert.deepEqual(scheduledOnly.unscheduled, [])
    assert.equal(scheduledOnly.unscheduledTotal, 0)
    assert.equal(scheduledOnly.total, 4)

    const paged = expectOk(run('query_daily_plan', { limit: 2 }), 'paged')
    assert.equal(paged.scheduled.length, 2)
    assert.equal(paged.unscheduled.length, 0)
    assert.equal(paged.returned, 2)
    assert.equal(paged.total, 8)
    assert.equal(paged.truncated, true)

    expectError(run('query_daily_plan', { date: '2026-02-30' }), 'invalid_params', 'bad date')
    expectError(run('query_daily_plan', { limit: 51 }), 'invalid_params', 'bad limit')
  })

  test('query_stats reuses the existing period metrics and overdue rules', () => {
    const context = makeContext()
    const data = expectOk(run('query_stats', { kind: 'week', anchor: '2026-12-09' }, context), 'stats')
    const period = periodFor('week', '2026-12-09', TODAY)
    const meta = getPlanMeta(buildProjects())
    const historyProjects = buildProjects().filter(item => !item.isSystem && !item.isTemplate)
    const expected = computePeriodMetrics(historyProjects, meta.timeEntries, meta.focusSessions, period)
    assert.deepEqual(data.metrics, expected)
    assert.equal(data.period.start, '2026-12-07')
    assert.equal(data.period.endExclusive, '2026-12-14')

    const liveProjects = buildProjects().filter(item => !item.isSystem && !item.isTemplate && item.status !== 'archived')
    const totalTasks = liveProjects.reduce((sum, item) => sum + allTasks(item).length, 0)
    const doneTasks = liveProjects.reduce((sum, item) => sum + doneCount(item), 0)
    assert.equal(data.totals.projects, 1)
    assert.equal(data.totals.tasks, totalTasks)
    assert.equal(data.totals.done, doneTasks)
    assert.equal(data.totals.completionRatePct, Math.round(doneTasks / totalTasks * 100))
    assert.equal(data.overdue.current, 1)
    assert.equal(data.overdue.cumulative, 1)

    assert.ok(data.previous)
    assert.equal(data.previous.period.start, '2026-11-30')
    assert.ok(data.comparison)
    assert.equal(data.comparison.currentInProgress, true)
    assert.equal(data.comparison.allowed, false)

    const noCompare = expectOk(run('query_stats', { compare: false }), 'no compare')
    assert.equal(noCompare.previous, null)
    assert.equal(noCompare.comparison, null)

    const trend = expectOk(run('query_stats', { trendCount: 2 }), 'trend')
    assert.equal(trend.trend.length, 2)
    assert.equal(trend.trend[1].period.start, '2026-12-07')

    expectError(run('query_stats', { kind: 'day' }), 'invalid_params', 'kind')
    expectError(run('query_stats', { anchor: '2026-13-01' }), 'invalid_params', 'anchor')
    expectError(run('query_stats', { trendCount: 13 }), 'invalid_params', 'trend count')
  })

  test('query_reminders reuses the push reminder selection', () => {
    const data = expectOk(run('query_reminders', {}), 'reminders')
    const direct = collectPushReminders(buildProjects(), TODAY, { importantWindowDays: 3 })
    assert.equal(data.total, direct.length)
    assert.deepEqual(data.counts, { overdue: 1, dueToday: 1, important: 1 })
    assert.deepEqual(data.items.map(item => item.kind), direct.map(item => item.kind))
    assert.ok(data.items.every(item => item.taskId !== 'ta' && item.taskId !== 'tt'))

    const zeroWindow = expectOk(run('query_reminders', { importantWindowDays: 0 }), 'zero window')
    assert.equal(zeroWindow.counts.important, 0)

    const paged = expectOk(run('query_reminders', { limit: 2 }), 'paged')
    assert.equal(paged.items.length, 2)
    assert.equal(paged.total, 3)
    assert.equal(paged.truncated, true)

    expectError(run('query_reminders', { importantWindowDays: 15 }), 'invalid_params', 'window')
    expectError(run('query_reminders', { today: '2026-02-30' }), 'invalid_params', 'today')
  })

  test('query_checkin returns standing check-in tasks and records without becoming tasks', () => {
    const data = expectOk(run('query_checkin', { date: TODAY }), 'checkin')
    assert.equal(data.date, TODAY)
    assert.equal(data.total, 1)
    assert.equal(data.tasks[0].checkinTaskId, 'ct-secret')
    assert.equal(data.tasks[0].checkedOnDate, false)
    assert.equal(data.tasks[0].totalRecords, 1)
    assert.equal(data.tasks[0].latestDate, '2026-12-08')
    expectError(run('query_checkin', { date: '2026-02-30' }), 'invalid_params', 'date')
    expectError(run('query_checkin', { extra: true }), 'invalid_params', 'extra')
  })

  test('query_action_targets exposes IDs and titles for write target resolution', () => {
    const data = expectOk(run('query_action_targets', { query: '任务-t1' }), 'targets')
    assert.equal(data.today, TODAY)
    assert.equal(data.tasks[0].taskId, 't1')
    assert.equal(data.tasks[0].title, '任务-t1')
    assert.equal(data.projects[0].projectId, 'proj-a')
    assert.equal(data.stages[0].stageId, 's1')
    assert.equal(data.checkins[0].checkinTaskId, 'ct-secret')
    expectError(run('query_action_targets', { limit: 81 }), 'invalid_params', 'limit')
    expectError(run('query_action_targets', { extra: true }), 'invalid_params', 'extra')
  })

  test('two user contexts never leak data across each other', () => {
    const userB = [
      project('proj-b', [stage('bs1', [task('b1', { dueDate: TODAY })])]),
      metaProject({ overdueMarks: [] }),
    ]
    const dataA = expectOk(run('query_tasks', {}, makeContext()), 'A')
    const dataB = expectOk(run('query_tasks', {}, makeContext(userB)), 'B')
    assert.ok(dataA.items.every(item => item.projectId === 'proj-a'))
    assert.deepEqual(dataB.items.map(item => item.taskId), ['b1'])
    assert.doesNotMatch(JSON.stringify(dataB), /proj-a|任务-t1/)
    assert.doesNotMatch(JSON.stringify(dataA), /proj-b|任务-b1/)
  })

  test('empty documents return empty results without errors', () => {
    const context = makeContext([], READ)
    const tasks = expectOk(run('query_tasks', {}, context), 'tasks')
    assert.deepEqual(tasks, { items: [], total: 0, truncated: false })
    const projects = expectOk(run('query_projects', {}, context), 'projects')
    assert.deepEqual(projects, { items: [], total: 0, truncated: false })
    const calendar = expectOk(run('query_calendar', { dateFrom: '2026-12-01', dateTo: '2026-12-09' }, context), 'calendar')
    assert.equal(calendar.total, 0)
    const plan = expectOk(run('query_daily_plan', {}, context), 'plan')
    assert.equal(plan.total, 0)
    const reminders = expectOk(run('query_reminders', {}, context), 'reminders')
    assert.equal(reminders.total, 0)
    const stats = expectOk(run('query_stats', {}, context), 'stats')
    assert.equal(stats.totals.tasks, 0)
    assert.equal(stats.overdue.cumulative, 0)
    const checkin = expectOk(run('query_checkin', {}, context), 'checkin')
    assert.equal(checkin.total, 0)
    const targets = expectOk(run('query_action_targets', {}, context), 'targets')
    assert.equal(targets.totalTasks, 0)
    assert.deepEqual(targets.tasks, [])
  })

  test('large documents are truncated and text fields are clipped', () => {
    const many = Array.from({ length: 100 }, (_, index) => task(`big-${index}`, {
      title: `长标题${'甲'.repeat(300)}`,
      tags: Array.from({ length: 15 }, (_, tag) => `标签${tag}-${'乙'.repeat(60)}`),
    }))
    const context = makeContext([project('proj-big', [stage('big-s', many)]), metaProject()], READ)
    const data = expectOk(run('query_tasks', {}, context), 'big')
    assert.equal(data.total, 100)
    assert.equal(data.items.length, 20)
    assert.equal(data.truncated, true)
    assert.equal(data.items[0].title.length, 200)
    assert.equal(data.items[0].tags.length, 10)
    assert.ok(data.items[0].tags.every(tag => tag.length <= 40))
  })

  test('every command is read-only against a deep-frozen document', () => {
    const projects = buildProjects()
    const snapshot = JSON.stringify(projects)
    deepFreeze(projects)
    const context = makeContext(projects)
    const calls = [
      ['query_tasks', {}],
      ['query_projects', { projectId: 'proj-a' }],
      ['query_calendar', { dateFrom: '2026-12-01', dateTo: '2026-12-09' }],
      ['query_daily_plan', {}],
      ['query_stats', { trendCount: 2 }],
      ['query_reminders', {}],
      ['query_checkin', {}],
      ['query_action_targets', {}],
    ]
    for (const [name, params] of calls) {
      const result = run(name, params, context)
      assert.equal(result.ok, true, name)
    }
    assert.equal(JSON.stringify(projects), snapshot)
  })

  test('command output never contains sensitive fields or PlanMeta internals', () => {
    const context = makeContext()
    const outputs = [
      run('query_tasks', { includeArchived: true }),
      run('query_projects', { projectId: 'proj-a' }),
      run('query_calendar', { dateFrom: '2026-12-01', dateTo: '2026-12-31' }),
      run('query_daily_plan', {}),
      run('query_stats', { trendCount: 2 }),
      run('query_reminders', {}),
    ]
    const text = JSON.stringify(outputs)
    for (const forbidden of [
      '绝密', '私密', 'secret.example', '__planflow_meta__', 'plan:read',
      'description', 'notes', 'resources', 'steps', 'cautions', 'completionCriteria',
      'checkinRecords', 'checkinTasks', 'timeEntries', 'focusSessions', 'reviews',
      'overdueMarks', 'tombstones', 'hourlySummaries', 'checkinSummaries',
      'userId', 'email', 'apiKey', 'baseUrl', 'Authorization', 'Bearer', 'token',
    ]) {
      assert.equal(text.includes(forbidden), false, forbidden)
    }
    assert.doesNotMatch(text, /@/)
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
    console.log(`ALL ${tests.length} AI COMMAND TESTS PASSED`)
  }
} finally {
  rmSync(outDir, { recursive: true, force: true })
}
