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
    path.join(root, 'src', 'stableJson.ts'),
    path.join(root, 'src', 'merge.ts'),
    path.join(root, 'src', 'syncDecision.ts'),
    path.join(root, 'src', 'storage.ts'),
    path.join(root, 'src', 'cloudDraft.ts'),
    '--outDir', outDir,
    '--module', 'commonjs',
    '--target', 'es2020',
    '--skipLibCheck',
    '--esModuleInterop',
  ], { cwd: root, stdio: 'inherit' })

  class MemoryStorage {
    constructor() { this.map = new Map() }
    getItem(key) { return this.map.has(key) ? this.map.get(key) : null }
    setItem(key, value) { this.map.set(key, String(value)) }
    removeItem(key) { this.map.delete(key) }
    key(index) { return [...this.map.keys()][index] ?? null }
    get length() { return this.map.size }
    clear() { this.map.clear() }
  }

  globalThis.window = {
    localStorage: new MemoryStorage(),
    sessionStorage: new MemoryStorage(),
  }

  const require = createRequire(import.meta.url)
  const { normalizeProjects } = require(path.join(outDir, 'normalize.js'))
  const { localDateString, isDateString } = require(path.join(outDir, 'date.js'))
  const { applyTaskStatus } = require(path.join(outDir, 'taskStatus.js'))
  const { demoProjects } = require(path.join(outDir, 'data.js'))
  const { stableStringify, valuesEqual } = require(path.join(outDir, 'stableJson.js'))
  const { mergeProjectDocuments, mergeKeepingBoth, duplicateProject } = require(path.join(outDir, 'merge.js'))
  const { decideRemoteUpdate } = require(path.join(outDir, 'syncDecision.js'))
  const { readDraft, writeDraft, clearDraft, readAck, writeAck, readEmergencyDraft, writeEmergencyDraft, CLOUD_DRAFT_PREFIX } = require(path.join(outDir, 'cloudDraft.js'))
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
    ['new task and project fields normalize and round-trip', () => {
      const input = demo()
      input[0].pinned = true
      input[0].notes = '项目备注'
      input[0].isTemplate = true
      input[0].status = 'archived'
      input[0].stages[0].tasks[0].actualHours = 3.5
      input[0].stages[0].tasks[0].tags = ['论文', '实验']
      input[0].stages[0].tasks[0].completedAt = '2026-12-01'
      const first = normalizeProjects(input)
      const project = first.projects[0]
      assert.equal(project.pinned, true)
      assert.equal(project.notes, '项目备注')
      assert.equal(project.isTemplate, true)
      assert.equal(project.status, 'archived')
      assert.equal(project.stages[0].tasks[0].actualHours, 3.5)
      assert.deepEqual(project.stages[0].tasks[0].tags, ['论文', '实验'])
      assert.equal(project.stages[0].tasks[0].completedAt, '2026-12-01')
      const second = normalizeProjects(JSON.parse(JSON.stringify(first.projects)))
      assert.equal(second.report.changed, false)
    }],
    ['task completion records and clears completedAt', () => {
      const task = {
        id: 't', title: 't', description: '', status: 'doing', priority: 'medium',
        startDate: '', dueDate: '', estimatedHours: 0, completionCriteria: '',
        steps: [], cautions: [], subtasks: [], notes: [], resources: [],
      }
      const done = applyTaskStatus(task, 'done')
      assert.equal(done.status, 'done')
      assert.equal(typeof done.completedAt, 'string')
      assert.ok(done.completedAt.length === 10)
      const reopened = applyTaskStatus(done, 'doing')
      assert.equal(reopened.completedAt, undefined)
      assert.equal(Object.prototype.hasOwnProperty.call(reopened, 'completedAt'), false)
    }],
    ['local date helpers', () => {
      assert.equal(localDateString(new Date(2026, 11, 1, 0, 30)), '2026-12-01')
      assert.equal(localDateString(new Date(2026, 0, 9, 23, 59)), '2026-01-09')
      assert.equal(isDateString('2026-02-28'), true)
      assert.equal(isDateString('2026-02-30'), false)
      assert.equal(isDateString('2026-2-3'), false)
      assert.equal(isDateString(''), false)
    }],
    ['stable json ignores object key order', () => {
      assert.equal(valuesEqual({ a: 1, b: { c: 2, d: 3 } }, { b: { d: 3, c: 2 }, a: 1 }), true)
      assert.equal(valuesEqual([1, 2], [2, 1]), false)
      assert.equal(stableStringify(undefined), 'null')
    }],
    ['three-way merge keeps disjoint project changes', () => {
      const base = demo()
      const local = demo()
      const remote = demo()
      local[0].title = '本地标题'
      remote[1].description = '远端描述'
      const result = mergeProjectDocuments(base, local, remote)
      assert.equal(result.conflicts.length, 0)
      assert.equal(result.merged.find(item => item.id === 'demo-thesis').title, '本地标题')
      assert.equal(result.merged.find(item => item.id === 'demo-learning').description, '远端描述')
    }],
    ['three-way merge reports same-project conflict', () => {
      const base = demo()
      const local = demo()
      const remote = demo()
      local[0].title = '本地改'
      remote[0].title = '远端改'
      const result = mergeProjectDocuments(base, local, remote)
      assert.equal(result.conflicts.length, 1)
      assert.equal(result.conflicts[0].id, 'demo-thesis')
      assert.equal(result.merged.find(item => item.id === 'demo-thesis').title, '本地改')
    }],
    ['merge keeping both duplicates remote project with fresh nested ids', () => {
      const base = demo()
      const local = demo()
      const remote = demo()
      local[0].title = '本地改'
      remote[0].title = '远端改'
      const remoteTask = remote[0].stages[0].tasks[0]
      remoteTask.resources.push({ id: 'remote-resource', title: '资料', url: 'https://example.com' })
      let counter = 0
      const makeId = () => `copy-${++counter}`
      const merged = mergeKeepingBoth(base, local, remote, makeId, '（云端副本）')
      assert.equal(merged.length, demo().length + 1)
      const copy = merged.find(item => item.title.endsWith('（云端副本）'))
      assert.ok(copy)
      assert.notEqual(copy.id, remote[0].id)
      assert.notEqual(copy.stages[0].id, remote[0].stages[0].id)
      assert.notEqual(copy.stages[0].tasks[0].id, remoteTask.id)
      assert.notEqual(copy.stages[0].tasks[0].subtasks[0].id, remoteTask.subtasks[0].id)
      assert.notEqual(copy.stages[0].tasks[0].notes[0].id, remoteTask.notes[0].id)
      assert.notEqual(copy.stages[0].tasks[0].resources[0].id, 'remote-resource')
      assert.equal(new Set(merged.map(item => item.id)).size, merged.length)
      assert.equal(copy.isDemo, false)
    }],
    ['deletion vs remote change preserves remote data in keep-both', () => {
      const base = demo()
      const local = demo().filter(item => item.id !== 'demo-thesis')
      const remote = demo()
      remote[0].title = '远端修改'
      const result = mergeProjectDocuments(base, local, remote)
      assert.equal(result.conflicts.length, 1)
      let counter = 0
      const merged = mergeKeepingBoth(base, local, remote, () => `copy-${++counter}`, '（副本）')
      assert.ok(merged.some(item => item.title === '远端修改（副本）'))
    }],
    ['remote-only addition is merged', () => {
      const base = demo()
      const local = demo()
      const remote = demo()
      const extra = JSON.parse(JSON.stringify(demo()[0]))
      extra.id = 'remote-only'
      extra.title = '云端新增'
      remote.push(extra)
      const result = mergeProjectDocuments(base, local, remote)
      assert.ok(result.merged.some(item => item.id === 'remote-only'))
      assert.equal(result.conflicts.length, 0)
    }],
    ['remote version decision handles echo, duplicate, order and dirty state', () => {
      const local = demo()
      const ack = demo()
      assert.equal(decideRemoteUpdate({ baseVersion: 3, incomingVersion: 3, incomingProjects: demo(), localProjects: local, ackProjects: ack, localDirty: false }), 'ignore')
      assert.equal(decideRemoteUpdate({ baseVersion: 3, incomingVersion: 2, incomingProjects: demo(), localProjects: local, ackProjects: ack, localDirty: true }), 'ignore')
      assert.equal(decideRemoteUpdate({ baseVersion: 3, incomingVersion: 4, incomingProjects: demo(), localProjects: local, ackProjects: ack, localDirty: false }), 'ack')
      const remote = demo()
      remote[0].title = '远端'
      assert.equal(decideRemoteUpdate({ baseVersion: 3, incomingVersion: 4, incomingProjects: remote, localProjects: local, ackProjects: ack, localDirty: true }), 'conflict')
      assert.equal(decideRemoteUpdate({ baseVersion: 3, incomingVersion: 4, incomingProjects: remote, localProjects: local, ackProjects: ack, localDirty: false }), 'apply')
    }],
    ['cloud draft is per-user and detects concurrent tab writes', () => {
      globalThis.window.localStorage.clear()
      globalThis.window.sessionStorage.clear()
      const projectsA = [demo()[0]]
      const projectsB = [demo()[1]]
      const draftA = { schemaVersion: 1, userId: 'u1', baseVersion: 0, localRev: 1, savedAt: '', writerTabId: 'tabA', stamp: '', projects: projectsA }
      const first = writeDraft(draftA, null)
      assert.equal(first.ok, true)
      assert.ok(first.draft.stamp)
      assert.ok(globalThis.window.localStorage.getItem(CLOUD_DRAFT_PREFIX + 'u1'))
      const read = readDraft('u1')
      assert.equal(read.corrupt, false)
      assert.deepEqual(read.draft.projects, projectsA)

      const draftB = { ...draftA, writerTabId: 'tabB', projects: projectsB }
      const conflict = writeDraft(draftB, null)
      assert.equal(conflict.ok, false)
      assert.ok(conflict.conflict)
      assert.deepEqual(conflict.conflict.projects, projectsA)

      const sameAgain = writeDraft({ ...draftB, projects: projectsA }, null)
      assert.equal(sameAgain.ok, true)

      assert.equal(readDraft('u2').draft, null)
      assert.equal(clearDraft('u1', 'wrong-stamp'), false)
      assert.equal(clearDraft('u1', readDraft('u1').draft.stamp), true)
      assert.equal(readDraft('u1').draft, null)
    }],
    ['cloud ack keeps the highest version and emergency draft round-trips', () => {
      globalThis.window.localStorage.clear()
      const ackV2 = { schemaVersion: 1, userId: 'u1', version: 2, updatedAt: '2026-12-02T00:00:00Z', projects: [demo()[0]] }
      const ackV1 = { ...ackV2, version: 1 }
      assert.equal(writeAck(ackV2).ok, true)
      assert.equal(writeAck(ackV1).ok, true)
      assert.equal(readAck('u1').ack.version, 2)

      const draft = { schemaVersion: 1, userId: 'u1', baseVersion: 2, localRev: 4, savedAt: '', writerTabId: 'tabA', stamp: '', projects: [demo()[1]] }
      assert.equal(writeEmergencyDraft(draft).ok, true)
      const emergency = readEmergencyDraft('u1', 'tabA')
      assert.equal(emergency.corrupt, false)
      assert.deepEqual(emergency.draft.projects, draft.projects)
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
