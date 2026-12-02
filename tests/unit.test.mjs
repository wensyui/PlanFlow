import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = mkdtempSync(path.join(tmpdir(), 'planflow-unit-'))

try {
  const tsc = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc')
  execFileSync(process.execPath, [
    tsc,
    path.join(root, 'src', 'date.ts'),
    path.join(root, 'src', 'normalize.ts'),
    path.join(root, 'src', 'taskStatus.ts'),
    path.join(root, 'src', 'types.ts'),
    path.join(root, 'src', 'data.ts'),
    '--outDir', outDir,
    '--module', 'commonjs',
    '--target', 'es2020',
    '--skipLibCheck',
    '--esModuleInterop',
  ], { cwd: root, stdio: 'inherit' })

  const require = createRequire(import.meta.url)
  const { normalizeProjects } = require(path.join(outDir, 'normalize.js'))
  const { localDateString, isDateString } = require(path.join(outDir, 'date.js'))
  const { applyTaskStatus } = require(path.join(outDir, 'taskStatus.js'))
  const { demoProjects } = require(path.join(outDir, 'data.js'))
  const demo = () => JSON.parse(JSON.stringify(demoProjects))

  const tests = [
    ['valid demo data round-trips without changes', () => {
      const result = normalizeProjects(demo())
      assert.deepEqual(result.projects, demo())
      assert.equal(result.report.changed, false)
    }],
    ['normalize is idempotent', () => {
      const first = normalizeProjects(demo())
      const second = normalizeProjects(JSON.parse(JSON.stringify(first.projects)))
      assert.deepEqual(second.projects, first.projects)
      assert.equal(second.report.changed, false)
    }],
    ['extension fields and dangerous keys', () => {
      const input = demo()
      input[0].meta = { tags: ['x'], nested: { n: 1 } }
      input[0].stages[0].tasks[0].customFlag = true
      const polluted = JSON.parse('[{"title":"p","__proto__":{"polluted":true}}]')
      const result = normalizeProjects([...input, ...polluted])
      assert.deepEqual(result.projects[0].meta, { tags: ['x'], nested: { n: 1 } })
      assert.equal(result.projects[0].stages[0].tasks[0].customFlag, true)
      assert.equal(result.projects[result.projects.length - 1].polluted, undefined)
      assert.equal({}.polluted, undefined)
    }],
    ['sparse and legacy data are retained', () => {
      const result = normalizeProjects([{
        title: '旧项目',
        stages: [{
          title: '旧阶段',
          tasks: [{ title: '旧任务', steps: '一步\n二步', cautions: '注意', notes: '记录' }],
        }],
      }])
      assert.equal(result.projects.length, 1)
      const task = result.projects[0].stages[0].tasks[0]
      assert.equal(task.status, 'todo')
      assert.equal(task.priority, 'medium')
      assert.deepEqual(task.steps, ['一步', '二步'])
      assert.deepEqual(task.cautions, ['注意'])
      assert.equal(task.notes[0].content, '记录')
      assert.equal(result.report.changed, true)
    }],
    ['B6: null date is counted as a repair and is idempotent', () => {
      const input = demo()
      input[0].stages[0].tasks[0].dueDate = null
      const result = normalizeProjects(input)
      assert.equal(result.projects[0].stages[0].tasks[0].dueDate, '')
      assert.equal(result.report.changed, true)
      assert.ok(result.report.repaired >= 1)
      const again = normalizeProjects(JSON.parse(JSON.stringify(result.projects)))
      assert.equal(again.report.changed, false)
    }],
    ['dropped invalid items are reported', () => {
      const result = normalizeProjects([1, null, { title: 'ok' }])
      assert.equal(result.projects.length, 1)
      assert.equal(result.report.dropped, 2)
      assert.equal(result.report.changed, true)
    }],
    ['task done cascades and reopen preserves subtasks', () => {
      const task = {
        id: 't', title: 't', description: '', status: 'doing', priority: 'medium',
        startDate: '', dueDate: '', estimatedHours: 0, completionCriteria: '',
        steps: [], cautions: [],
        subtasks: [{ id: 'a', title: 'a', done: false }, { id: 'b', title: 'b', done: true }],
        notes: [], resources: [],
      }
      const done = applyTaskStatus(task, 'done')
      assert.equal(done.status, 'done')
      assert.ok(done.subtasks.every(item => item.done))
      const reopened = applyTaskStatus(done, 'doing')
      assert.equal(reopened.status, 'doing')
      assert.ok(reopened.subtasks.every(item => item.done))
      const paused = applyTaskStatus(task, 'paused')
      assert.deepEqual(paused.subtasks, task.subtasks)
    }],
    ['local date helpers', () => {
      assert.equal(localDateString(new Date(2026, 11, 1, 0, 30)), '2026-12-01')
      assert.equal(localDateString(new Date(2026, 0, 9, 23, 59)), '2026-01-09')
      assert.equal(isDateString('2026-02-28'), true)
      assert.equal(isDateString('2026-02-30'), false)
      assert.equal(isDateString('2026-2-3'), false)
      assert.equal(isDateString(''), false)
    }],
  ]

  let failed = 0
  for (const [name, run] of tests) {
    try {
      run()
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
    console.log(`ALL ${tests.length} UNIT TESTS PASSED`)
  }
} finally {
  rmSync(outDir, { recursive: true, force: true })
}
