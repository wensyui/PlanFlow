import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = mkdtempSync(path.join(root, 'node_modules', '.tmp', 'planflow-agent-'))

try {
  const tsc = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc')
  execFileSync(process.execPath, [
    tsc,
    path.join(root, 'src/lib/ai/agent/runtime.ts'),
    '--strict',
    '--outDir', outDir,
    '--rootDir', root,
    '--module', 'commonjs',
    '--target', 'es2022',
    '--skipLibCheck',
    '--esModuleInterop',
  ], { cwd: root, stdio: 'inherit' })

  const require = createRequire(import.meta.url)
  const { ReadAgent } = require(path.join(outDir, 'src/lib/ai/agent/runtime.js'))
  const make = () => new ReadAgent({ today: '2026-12-17', projects: [], permissions: new Set(['plan:read']) })
  const call = name => ({ type: 'tools', calls: [{ name, args: {} }] })
  const finish = { type: 'finish', text: '无项目' }
  const reply = value => ({ reply: JSON.stringify(value), usage: { totalTokens: 12 }, usageRecorded: true })
  const noop = () => {}
  const run = (agent, ...queue) => agent.run('项目进度', async messages => {
    assert.ok(messages.every(m => m.content.length <= 4000))
    assert.ok(messages.map(m => m.content).join('').length <= 16000)
    assert.ok(queue.length)
    return reply(queue.shift())
  }, noop, noop)
  const agent = make()
  assert.equal(await run(agent, call('query_projects'), { type: 'ask', text: '时间？' }), '时间？')
  assert.equal(agent.waiting, true)
  assert.equal(await run(agent, call('query_tasks'), finish), finish.text)
  assert.equal(agent.tokens, 48)
  assert.equal(agent.trace.length, 2)
  await assert.rejects(run(agent, finish), /重新发起/)
  await assert.rejects(run(make(), call('delete'), call('delete')), /有效/)
  await assert.rejects(run(make(), finish, finish), /有效/)
  const repeated = make()
  assert.equal(await run(repeated, call('query_tasks'), call('query_tasks'), finish), finish.text)
  assert.equal(repeated.trace.length, 1)
  assert.ok(repeated.summarizing)
  assert.equal(await run(make(), null, call('query_projects'), finish), finish.text)
  const late = make()
  let cancelled = false
  await assert.rejects(late.run('test', async () => {
    cancelled = true
    return reply(call('query_projects'))
  }, () => { if (cancelled) throw Error('cancelled') }, noop), /cancelled/)
  assert.equal(late.trace.length, 0)
  const { runTool } = require(path.join(outDir, 'src/lib/ai/agent/tools.js'))
  const day = '2026-12-17'
  const task = { id: 't', title: 'test', status: 'doing', estimatedHours: 3, actualHours: 1,
    dueDate: '2026-12-16', steps: ['step'], cautions: [], plannedSlots: [
      { start: day+'T09:00', end: day+'T10:30' }, { start: day+'T10:00', end: day+'T11:00' },
      { start: day+'T11:30', end: day+'T12:30' }] }
  const context = { today: day, permissions: new Set(['plan:read']), projects: [
    { id: 'p', stages: [{ tasks: [task] }] },
    { id: '__planflow_meta__', isSystem: true, planflowMeta: {
      timeEntries: [{ seconds: 3600, endedAt: day+'T10:00' }, { seconds: 7200 }],
      focusSessions: [{ mode: 'focus', seconds: 900, endedAt: day+'T12:00' }],
      reviews: [{ weekStart: day, done: 'completed', private: 'hidden' }],
    } },
  ] }
  const dates = { dateFrom: day, dateTo: day }
  const snapshot = JSON.stringify(context.projects)
  assert.equal(runTool('available_time', { ...dates, start: '09:30', end: '12:00' }, context).data.freeMinutes, 30)
  assert.equal(runTool('available_time', { ...dates, start: '24:00', end: '12:00' }, context).ok, false)
  assert.equal(runTool('project_load', {}, context).data.overdue, 1)
  assert.equal(runTool('project_load', {}, { ...context, permissions: new Set() }).ok, false)
  assert.equal(runTool('task_detail', { taskId: 't' }, context).data.steps[0], 'step')
  assert.equal(runTool('history_hours', dates, context).data.actualHours, 1.25)
  assert.equal(runTool('review_history', dates, context).data.items[0].done, 'completed')
  assert.ok(!JSON.stringify(runTool('review_history', dates, context)).includes('hidden'))
  assert.equal(JSON.stringify(context.projects), snapshot)
  const planned = make()
  const plan = { type: 'plan', steps: ['query_projects', 'query_tasks'] }
  const batch = { type: 'tools', calls: plan.steps.map(name => ({ name, args: {} })) }
  await run(planned, plan, batch, finish)
  assert.deepEqual(planned.remaining, [])
  assert.equal(planned.trace.length, 2)
  const incomplete = make()
  await run(incomplete, plan, call('query_projects'), finish, finish)
  assert.ok(incomplete.summarizing)
  assert.deepEqual(incomplete.remaining, ['query_tasks'])
  const modes = []
  await make().run('test', async (_, native) => {
    modes.push(native)
    if (native) throw Object.assign(Error('unsupported'), { code: 'agent_tools_rejected' })
    return reply(modes.length === 2 ? call('query_tasks') : finish)
  }, noop, noop)
  assert.deepEqual(modes, [true, false, false])
  const example = { ...task, plannedSlots: [
    { start: day+'T09:00', end: day+'T11:15' }, { start: day+'T14:00', end: day+'T18:00' },
  ] }
  const free = new ReadAgent({ ...context, projects: [{ id: 'p', stages: [{ tasks: [example] }] }] })
  await free.run('今天 09:00 到 18:00 有哪些空档？', async messages => {
    const prompt = messages.map(m => m.content).join('')
    assert.match(prompt, /"freeMinutes":165/)
    assert.match(prompt, /11:15–14:00/)
    return reply(finish)
  }, noop, noop)
  assert.equal(free.trace.length, 1)
  const chat = { type: 'chat', text: '普通回答' }
  await assert.rejects(run(make(), chat, chat), /有效/)
  const semantic = new ReadAgent(context, true, undefined, '', true)
  assert.equal(await run(semantic, chat), '普通回答')
  assert.equal(semantic.direct, true)
  const clarification = make()
  await run(clarification, { type: 'ask', text: '哪个项目？', choices: ['论文', '博客', null, '论文', ''] })
  assert.deepEqual(clarification.choices, ['论文', '博客'])
  let resumed = false
  await clarification.run('第二个', async messages => {
    assert.ok(messages.map(m => m.content).join('').includes('选择：博客'))
    if (resumed) return reply(finish)
    resumed = true
    return reply(call('query_projects'))
  }, noop, noop)
  assert.equal(clarification.waiting, false)
  const night = runTool('available_time', { ...dates, start: '21:25', end: '24:00' }, context)
  assert.equal(night.data.freeMinutes, 155)
  assert.equal(night.data.longestGapMinutes, 155)
  assert.deepEqual(night.data.days[0].gaps, ['21:25–24:00'])
  assert.equal(runTool('available_time', { ...dates, start: '21:25', end: '24:01' }, context).ok, false)
  const split = runTool('available_time', { ...dates, start: '21:25', end: '24:00' }, {
    ...context, projects: [{ stages: [{ tasks: [{ ...task, plannedSlots: [{ start: day+'T22:30', end: day+'T23:00' }] }] }] }],
  })
  assert.equal(split.data.freeMinutes, 125)
  assert.equal(split.data.longestGapMinutes, 65)
  const capacity = make()
  await capacity.run('今天还能塞得下两个小时的工作吗？', async () => reply({ type: 'ask', text: '可用时间？' }), noop, noop)
  const nightText = await capacity.run('现在起，最晚到 24:00', async (messages, native) => {
    assert.equal(native, false)
    assert.match(messages.map(m => m.content).join(''), /longestGapMinutes/)
    return reply(null)
  }, noop, noop)
  assert.match(nightText, /24:00/)
  assert.equal(capacity.rounds, 2)
  const busy = make()
  const busyText = await busy.run('最近感觉忙了半天没什么成果', async (messages, native) => {
    assert.equal(native, false)
    assert.match(messages.map(m => m.content).join(''), /completedCount/)
    return reply(null)
  }, noop, noop)
  assert.match(busyText, /实际投入/)
  assert.equal(busy.rounds, 1)
  const risk = new ReadAgent({ ...context, projects: ['远期', '近期', '归档'].map((title, i) => ({
    title, status: i === 2 ? 'archived' : 'active', endDate: i ? '2026-12-18' : '2027-01-01',
    stages: [{ tasks: [{ ...task, dueDate: '', estimatedHours: 6 }] }],
  })) })
  const report = await risk.run('我哪个项目最危险？', async () => { throw Error('offline') }, noop, noop)
  assert.match(report, /先检查「近期」/)
  assert.match(report, /远期/)
  assert.ok(!report.includes('归档'))
  assert.match(report, /5h/)
  const limited = new ReadAgent(context, true, 0.01)
  await assert.rejects(limited.run('test', async () => ({ ...reply(batch), costCny: 0.02 }), noop, noop), /额度/)
  assert.equal(limited.rounds, 1)
  console.log('Agent runtime mock checks passed')
} finally {
  rmSync(outDir, { recursive: true, force: true })
}
