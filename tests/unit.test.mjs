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
    path.join(root, 'src', 'lib', 'widgets.ts'),
    path.join(root, 'src', 'lib', 'plan.ts'),
    path.join(root, 'src', 'lib', 'schedulePlan.ts'),
    path.join(root, 'src', 'lib', 'interrupt.ts'),
    path.join(root, 'src', 'lib', 'inboxTransfer.ts'),
    path.join(root, 'src', 'lib', 'reviews.ts'),
    path.join(root, 'src', 'lib', 'statsPeriod.ts'),
    path.join(root, 'src', 'lib', 'statsMetrics.ts'),
    path.join(root, 'src', 'lib', 'ai', 'types.ts'),
    path.join(root, 'src', 'lib', 'ai', 'retention.ts'),
    path.join(root, 'src', 'lib', 'overdue.ts'),
    path.join(root, 'src', 'lib', 'meta.ts'),
    path.join(root, 'src', 'lib', 'checkin.ts'),
    path.join(root, 'src', 'lib', 'ai', 'checkinWrites.ts'),
    path.join(root, 'src', 'lib', 'checklist.ts'),
    path.join(root, 'src', 'lib', 'reorder.ts'),
    path.join(root, 'src', 'lib', 'timer.ts'),
    path.join(root, 'src', 'lib', 'validation.ts'),
    path.join(root, 'src', 'lib', 'actualHours.ts'),
    path.join(root, 'src', 'lib', 'templateDraft.ts'),
    path.join(root, 'src', 'lib', 'storageStats.ts'),
    path.join(root, 'src', 'lib', 'tombstones.ts'),
    path.join(root, 'src', 'lib', 'summaries.ts'),
    path.join(root, 'src', 'lib', 'dataCleanup.ts'),
    path.join(root, 'src', 'lib', 'legacyCleanup.ts'),
    path.join(root, 'src', 'lib', 'restoreCopy.ts'),
    path.join(root, 'src', 'lib', 'pomodoro.ts'),
    path.join(root, 'src', 'lib', 'navigation.ts'),
    path.join(root, 'src', 'lib', 'template.ts'),
    path.join(root, 'src', 'lib', 'focusCredit.ts'),
    path.join(root, 'src', 'lib', 'backupReminder.ts'),
    path.join(root, 'src', 'lib', 'account.ts'),
    path.join(root, 'src', 'lib', 'androidPlan.ts'),
    path.join(root, 'src', 'lib', 'webPush.ts'),
    path.join(root, 'src', 'lib', 'pushApi.ts'),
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
  const { effectiveQuadrant, greetingForHour, intervalError, safeResourceHref, taskSlots, taskTimeError, addTaskSlot, removeTaskSlot, replaceTaskSlot, withTaskSlots, pickTodayFocus, todayWidgetSnapshot } = require(path.join(outDir, 'lib', 'plan.js'))
  const { findScheduleConflict } = require(path.join(outDir, 'lib', 'schedulePlan.js'))
  const { checkinDayInfo, checkinLimitReached, checkinRange, countRecords, isCheckinActive } = require(path.join(outDir, 'lib', 'checkin.js'))
  const { createCheckinTaskInDocument, deleteCheckinTaskFromDocument } = require(path.join(outDir, 'lib', 'ai', 'checkinWrites.js'))
  const { addSubtaskNode, allSubtasksDone, countSubtasks, moveSubtaskNode, relocateSubtask, removeSubtaskNode, subtaskBoxState, taskBoxState, toggleSubtaskTree, updateSubtaskTitle } = require(path.join(outDir, 'lib', 'checklist.js'))
  const { moveItemBy, moveItemTo } = require(path.join(outDir, 'lib', 'reorder.js'))
  const { resolveActiveTimers } = require(path.join(outDir, 'lib', 'timer.js'))
  const { projectDateError, stageDateError, validateProjectDateRanges } = require(path.join(outDir, 'lib', 'validation.js'))
  const { formatHours, manualActualHours, timedHours, totalActualHours } = require(path.join(outDir, 'lib', 'actualHours.js'))
  const { weekStartOf, weeklyReviewSummary } = require(path.join(outDir, 'lib', 'reviews.js'))
  const { periodFor, shiftAnchor, previousPeriod, nextPeriod, recentPeriods } = require(path.join(outDir, 'lib', 'statsPeriod.js'))
  const { computePeriodMetrics, comparePeriods } = require(path.join(outDir, 'lib', 'statsMetrics.js'))
  const { aiUsageDaySource, aiUsageRawCutoff, canCleanupAiUsageDay, isAiUsageRawDay, subtractUtcMonths, utcDateString } = require(path.join(outDir, 'lib', 'ai', 'retention.js'))
  const { countOverdueMarks, isDemoOnlyOverdueHistory, mergeImportedOverdueMarks, mergeOverdueMarks, mergeRestoredOverdueMarks, recordOverdueTasks, resetDemoKeepingHistory } = require(path.join(outDir, 'lib', 'overdue.js'))
  const { clearMetaTaskRefs, defaultPlanMeta, getPlanMeta, upsertPlanMeta, migrateLegacyReviews } = require(path.join(outDir, 'lib', 'meta.js'))
  const { analyzeProjects, analyzeLocalStorage, readStorageEstimate, describeStorageEntry, formatBytes, sizeLevel, utf8Bytes, SIZE_NOTICE_BYTES, SIZE_WARNING_BYTES, SIZE_DANGER_BYTES } = require(path.join(outDir, 'lib', 'storageStats.js'))
  const { applyCleanup, previewCleanup } = require(path.join(outDir, 'lib', 'dataCleanup.js'))
  const { addTombstones, filterTombstonedMeta, mergeTombstones, pruneTombstones } = require(path.join(outDir, 'lib', 'tombstones.js'))
  const { stripLegacyCleanupLogs } = require(path.join(outDir, 'lib', 'legacyCleanup.js'))
  const { parseStoredProjects } = require(path.join(outDir, 'lib', 'restoreCopy.js'))
  const { createActivePomodoro, nextPhase, normalizePomodoroSettings, phaseMinutes, upcomingPhase } = require(path.join(outDir, 'lib', 'pomodoro.js'))
  const { PAGE_PARENTS, PAGE_TITLES, isPrimaryPage, isSecondaryPage, normalizePage, pageFromHash } = require(path.join(outDir, 'lib', 'navigation.js'))
  const { buildProjectFromTemplate } = require(path.join(outDir, 'lib', 'template.js'))
  const { activeFocusSeconds, applyFocusSession, removeFocusSession } = require(path.join(outDir, 'lib', 'focusCredit.js'))
  const { backupDaysSince, shouldShowBackupReminder } = require(path.join(outDir, 'lib', 'backupReminder.js'))
  const { isDirectAccountSwitch, isInteractiveInitialLogin } = require(path.join(outDir, 'lib', 'account.js'))
  const { buildPushDeepLink, buildPushMessage, collectPushReminders, isValidPushEndpoint, isValidVapidPublicKey, parsePushSubscription, parsePushTarget, parsePushTargetMessage, stripPushQuery, urlBase64ToUint8Array } = require(path.join(outDir, 'lib', 'webPush.js'))
  const { PushApiError, removePushSubscription, submitPushSubscription } = require(path.join(outDir, 'lib', 'pushApi.js'))
  const demo = () => JSON.parse(JSON.stringify(demoProjects))
  const PUSH_P256 = 'BEK85iMwdQhc1Irph4rf83uVxeoIWcIaBM0YglNKdm3RxuED4QxlD3fdGeKvGdNPkx69A5gJKdcU2ZDDz6LnZjk'
  const PUSH_AUTH = 'BwcHBwcHBwcHBwcHBwcHBw'
  const metaProject = meta => ({
    id: '__planflow_meta__', title: 'PlanFlow 计划数据', description: '', category: '系统', color: '#6d75df',
    priority: 'low', status: 'archived', startDate: '', endDate: '', stages: [], isSystem: true, planflowMeta: meta,
  })
  const time_entry_fixture = (id, project) => ({
    id, taskId: project.stages[0].tasks[0].id, projectId: project.id, stageId: project.stages[0].id,
    startedAt: '2026-01-10T10:00:00.000Z', endedAt: '2026-01-10T11:00:00.000Z', seconds: 3600,
  })
  const statsTask = (id, extra = {}) => ({
    id, title: id, description: '', status: 'todo', priority: 'medium', startDate: '', dueDate: '',
    estimatedHours: 0, completionCriteria: '', steps: [], cautions: [], subtasks: [], notes: [], resources: [], ...extra,
  })
  const statsProject = (id, tasks, extra = {}) => ({
    id, title: id, description: '', category: '', color: '#6d75df', priority: 'medium', status: 'active',
    startDate: '', endDate: '', stages: [{ id: `${id}-s`, title: '阶段', description: '', startDate: '', endDate: '', tasks }],
    ...extra,
  })
  const statsMetrics = (overrides = {}) => ({
    completedCount: 0, dueCount: 0, completedByEndCount: 0, completionDenominator: 0, completionRate: null,
    plannedHours: 0, timerHours: 0, focusHours: 0, actualHours: 0, ...overrides,
  })

  const task = (id, overrides = {}) => ({
    id, title: id, description: '', status: 'todo', priority: 'medium',
    startDate: '', dueDate: '', estimatedHours: 1, completionCriteria: '',
    steps: [], cautions: [], subtasks: [], notes: [], resources: [], ...overrides,
  })
  const project = (id, tasks, overrides = {}) => ({
    id, title: id, description: '', category: '', color: '#6d75df', priority: 'medium',
    status: 'active', startDate: '', endDate: '', stages: [{ id: `${id}-s`, title: '阶段', description: '', startDate: '', endDate: '', tasks }],
    ...overrides,
  })

  const {planInsert,capacity,applyShifts} = require(path.join(outDir,'lib','interrupt.js'))
  const slot = (start,end) => ({start:'2026-12-22T'+start,end:'2026-12-22T'+end})
  const {transferInboxTask}=require(path.join(outDir,'lib','inboxTransfer.js'))
  const {captureTask}=require(path.join(outDir,'lib','inbox.js'))
  const {normalizeDays,homeDays,occurrence,timing}=require(path.join(outDir,'lib','importantDays.js'))
  const [event]=normalizeDays([{id:'event',title:'考试',date:'2024-01-31',repeat:'monthly',showOnHome:'true',pinned:true}])
  const tests = [
    ['important day push requires opt-in, scheduled time and matching day',()=>{
      const doc=upsertPlanMeta([],{...defaultPlanMeta(),importantDays:[event,{...event,id:'push',pushEnabled:true,reminderDays:[3]}]})
      const collect=(time,day='2024-01-28')=>collectPushReminders(doc,day,{localTime:time})
      assert.equal(collect('08:59').length,0)
      assert.equal(collect('09:00','2024-01-29').length,0)
      const notices=collect('09:00')
      assert.equal(notices.length,1)
      assert.equal(buildPushMessage(notices[0]).data.page,'important-days')
      assert.equal(collectPushReminders(doc,'2024-01-28',{pagesOnly:true}).length,0)
    }],
    ['important days require explicit home opt-in and exclude archived items',()=>{
      const visible={...event,showOnHome:true}
      assert.deepEqual(homeDays([event,visible,{...visible,archived:true}],'2024-02-01'),[visible])
    }],
    ['lunar recurrence preserves month/day and falls back when leap month is absent',()=>{
      const d={...event,repeat:'lunar',date:'2024-02-10'}
      assert.equal(occurrence(d,'2025-01-01'),'2025-01-29')
      assert.equal(occurrence(d,'2025-01-30'),'2026-02-17')
      assert.equal(occurrence({...d,date:'2025-07-25'},'2026-01-01'),occurrence({...d,date:'2025-06-25'},'2026-01-01'))
    }],
    ['weekday display excludes weekends and keeps calendar reminder offsets',()=>{
      const d={...event,repeat:'none',date:'2026-12-28',weekdaysOnly:true,reminderDays:[3]}
      assert.equal(timing(d,'2026-12-25').label,'还有 1 个工作日')
      assert.equal(timing(d,'2026-12-25').reminder,'还有 3 天')
      assert.equal(timing(d,'2026-12-21').label,'还有 5 个工作日')
      assert.equal(timing(d,d.date).label,'就是今天')
    }],
    ['important days preserve recurring anchors across month ends and leap years',()=>{
      assert.equal(occurrence(event,'2024-02-01'),'2024-02-29')
      assert.equal(occurrence(event,'2024-03-01'),'2024-03-31')
      assert.equal(occurrence({...event,date:'2024-02-29',repeat:'yearly'},'2025-02-01'),'2025-02-28')
      assert.equal(occurrence({...event,repeat:'weekly'},'2024-02-01'),'2024-02-07')
      assert.equal(timing(event,'2024-02-29').label,'就是今天')
      assert.equal(timing({...event,mode:'countup',includeStartDay:true,milestones:[2]},'2024-02-01').reminder,'第 2 天')
      assert.equal(timing({...event,repeat:'none'},'2024-02-01').label,'已过 1 天')
    }],
    ['important days merge independent edits and suppress deleted copies',()=>{
      const doc=(importantDays,tombstones=[])=>upsertPlanMeta([],{...defaultPlanMeta(),importantDays,tombstones})
      const base=doc([event])
      const local=doc([],[{kind:'importantDay',id:event.id,deletedAt:new Date().toISOString()}])
      const remote=doc([{...event,title:'modified'},{...event,id:'second'}])
      const result=mergeProjectDocuments(base,local,remote,()=> 'copy')
      assert.deepEqual(getPlanMeta(result.merged).importantDays.map(d=>d.id),['second'])
    }],
    ['inbox transfer preserves identity, slots and history and rejects invalid destinations',()=>{
      const t=withTaskSlots(task('capture',{capturedOn:'2026-12-22',actualHours:2}),[slot('09:00','10:00')])
      const list=captureTask([project('work',[])],t)
      const next=transferInboxTask(list,t.id,'work','work-s').projects
      assert.deepEqual(next[0].stages[0].tasks,[t])
      assert.equal(next[1].stages[0].tasks.length,0)
      assert.ok(transferInboxTask(next,t.id,'work','work-s').error)
      assert.ok(transferInboxTask(list,t.id,'work','missing').error)
      assert.ok(transferInboxTask([...list,metaProject({activeTimer:{taskId:t.id}})],t.id,'work','work-s').error)
    }],
    ['urgent insertion splits work, consumes gaps and reverses without losing edits',()=>{
      const list=[project('p',[withTaskSlots(task('a'),[slot('09:00','10:30')]),withTaskSlots(task('b'),[slot('10:30','11:30')])])]
      const {changes}=planInsert(list,slot('09:40','10:10'))
      assert.deepEqual(changes[0].after,[slot('09:00','09:40'),slot('10:10','11:00')])
      assert.deepEqual(changes[1].after,[slot('11:00','12:00')])
      assert.deepEqual(applyShifts(applyShifts(list,changes),changes,true),list)
      assert.equal(capacity(list,'2026-12-22','09:00','12:00').free,30)
    }],
    ['urgent insertion respects fixed and completed slots and day boundary',()=>{
      for(const flag of [{timeLocked:true},{status:'done'}]){
        const list=[project('p',[withTaskSlots(task('a'),[slot('09:00','10:00')]),withTaskSlots(task('b',flag),[slot('10:00','11:00')])])]
        assert.ok(planInsert(list,slot('09:40','10:10')).error)
        assert.deepEqual(planInsert(list,slot('09:40','09:55')).changes[0].after,[slot('09:00','09:40'),slot('11:00','11:20')])
      }
      assert.ok(planInsert([project('p',[withTaskSlots(task('a'),[slot('23:00','23:55')])])],slot('23:15','23:30')).error)
    }],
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
    ['resource links allow only web and mail protocols', () => {
      assert.equal(safeResourceHref('https://example.com/a'), 'https://example.com/a')
      assert.equal(safeResourceHref('http://example.com'), 'http://example.com')
      assert.equal(safeResourceHref('mailto:test@example.com'), 'mailto:test@example.com')
      assert.equal(safeResourceHref('javascript:alert(1)'), null)
      assert.equal(safeResourceHref('data:text/html,<script>alert(1)</script>'), null)
      assert.equal(safeResourceHref('D:\data\file.pdf'), null)
      assert.equal(safeResourceHref(''), null)
    }],
    ['greeting follows local time of day', () => {
      assert.equal(greetingForHour(4), '夜深了')
      assert.equal(greetingForHour(8), '早上好')
      assert.equal(greetingForHour(13), '下午好')
      assert.equal(greetingForHour(20), '晚上好')
    }],
    ['review week starts on Monday', () => {
      assert.equal(weekStartOf('2026-12-02'), '2026-11-30')
      assert.equal(weekStartOf('2026-11-30'), '2026-11-30')
      assert.equal(weekStartOf('2026-12-06'), '2026-11-30')
      assert.equal(weekStartOf('2026-12-07'), '2026-12-07')
    }],
    ['stats week periods use Monday and left-closed right-open boundaries', () => {
      const week = periodFor('week', '2026-12-02', '2026-12-02')
      assert.equal(week.kind, 'week')
      assert.equal(week.start, '2026-11-30')
      assert.equal(week.endExclusive, '2026-12-07')
      assert.equal(week.days, 7)
      assert.equal(week.label, '2026-11-30 ~ 2026-12-06')
      assert.equal(week.isCurrent, true)
      assert.equal(periodFor('week', '2026-12-06', '2026-12-06').start, '2026-11-30')
      assert.equal(periodFor('week', '2026-12-07', '2026-12-07').start, '2026-12-07')
      assert.equal(periodFor('week', '2026-11-30', '2026-12-06').isCurrent, true)
      assert.equal(periodFor('week', '2026-11-30', '2026-12-07').isCurrent, false)
    }],
    ['stats month periods handle month, year and leap boundaries', () => {
      const jan = periodFor('month', '2026-01-15', '2026-01-15')
      assert.equal(jan.start, '2026-01-01')
      assert.equal(jan.endExclusive, '2026-02-01')
      assert.equal(jan.days, 31)
      assert.equal(jan.label, '2026-01')
      assert.equal(jan.isCurrent, true)
      const dec = periodFor('month', '2026-12-31', '2026-12-31')
      assert.equal(dec.start, '2026-12-01')
      assert.equal(dec.endExclusive, '2027-01-01')
      assert.equal(dec.days, 31)
      const leap = periodFor('month', '2024-02-10', '2024-02-10')
      assert.equal(leap.endExclusive, '2024-03-01')
      assert.equal(leap.days, 29)
      const common = periodFor('month', '2026-02-10', '2026-02-10')
      assert.equal(common.endExclusive, '2026-03-01')
      assert.equal(common.days, 28)
      const weekAcrossYear = periodFor('week', '2026-12-31', '2026-12-31')
      assert.equal(weekAcrossYear.start, '2026-12-28')
      assert.equal(weekAcrossYear.endExclusive, '2027-01-04')
      assert.equal(weekAcrossYear.days, 7)
    }],
    ['stats periods move by week and month', () => {
      assert.equal(shiftAnchor('week', '2026-12-02', 1), '2026-12-07')
      assert.equal(shiftAnchor('week', '2026-12-02', -1), '2026-11-23')
      assert.equal(shiftAnchor('month', '2026-12-15', 1), '2027-01-01')
      assert.equal(shiftAnchor('month', '2026-01-15', -1), '2025-12-01')
      const week = periodFor('week', '2026-12-02', '2026-12-02')
      const previous = previousPeriod(week, '2026-12-02')
      assert.equal(previous.start, '2026-11-23')
      assert.equal(previous.endExclusive, '2026-11-30')
      const next = nextPeriod(week, '2026-12-02')
      assert.equal(next.start, '2026-12-07')
      assert.equal(next.endExclusive, '2026-12-14')
    }],
    ['stats recent periods end at the selected period', () => {
      const weeks = recentPeriods('week', '2026-12-02', 3, '2026-12-02')
      assert.deepEqual(weeks.map(period => period.start), ['2026-11-16', '2026-11-23', '2026-11-30'])
      assert.equal(weeks[2].isCurrent, true)
      const months = recentPeriods('month', '2026-12-15', 3, '2026-12-15')
      assert.deepEqual(months.map(period => period.start), ['2026-10-01', '2026-11-01', '2026-12-01'])
      assert.deepEqual(recentPeriods('week', '2026-12-02', 0, '2026-12-02'), [])
      assert.deepEqual(recentPeriods('week', '2026-12-02', -2, '2026-12-02'), [])
      assert.deepEqual(recentPeriods('week', '2026-12-02', Number.NaN, '2026-12-02'), [])
    }],
    ['stats periods safely fall back for invalid input', () => {
      const fallback = periodFor('week', 'not-a-date', '2026-12-08')
      assert.equal(fallback.start, '2026-12-07')
      assert.equal(fallback.endExclusive, '2026-12-14')
      assert.equal(fallback.days, 7)
      const invalidKind = periodFor('quarter', '2026-12-02', '2026-12-02')
      assert.equal(invalidKind.kind, 'week')
      assert.equal(isDateString(shiftAnchor('week', 'bad', Number.NaN)), true)
      assert.equal(isDateString(shiftAnchor('month', 'bad', Number.POSITIVE_INFINITY)), true)
      const current = periodFor('week', 'bad', 'bad')
      assert.equal(isDateString(current.start), true)
      assert.equal(isDateString(current.endExclusive), true)
      assert.ok(current.days > 0)
      const recent = recentPeriods('month', 'bad', 2, 'bad')
      assert.equal(recent.length, 2)
      assert.ok(recent.every(period => isDateString(period.start) && isDateString(period.endExclusive)))
    }],
    ['stats metrics count completions and due-date completion rate within period', () => {
      const period = periodFor('week', '2026-12-02', '2026-12-02')
      const projects = [statsProject('project', [
        statsTask('t1', { dueDate: '2026-12-02', completedAt: '2026-12-03', estimatedHours: 2 }),
        statsTask('t2', { dueDate: '2026-12-06', completedAt: '2026-11-29', estimatedHours: 3 }),
        statsTask('t3', { dueDate: '2026-12-07', completedAt: '2026-12-07', estimatedHours: 4 }),
        statsTask('t4', { dueDate: '2026-12-01', completedAt: '2026-12-08', estimatedHours: 4 }),
        statsTask('t5', { completedAt: '2026-12-04', estimatedHours: 1 }),
      ])]
      const metrics = computePeriodMetrics(projects, [], [], period)
      assert.equal(metrics.completedCount, 2)
      assert.equal(metrics.dueCount, 3)
      assert.equal(metrics.completedByEndCount, 2)
      assert.equal(metrics.completionDenominator, 3)
      assert.equal(metrics.completionRate, 66.667)
      assert.equal(metrics.plannedHours, 9)
    }],
    ['stats metrics total timer and focus hours by endedAt without manual or task totals', () => {
      const period = periodFor('week', '2026-12-02', '2026-12-02')
      const entries = [
        { id: 'e1', endedAt: '2026-11-30T10:00:00', seconds: 3600 },
        { id: 'e2', endedAt: '2026-12-07T00:00:00', seconds: 9999 },
        { id: 'e3', endedAt: '2026-12-01T10:00:00', seconds: 1800 },
        { id: 'e4', endedAt: 'bad', seconds: 9999 },
        { id: 'e5', endedAt: '2026-12-02T10:00:00', seconds: 7200 },
      ]
      const focusSessions = [
        { id: 'f1', mode: 'focus', endedAt: '2026-12-01T11:00:00', seconds: 1500, minutes: 25, completed: true },
        { id: 'f2', mode: 'short', endedAt: '2026-12-02T11:00:00', seconds: 300, minutes: 5, completed: true },
        { id: 'f3', mode: 'focus', endedAt: '2026-12-03T11:00:00', minutes: 25, completed: true },
        { id: 'f4', mode: 'focus', endedAt: '2026-12-04T11:00:00', minutes: 25, completed: false },
        { id: 'f5', mode: 'focus', endedAt: '2026-12-07T00:00:00', seconds: 9999, minutes: 25, completed: true },
        { id: 'f6', mode: 'focus', endedAt: '2026-12-05T11:00:00', seconds: 0, minutes: 25, completed: true },
      ]
      const projects = [statsProject('project', [statsTask('t1', { actualHours: 100, manualActualHours: 50 })])]
      const metrics = computePeriodMetrics(projects, entries, focusSessions, period)
      assert.equal(metrics.timerHours, 3.5)
      assert.equal(metrics.focusHours, 0.833)
      assert.equal(metrics.actualHours, 4.333)
    }],
    ['stats metrics include archived projects but exclude system and template projects', () => {
      const period = periodFor('week', '2026-12-02', '2026-12-02')
      const archived = statsProject('archived', [
        statsTask('archived-task', { dueDate: '2026-12-02', completedAt: '2026-12-02', estimatedHours: 2 }),
      ], { status: 'archived' })
      const system = statsProject('system', [
        statsTask('system-task', { dueDate: '2026-12-02', completedAt: '2026-12-02', estimatedHours: 9 }),
      ], { isSystem: true })
      const template = statsProject('template', [
        statsTask('template-task', { dueDate: '2026-12-02', completedAt: '2026-12-02', estimatedHours: 9 }),
      ], { isTemplate: true })
      const metrics = computePeriodMetrics([archived, system, template], [], [], period)
      assert.equal(metrics.completedCount, 1)
      assert.equal(metrics.dueCount, 1)
      assert.equal(metrics.completedByEndCount, 1)
      assert.equal(metrics.completionDenominator, 1)
      assert.equal(metrics.completionRate, 100)
      assert.equal(metrics.plannedHours, 2)
    }],
    ['stats completion rate uses completed tasks plus unfinished due tasks', () => {
      const period = periodFor('week', '2026-12-02', '2026-12-02')
      const metrics = computePeriodMetrics([statsProject('project', [
        statsTask('completed-outside-due', { completedAt: '2026-12-02', dueDate: '2026-12-10' }),
        statsTask('completed-inside-due', { completedAt: '2026-12-03', dueDate: '2026-12-04' }),
        statsTask('due-incomplete', { dueDate: '2026-12-05' }),
        statsTask('due-completed-late', { dueDate: '2026-12-06', completedAt: '2026-12-08' }),
        statsTask('completed-before-period', { completedAt: '2026-11-29', dueDate: '2026-12-03' }),
      ])], [], [], period)
      assert.equal(metrics.completedCount, 2)
      assert.equal(metrics.dueCount, 4)
      assert.equal(metrics.completedByEndCount, 2)
      assert.equal(metrics.completionDenominator, 4)
      assert.equal(metrics.completionRate, 50)
      assert.ok(metrics.completionRate > 0 && metrics.completionRate <= 100)
    }],
    ['stats completion rate handles boundaries and deduplicates task ids', () => {
      const period = periodFor('week', '2026-12-02', '2026-12-02')
      const boundary = computePeriodMetrics([statsProject('project', [
        statsTask('completed-start', { completedAt: '2026-11-30' }),
        statsTask('completed-end', { completedAt: '2026-12-07' }),
        statsTask('due-start', { dueDate: '2026-11-30' }),
        statsTask('due-end', { dueDate: '2026-12-07' }),
      ])], [], [], period)
      assert.equal(boundary.completedCount, 1)
      assert.equal(boundary.dueCount, 1)
      assert.equal(boundary.completionDenominator, 2)
      assert.equal(boundary.completionRate, 50)

      const duplicate = computePeriodMetrics([statsProject('project', [
        statsTask('duplicate-id', { completedAt: '2026-12-02' }),
        statsTask('duplicate-id', { dueDate: '2026-12-03' }),
      ])], [], [], period)
      assert.equal(duplicate.completedCount, 1)
      assert.equal(duplicate.completionDenominator, 1)
      assert.equal(duplicate.completionRate, 100)
      assert.ok(duplicate.completionRate <= 100)
    }],
    ['stats completion rate is null when the denominator is zero', () => {
      const period = periodFor('week', '2026-12-02', '2026-12-02')
      const metrics = computePeriodMetrics([statsProject('project', [
        statsTask('completed-before-period', { completedAt: '2026-11-29', dueDate: '2026-12-03' }),
      ])], [], [], period)
      assert.equal(metrics.completedCount, 0)
      assert.equal(metrics.dueCount, 1)
      assert.equal(metrics.completedByEndCount, 1)
      assert.equal(metrics.completionDenominator, 0)
      assert.equal(metrics.completionRate, null)
    }],
    ['stats metrics return empty values for empty and invalid data', () => {
      const period = periodFor('week', '2026-12-02', '2026-12-02')
      assert.deepEqual(computePeriodMetrics([], [], [], period), statsMetrics())
      const invalidTask = computePeriodMetrics([
        statsProject('project', [statsTask('bad', { dueDate: 'bad', completedAt: 'bad', estimatedHours: Number.NaN })]),
      ], [{ endedAt: 'bad', seconds: Number.NaN }], [{ mode: 'focus', endedAt: 'bad', seconds: Number.NaN }], period)
      assert.deepEqual(invalidTask, statsMetrics())
      assert.deepEqual(computePeriodMetrics([], [], [], {
        kind: 'week', start: 'bad', endExclusive: 'bad', label: '', days: 0, isCurrent: false,
      }), statsMetrics())
    }],
    ['stats comparison computes deltas, percentage points and equal-length percentages', () => {
      const currentPeriod = periodFor('week', '2026-11-23', '2026-12-08')
      const previous = previousPeriod(currentPeriod, '2026-12-08')
      const current = statsMetrics({ completedCount: 5, dueCount: 4, completedByEndCount: 2, completionRate: 50, plannedHours: 12, timerHours: 5, focusHours: 3, actualHours: 8 })
      const prior = statsMetrics({ completedCount: 3, dueCount: 4, completedByEndCount: 1, completionRate: 25, plannedHours: 10, timerHours: 4, focusHours: 2, actualHours: 6 })
      const comparison = comparePeriods(current, prior, currentPeriod, previous)
      assert.equal(comparison.allowed, true)
      assert.equal(comparison.equalLength, true)
      assert.equal(comparison.currentInProgress, false)
      assert.equal(comparison.metrics.completedCount.absolute, 2)
      assert.equal(comparison.metrics.completedCount.percent, 66.667)
      assert.equal(comparison.metrics.completionRate.absolute, 25)
      assert.equal(comparison.metrics.completionRate.percent, null)
      assert.equal(comparison.metrics.completionRate.unit, 'percentage-point')
      assert.equal(comparison.metrics.plannedHours.absolute, 2)
      assert.equal(comparison.metrics.plannedHours.percent, 20)
      assert.equal(comparison.metrics.timerHours.absolute, 1)
      assert.equal(comparison.metrics.timerHours.percent, 25)
      assert.equal(comparison.metrics.focusHours.absolute, 1)
      assert.equal(comparison.metrics.focusHours.percent, 50)
      assert.equal(comparison.metrics.actualHours.absolute, 2)
      assert.equal(comparison.metrics.actualHours.percent, 33.333)
    }],
    ['stats comparison skips in-progress, unequal months, zero baselines and null rates', () => {
      const current = statsMetrics({ completedCount: 5, dueCount: 4, completedByEndCount: 2, completionRate: 50, plannedHours: 12, timerHours: 5, focusHours: 3, actualHours: 8 })
      const prior = statsMetrics({ completedCount: 3, dueCount: 4, completedByEndCount: 1, completionRate: 25, plannedHours: 10, timerHours: 4, focusHours: 2, actualHours: 6 })
      const inProgressPeriod = periodFor('week', '2026-12-02', '2026-12-02')
      const inProgress = comparePeriods(current, prior, inProgressPeriod, previousPeriod(inProgressPeriod, '2026-12-02'))
      assert.equal(inProgress.allowed, false)
      assert.equal(inProgress.currentInProgress, true)
      assert.equal(inProgress.metrics.completedCount.current, 5)
      assert.equal(inProgress.metrics.completedCount.previous, 3)
      assert.equal(inProgress.metrics.completedCount.absolute, null)
      assert.equal(inProgress.metrics.completedCount.percent, null)

      const february = periodFor('month', '2026-02-15', '2026-03-01')
      const january = previousPeriod(february, '2026-03-01')
      const unequal = comparePeriods(current, prior, february, january)
      assert.equal(unequal.allowed, true)
      assert.equal(unequal.equalLength, false)
      assert.equal(unequal.metrics.plannedHours.absolute, 2)
      assert.equal(unequal.metrics.plannedHours.percent, null)

      const historical = periodFor('week', '2026-11-23', '2026-12-08')
      const zeroBase = comparePeriods(current, statsMetrics({ completedCount: 0 }), historical, previousPeriod(historical, '2026-12-08'))
      assert.equal(zeroBase.metrics.completedCount.absolute, 5)
      assert.equal(zeroBase.metrics.completedCount.percent, null)

      const nullRates = comparePeriods(statsMetrics(), statsMetrics(), historical, previousPeriod(historical, '2026-12-08'))
      assert.equal(nullRates.metrics.completionRate.absolute, null)
      assert.equal(nullRates.metrics.completionRate.percent, null)
    }],
    ['AI retention policy uses UTC months, source selection and cleanup guards', () => {
      const now = new Date('2026-12-08T10:00:00.000Z')
      assert.equal(utcDateString(subtractUtcMonths(new Date('2026-08-31T00:00:00.000Z'), 6)), '2026-02-28')
      assert.equal(utcDateString(subtractUtcMonths(new Date('2024-08-31T00:00:00.000Z'), 6)), '2024-02-29')
      assert.equal(aiUsageRawCutoff(now), '2026-06-08')
      assert.equal(isAiUsageRawDay('2026-06-08', now), true)
      assert.equal(isAiUsageRawDay('2026-06-07', now), false)
      assert.equal(aiUsageDaySource('2026-12-07', now, false), 'events')
      assert.equal(aiUsageDaySource('2026-06-07', now, true), 'daily')
      assert.equal(aiUsageDaySource('2026-06-07', now, false), 'events')

      const rollup = (extra = {}) => ({
        usageDate: '2026-06-07', status: 'completed', attempts: 1,
        sourceEvents: 3, aggregatedRows: 2, cleanedEvents: 0,
        lastError: null, startedAt: null, completedAt: null, cleanedAt: null, ...extra,
      })
      assert.equal(canCleanupAiUsageDay({ day: '2026-06-07', now, rollup: null, currentEventCount: 3 }).reason, 'rollup_missing')
      assert.equal(canCleanupAiUsageDay({ day: '2026-12-07', now, rollup: rollup(), currentEventCount: 3 }).reason, 'inside_retention')
      assert.equal(canCleanupAiUsageDay({ day: '2026-06-07', now, rollup: rollup({ status: 'running' }), currentEventCount: 3 }).reason, 'rollup_incomplete')
      assert.equal(canCleanupAiUsageDay({ day: '2026-06-07', now, rollup: rollup({ cleanedAt: '2026-12-07T00:00:00.000Z' }), currentEventCount: 3 }).reason, 'already_cleaned')
      assert.equal(canCleanupAiUsageDay({ day: '2026-06-07', now, rollup: rollup(), currentEventCount: 4 }).reason, 'source_changed')
      assert.equal(canCleanupAiUsageDay({ day: '2026-06-07', now, rollup: rollup(), currentEventCount: 3 }).ok, true)
    }],
    ['overdue marks record first detection and survive later task changes', () => {
      const today = '2026-12-08'
      const now = '2026-12-08T10:00:00.000Z'
      const active = statsProject('active', [
        statsTask('overdue-active', { dueDate: '2026-12-01' }),
        statsTask('due-today', { dueDate: '2026-12-08' }),
        statsTask('future', { dueDate: '2026-12-09' }),
        statsTask('no-date'),
        statsTask('done-overdue', { dueDate: '2026-12-01', status: 'done' }),
      ])
      const archived = statsProject('archived', [
        statsTask('overdue-archived', { dueDate: '2026-12-02' }),
      ], { status: 'archived' })
      const system = statsProject('system', [
        statsTask('overdue-system', { dueDate: '2026-12-01' }),
      ], { isSystem: true })
      const template = statsProject('template', [
        statsTask('overdue-template', { dueDate: '2026-12-01' }),
      ], { isTemplate: true })

      const recorded = recordOverdueTasks([active, archived, system, template], today, now)
      const marks = getPlanMeta(recorded).overdueMarks
      assert.deepEqual(marks.map(mark => mark.taskId).sort(), ['overdue-active', 'overdue-archived'])
      assert.equal(countOverdueMarks(marks), 2)
      assert.equal(marks[0].firstOverdueAt, now)
      assert.equal(marks[0].firstOverdueDate, today)

      const again = recordOverdueTasks(recorded, today, now)
      assert.deepEqual(getPlanMeta(again).overdueMarks, marks)

      const completed = recorded.map(project => project.id !== 'active' ? project : {
        ...project,
        stages: project.stages.map(stage => ({
          ...stage,
          tasks: stage.tasks.map(task => task.id === 'overdue-active'
            ? { ...task, status: 'done', completedAt: today }
            : task),
        })),
      })
      assert.deepEqual(getPlanMeta(recordOverdueTasks(completed, today, now)).overdueMarks, marks)

      const movedDueDate = recorded.map(project => project.id !== 'active' ? project : {
        ...project,
        stages: project.stages.map(stage => ({
          ...stage,
          tasks: stage.tasks.map(task => task.id === 'overdue-active'
            ? { ...task, dueDate: '2027-01-01' }
            : task),
        })),
      })
      assert.deepEqual(getPlanMeta(recordOverdueTasks(movedDueDate, today, now)).overdueMarks, marks)

      const deleted = recordOverdueTasks(recorded.filter(project => project.id !== 'active'), today, now)
      assert.deepEqual(getPlanMeta(deleted).overdueMarks, marks)
    }],
    ['overdue marks merge by task id and survive import and demo reset', () => {
      const mark = (taskId, firstOverdueAt, title = taskId) => ({
        taskId,
        firstOverdueAt,
        firstOverdueDate: firstOverdueAt.slice(0, 10),
        projectId: 'project',
        stageId: 'stage',
        taskTitle: title,
      })
      const merged = mergeOverdueMarks(
        [mark('a', '2026-12-08T10:00:00.000Z', 'late'), mark('b', '2026-12-08T11:00:00.000Z')],
        [mark('a', '2026-12-07T10:00:00.000Z', 'early'), mark('c', '2026-12-06T10:00:00.000Z')],
      )
      assert.deepEqual(merged.map(item => item.taskId), ['c', 'a', 'b'])
      assert.equal(merged.find(item => item.taskId === 'a').firstOverdueAt, '2026-12-07T10:00:00.000Z')
      assert.equal(countOverdueMarks(merged), 3)

      const current = upsertPlanMeta([statsProject('current', [])], {
        ...defaultPlanMeta(),
        overdueMarks: [mark('a', '2026-12-07T10:00:00.000Z', 'current')],
      })
      const imported = upsertPlanMeta([statsProject('imported', [])], {
        ...defaultPlanMeta(),
        overdueMarks: [mark('a', '2026-12-08T10:00:00.000Z', 'late'), mark('b', '2026-12-08T11:00:00.000Z')],
      })
      const importedMerged = mergeImportedOverdueMarks(current, imported)
      const importedMarks = getPlanMeta(importedMerged).overdueMarks
      assert.deepEqual(importedMarks.map(item => item.taskId), ['a', 'b'])
      assert.equal(importedMarks[0].firstOverdueAt, '2026-12-07T10:00:00.000Z')

      const reset = resetDemoKeepingHistory(current, demo())
      const resetMarks = getPlanMeta(reset).overdueMarks
      assert.deepEqual(resetMarks.map(item => item.taskId), ['a'])
      assert.equal(getPlanMeta(reset).reviews.length, 0)

      const restored = upsertPlanMeta([statsProject('restored', [])], {
        ...defaultPlanMeta(),
        overdueMarks: [mark('a', '2026-12-08T10:00:00.000Z', 'late'), mark('b', '2026-12-08T11:00:00.000Z')],
      })
      const restoredMerged = mergeRestoredOverdueMarks(current, restored)
      assert.equal(restoredMerged.some(project => project.id === 'restored'), true)
      assert.equal(restoredMerged.some(project => project.id === 'current'), false)
      const restoredMarks = getPlanMeta(restoredMerged).overdueMarks
      assert.deepEqual(restoredMarks.map(item => item.taskId), ['a', 'b'])
      assert.equal(restoredMarks[0].firstOverdueAt, '2026-12-07T10:00:00.000Z')

      const legacyRestored = mergeRestoredOverdueMarks(current, [statsProject('legacy-restored', [])])
      assert.deepEqual(getPlanMeta(legacyRestored).overdueMarks.map(item => item.taskId), ['a'])
    }],
    ['auto overdue history on untouched demo data keeps it pristine', () => {
      const demoWithMarks = recordOverdueTasks(demo(), '2026-12-08', '2026-12-08T10:00:00.000Z')
      assert.ok(getPlanMeta(demoWithMarks).overdueMarks.length > 0)
      assert.equal(isDemoOnlyOverdueHistory(demoWithMarks), true)

      const edited = demoWithMarks.map(project => project.id !== 'demo-thesis' ? project : {
        ...project,
        stages: project.stages.map((stage, index) => index !== 0 ? stage : {
          ...stage,
          tasks: stage.tasks.map((task, taskIndex) => taskIndex !== 0 ? task : { ...task, title: '用户改过的标题' }),
        }),
      })
      assert.equal(isDemoOnlyOverdueHistory(edited), false)

      const withUserProject = [...demoWithMarks, statsProject('user-project', [])]
      assert.equal(isDemoOnlyOverdueHistory(withUserProject), false)

      const withTemplate = [...demoWithMarks, statsProject('template-project', [], { isTemplate: true })]
      assert.equal(isDemoOnlyOverdueHistory(withTemplate), false)

      const withReview = upsertPlanMeta(demoWithMarks, {
        ...getPlanMeta(demoWithMarks),
        reviews: [{ id: 'r1', weekStart: '2026-12-07', done: 'done', unfinished: '', reasons: '', next: '', createdAt: '2026-12-08T00:00:00.000Z' }],
      })
      assert.equal(isDemoOnlyOverdueHistory(withReview), false)
    }],
    ['overdue marks normalize legacy data and merge cloud documents without duplicates', () => {
      const mark = (taskId, firstOverdueAt) => ({
        taskId,
        firstOverdueAt,
        firstOverdueDate: firstOverdueAt.slice(0, 10),
        projectId: 'project',
        stageId: 'stage',
      })
      const oldMeta = { ...defaultPlanMeta() }
      delete oldMeta.overdueMarks
      const oldProjects = normalizeProjects([metaProject(oldMeta)]).projects
      assert.deepEqual(getPlanMeta(oldProjects).overdueMarks, [])

      const duplicateMeta = {
        ...defaultPlanMeta(),
        overdueMarks: [
          mark('a', '2026-12-08T10:00:00.000Z'),
          mark('a', '2026-12-07T10:00:00.000Z'),
          mark('b', '2026-12-06T10:00:00.000Z'),
        ],
      }
      const normalized = normalizeProjects([metaProject(duplicateMeta)])
      const normalizedMarks = getPlanMeta(normalized.projects).overdueMarks
      assert.deepEqual(normalizedMarks.map(item => item.taskId), ['b', 'a'])
      assert.equal(normalizedMarks[1].firstOverdueAt, '2026-12-07T10:00:00.000Z')

      const base = upsertPlanMeta([], { ...defaultPlanMeta(), overdueMarks: [mark('a', '2026-12-07T10:00:00.000Z')] })
      const local = upsertPlanMeta([], {
        ...defaultPlanMeta(),
        overdueMarks: [mark('a', '2026-12-08T10:00:00.000Z'), mark('b', '2026-12-08T11:00:00.000Z')],
      })
      const remote = upsertPlanMeta([], { ...defaultPlanMeta(), overdueMarks: [mark('c', '2026-12-06T10:00:00.000Z')] })
      const cloudMerged = mergeProjectDocuments(base, local, remote, () => 'overdue-copy')
      const cloudMarks = getPlanMeta(cloudMerged.merged).overdueMarks
      assert.deepEqual(cloudMarks.map(item => item.taskId), ['c', 'a', 'b'])
      assert.equal(cloudMarks[1].firstOverdueAt, '2026-12-07T10:00:00.000Z')
    }],
    ['planned start/end normalize and reject invalid datetimes', () => {
      const input = demo()
      input[0].stages[0].tasks[0].plannedStart = '2026-12-02T09:15'
      input[0].stages[0].tasks[0].plannedEnd = '2026-12-02T10:45'
      input[0].stages[0].tasks[1].plannedStart = '2026-02-30T25:00'
      const first = normalizeProjects(input)
      assert.equal(first.projects[0].stages[0].tasks[0].plannedStart, '2026-12-02T09:15')
      assert.equal(first.projects[0].stages[0].tasks[0].plannedEnd, '2026-12-02T10:45')
      assert.equal(first.projects[0].stages[0].tasks[1].plannedStart, '')
      assert.equal(first.report.changed, true)
      const second = normalizeProjects(JSON.parse(JSON.stringify(first.projects)))
      assert.equal(second.report.changed, false)
    }],
    ['multi-slot task schedules normalize and validate without collapsing slots', () => {
      const input = demo()
      const task = input[0].stages[0].tasks[0]
      task.plannedStart = '2026-12-02T09:00'
      task.plannedEnd = '2026-12-02T09:30'
      task.plannedSlots = [
        { start: '2026-12-02T09:00', end: '2026-12-02T09:30' },
        { start: '2026-12-02T14:00', end: '2026-12-02T14:45' },
      ]
      const normalized = normalizeProjects(input)
      const slots = normalized.projects[0].stages[0].tasks[0].plannedSlots
      assert.deepEqual(slots, task.plannedSlots)
      assert.equal(normalized.projects[0].stages[0].tasks[0].plannedStart, '2026-12-02T09:00')
      assert.equal(normalized.report.changed, false)
      assert.equal(taskTimeError({ startDate: '', dueDate: '', plannedSlots: slots }), null)
      assert.equal(taskTimeError({
        startDate: '', dueDate: '',
        plannedSlots: [{ start: '2026-12-02T14:30', end: '2026-12-02T14:00' }],
      }), '计划结束时间必须晚于计划开始时间')
    }],
    ['slot helpers keep plannedSlots authoritative and preserve other slots', () => {
      const task = statsTask('slot-task', {
        plannedStart: '2026-12-12T09:00', plannedEnd: '2026-12-12T10:00',
      })
      const multi = addTaskSlot(task, '2026-12-12T14:00', '2026-12-12T15:00')
      assert.deepEqual(multi.plannedSlots, [
        { start: '2026-12-12T09:00', end: '2026-12-12T10:00' },
        { start: '2026-12-12T14:00', end: '2026-12-12T15:00' },
      ])
      assert.equal(multi.plannedStart, '2026-12-12T09:00')
      const moved = replaceTaskSlot(multi, multi.plannedSlots[1], '2026-12-12T16:00', '2026-12-12T17:00')
      assert.deepEqual(moved.plannedSlots, [
        { start: '2026-12-12T09:00', end: '2026-12-12T10:00' },
        { start: '2026-12-12T16:00', end: '2026-12-12T17:00' },
      ])
      assert.equal(moved.plannedStart, '2026-12-12T09:00')
      const single = removeTaskSlot(moved, moved.plannedSlots[0])
      assert.deepEqual(single.plannedSlots, undefined)
      assert.equal(single.plannedStart, '2026-12-12T16:00')
      const cleared = removeTaskSlot(single, { start: '2026-12-12T16:00', end: '2026-12-12T17:00' })
      assert.equal(cleared.plannedStart, undefined)
      assert.equal(cleared.plannedEnd, undefined)
      assert.deepEqual(taskSlots(cleared), [])
      const stale = withTaskSlots({ ...task, plannedSlots: multi.plannedSlots, plannedStart: '2026-12-12T18:00', plannedEnd: '2026-12-12T19:00' }, multi.plannedSlots)
      assert.equal(stale.plannedStart, '2026-12-12T09:00')
    }],
    ['completed tasks release their slots until reopened', () => {
      const task = statsTask('completed-slot')
      const target = statsTask('new-slot')
      const start = '2026-12-29T21:15'
      const end = '2026-12-29T21:30'
      task.plannedSlots = [{ start, end }]
      const project = statsProject('release-slot', [task, target])
      task.status = 'done'
      assert.equal(findScheduleConflict([project], target, start, end), null)
      task.status = 'doing'
      assert.match(findScheduleConflict([project], target, start, end), /时间冲突/)
    }],
    ['schedule conflicts include other slots of the same task', () => {
      const taskA = statsTask('multi-conflict-a')
      taskA.plannedSlots = [
        { start: '2026-12-12T09:00', end: '2026-12-12T10:00' },
        { start: '2026-12-12T14:00', end: '2026-12-12T15:00' },
      ]
      const taskB = statsTask('multi-conflict-b')
      const project = statsProject('multi-conflict', [taskA, taskB])
      assert.match(findScheduleConflict([project], taskA, '2026-12-12T09:30', '2026-12-12T09:45'), /时间冲突/)
      assert.equal(findScheduleConflict([project], taskA, '2026-12-12T09:30', '2026-12-12T09:45', taskA.plannedSlots[0]), null)
      assert.match(findScheduleConflict([project], taskA, '2026-12-12T14:30', '2026-12-12T14:45', taskA.plannedSlots[0]), /时间冲突/)
    }],
    ['today focus picks current and next planned slots without project fallback', () => {
      const done = statsTask('focus-done', {
        status: 'done',
        plannedSlots: [{ start: '2026-12-12T09:00', end: '2026-12-12T10:00' }],
      })
      const first = statsTask('focus-first', {
        plannedSlots: [
          { start: '2026-12-12T09:00', end: '2026-12-12T10:00' },
          { start: '2026-12-12T14:00', end: '2026-12-12T15:00' },
        ],
      })
      const second = statsTask('focus-second', {
        plannedSlots: [{ start: '2026-12-12T10:00', end: '2026-12-12T11:00' }],
      })
      const project = statsProject('focus-project', [done, first, second])
      const {applyStamps,widgetData}=require(path.join(outDir,'lib','widgets.js'))
      const meta={...defaultPlanMeta(),checkinTasks:[{id:'habit',title:'reading'}]}
      const stamp={id:'a',habit:'habit',multiple:false,date:'2026-12-12',checkedAt:'2026-12-12T02:00:00Z',offset:480}
      const ops=[stamp,{...stamp,id:'b',cancel:'a'},{...stamp,id:'c'}]
      const recorded=applyStamps(meta,ops)
      assert.deepEqual(recorded.checkinRecords.map(r=>r.id),['c'])
      assert.equal(applyStamps(recorded,ops),recorded)
      assert.equal(applyStamps(recorded,[{...stamp,id:'d',cancel:'wrong'}]),recorded)
      assert.equal(applyStamps(meta,[{...stamp,multiple:true}]),meta)
      const snapshot=widgetData(upsertPlanMeta([project],recorded),'2026-12-12')
      assert.equal(widgetData(upsertPlanMeta([project],{...recorded,pomodoroSettings:{focusMinutes:42}}),'2026-12-12').focusMinutes,42)
      assert.equal(snapshot.calendar.length,7)
      assert.equal(snapshot.calendar[0].timeline.length,4)
      assert.deepEqual(snapshot.calendar[0].habits[0].records,['c'])
      assert.equal(snapshot.calendar[1].habits[0].records.length,0)
      const widget = todayWidgetSnapshot([project,{...project,status:'archived'},{...project,isTemplate:true}], '2026-12-12')
      assert.deepEqual(widget.slots.map(s=>s.range),['09:00–10:00','10:00–11:00','14:00–15:00'])
      assert.deepEqual(Object.keys(widget.slots[0]).sort(),['end','range','start','title'])
      assert.deepEqual(todayWidgetSnapshot([project],'2026-12-13').slots,[])
      const atNineThirty = pickTodayFocus([project], '2026-12-12', 9 * 60 + 30)
      assert.equal(atNineThirty.current?.task.id, 'focus-first')
      assert.equal(atNineThirty.next?.task.id, 'focus-second')
      const atElevenThirty = pickTodayFocus([project], '2026-12-12', 11 * 60 + 30)
      assert.equal(atElevenThirty.current, null)
      assert.equal(atElevenThirty.next?.task.id, 'focus-first')
      const later = pickTodayFocus([project], '2026-12-12', 14 * 60 + 30)
      assert.equal(later.current?.task.id, 'focus-first')
      assert.equal(later.next, null)
    }],
    ['plan meta round-trips through the reserved project record', () => {
      const base = demo()
      const meta = { ...defaultPlanMeta(), reviews: [{ id: 'r1', weekStart: '2026-11-30', done: 'done', unfinished: '', reasons: '', next: '', createdAt: '2026-12-02T00:00:00.000Z' }] }
      const withMeta = upsertPlanMeta(base, meta)
      assert.equal(withMeta.length, base.length + 1)
      assert.equal(getPlanMeta(withMeta).reviews[0].id, 'r1')
      assert.equal(getPlanMeta(withMeta).pomodoroSettings.focusMinutes, 25)
      const normalized = normalizeProjects(JSON.parse(JSON.stringify(withMeta)))
      assert.equal(getPlanMeta(normalized.projects).reviews[0].done, 'done')
      assert.equal(normalized.report.changed, false)
    }],
    ['task and schedule time ranges reject inverted input', () => {
      assert.equal(taskTimeError({ startDate: '2026-12-05', dueDate: '2026-12-01' }), '开始日期不能晚于截止日期')
      assert.equal(taskTimeError({ startDate: '2026-12-05', dueDate: '2026-12-05' }), null)
      assert.equal(taskTimeError({ startDate: '', dueDate: '', plannedStart: '2026-12-03T10:00', plannedEnd: '' }), '计划开始和计划结束必须同时填写，或同时留空')
      assert.equal(taskTimeError({ startDate: '', dueDate: '', plannedStart: '2026-12-03T10:00', plannedEnd: '2026-12-03T09:00' }), '计划结束时间必须晚于计划开始时间')
      assert.equal(taskTimeError({ startDate: '', dueDate: '', plannedStart: '2026-12-03T10:00', plannedEnd: '2026-12-03T11:00' }), null)
      assert.equal(intervalError('2026-12-03T10:00', '2026-12-03T10:00'), '结束时间必须晚于开始时间')
      assert.equal(intervalError('', '2026-12-03T10:00'), '开始时间和结束时间都必须填写')
    }],
    ['quadrant defaults are explicit and stable', () => {
      assert.equal(effectiveQuadrant({ priority: 'high', dueDate: '' }, '2026-12-03'), 'q1')
      assert.equal(effectiveQuadrant({ priority: 'medium', dueDate: '2027-01-01' }, '2026-12-03'), 'q2')
      assert.equal(effectiveQuadrant({ priority: 'low', dueDate: '2026-12-04' }, '2026-12-03'), 'q3')
      assert.equal(effectiveQuadrant({ priority: 'low', dueDate: '' }, '2026-12-03'), 'q4')
      assert.equal(effectiveQuadrant({ priority: 'low', dueDate: '', importance: 'high' }, '2026-12-03'), 'q2')
      assert.equal(effectiveQuadrant({ priority: 'high', dueDate: '', importance: 'low', urgency: 'low' }, '2026-12-03'), 'q4')
    }],
    ['check-in day rule stores the local calendar date and offset', () => {
      const now = new Date('2026-12-03T23:30:00')
      const info = checkinDayInfo(now)
      assert.equal(info.date, localDateString(now))
      assert.equal(info.timezoneOffsetMinutes, -now.getTimezoneOffset())
      assert.equal(typeof info.timeZone, 'string')
    }],
    ['daily check-in limit defaults to one and multiple opt-in survives normalization', () => {
      const task = { id: 'habit', title: '阅读', description: '', startDate: '', endDate: '', createdAt: '2026-12-01T00:00:00.000Z' }
      assert.equal(checkinLimitReached(task, 0), false)
      assert.equal(checkinLimitReached(task, 1), true)
      for (const allowMultiplePerDay of [true, false]) {
        const input = upsertPlanMeta(demo(), { ...defaultPlanMeta(), checkinTasks: [{ ...task, allowMultiplePerDay }] })
        const restored = getPlanMeta(normalizeProjects(JSON.parse(JSON.stringify(input))).projects).checkinTasks[0]
        assert.equal(restored.allowMultiplePerDay, allowMultiplePerDay)
        assert.equal(checkinLimitReached(restored, 2), !allowMultiplePerDay)
      }
    }],
    ['check-in validity and counts honor optional ranges', () => {
      const task = { id: 'c1', title: '阅读', description: '', startDate: '2026-12-01', endDate: '2026-12-31', createdAt: '' }
      assert.equal(isCheckinActive(task, '2026-11-30'), false)
      assert.equal(isCheckinActive(task, '2026-12-15'), true)
      assert.equal(isCheckinActive({ ...task, weekdaysOnly: true }, '2026-12-18'), true)
      assert.equal(isCheckinActive({ ...task, weekdaysOnly: true }, '2026-12-19'), false)
      assert.equal(isCheckinActive({ ...task, weekdaysOnly: true }, '2026-12-20'), false)
      assert.equal(isCheckinActive(task, '2027-01-01'), false)
      assert.equal(isCheckinActive({ ...task, startDate: '', endDate: '' }, '2030-01-01'), true)
      const records = [{ id: 'r1', taskId: 'c1', date: '2026-12-01', checkedAt: '2026-12-01T08:00:00Z' }, { id: 'r2', taskId: 'c1', date: '2026-12-01', checkedAt: '2026-12-01T20:00:00Z' }, { id: 'r3', taskId: 'c1', date: '2026-12-02', checkedAt: '2026-12-02T08:00:00Z' }]
      assert.equal(countRecords(records, 'c1', '2026-12-01', '2026-12-07'), 3)
      assert.deepEqual(checkinRange('2026-12-03', 'week'), { start: '2026-11-30', end: '2026-12-06' })
    }],
    ['quadrant fields and check-in data normalize without touching old tasks', () => {
      const project = demo()[0]
      project.stages[0].tasks[0].importance = 'high'
      project.stages[0].tasks[0].urgency = 'low'
      const meta = { ...defaultPlanMeta(), checkinTasks: [{ id: 'c1', title: '阅读', description: '', startDate: '2026-12-01', endDate: '', createdAt: '2026-12-01T00:00:00.000Z' }], checkinRecords: [{ id: 'cr1', taskId: 'c1', date: '2026-12-03', checkedAt: '2026-12-03T08:00:00.000Z' }] }
      const input = upsertPlanMeta([project], meta)
      const result = normalizeProjects(JSON.parse(JSON.stringify(input)))
      assert.equal(result.projects[0].stages[0].tasks[0].importance, 'high')
      assert.equal(result.projects[0].stages[0].tasks[0].urgency, 'low')
      assert.equal(getPlanMeta(result.projects).checkinTasks[0].id, 'c1')
      assert.equal(getPlanMeta(result.projects).checkinRecords[0].date, '2026-12-03')
      assert.equal(result.report.changed, false)
      const old = normalizeProjects(JSON.parse(JSON.stringify(upsertPlanMeta(demo(), { ...defaultPlanMeta(), checkinTasks: [], checkinRecords: [] }))))
      assert.equal(old.report.changed, false)
    }],
    ['check-in merge unions records and keeps a visible copy on delete conflict', () => {
      const task = { id: 'c1', title: '阅读', description: '', startDate: '', endDate: '', createdAt: '2026-12-01T00:00:00.000Z' }
      const record = (id) => ({ id, taskId: 'c1', date: '2026-12-03', checkedAt: '2026-12-03T08:00:00.000Z' })
      const base = upsertPlanMeta(demo(), { ...defaultPlanMeta(), checkinTasks: [task], checkinRecords: [record('r1')] })
      const local = upsertPlanMeta(demo(), { ...defaultPlanMeta(), checkinTasks: [task], checkinRecords: [record('r1'), record('r2')] })
      const remote = upsertPlanMeta(demo(), { ...defaultPlanMeta(), checkinTasks: [task], checkinRecords: [record('r1'), record('r3')] })
      let counter = 0
      const merged = mergeProjectDocuments(base, local, remote, () => `copy-${++counter}`)
      assert.deepEqual(getPlanMeta(merged.merged).checkinRecords.map(item => item.id).sort(), ['r1', 'r2', 'r3'])
      const deleted = upsertPlanMeta(demo(), { ...defaultPlanMeta(), checkinTasks: [], checkinRecords: [] })
      const orphan = mergeProjectDocuments(base, deleted, remote, () => `copy-${++counter}`)
      const keptMeta = getPlanMeta(orphan.merged)
      assert.equal(keptMeta.checkinTasks.length, 1)
      assert.ok(keptMeta.checkinTasks[0].title.endsWith("（同步保留）"))
      assert.equal(keptMeta.checkinRecords.length, 1)
      assert.equal(keptMeta.checkinRecords[0].taskId, keptMeta.checkinTasks[0].id)
    }],
    ['check-in task conflicts create copies without losing records', () => {
      const baseTask = { id: 'c1', title: '阅读', description: '', startDate: '', endDate: '', createdAt: '2026-12-01T00:00:00.000Z' }
      const record = { id: 'r1', taskId: 'c1', date: '2026-12-03', checkedAt: '2026-12-03T08:00:00.000Z' }
      const base = upsertPlanMeta(demo(), { ...defaultPlanMeta(), checkinTasks: [baseTask], checkinRecords: [record] })
      const local = upsertPlanMeta(demo(), { ...defaultPlanMeta(), checkinTasks: [{ ...baseTask, title: '本地标题' }], checkinRecords: [record] })
      const remote = upsertPlanMeta(demo(), { ...defaultPlanMeta(), checkinTasks: [{ ...baseTask, title: '远端标题' }], checkinRecords: [record] })
      let counter = 0
      const merged = mergeProjectDocuments(base, local, remote, () => `copy-${++counter}`)
      const tasks = getPlanMeta(merged.merged).checkinTasks
      assert.equal(tasks.length, 2)
      assert.equal(tasks.find(task => task.id === 'c1').title, '本地标题')
      assert.equal(tasks.find(task => task.id === 'copy-1').title, '远端标题')
      assert.equal(getPlanMeta(merged.merged).checkinRecords[0].id, 'r1')
    }],
    ['subtree relocation preserves IDs, rejects cycles and enforces six levels', () => {
      const leaf = id => ({ id, title:id, done:true })
      const tree = [{ ...leaf('a'), children:[leaf('b')] }, { ...leaf('c'), done:false }]
      assert.equal(relocateSubtask(tree,'a',{parentId:'b',beforeId:null}),tree)
      assert.equal(relocateSubtask(tree,'a',{parentId:null,beforeId:'missing'}),tree)
      const moved=relocateSubtask(tree,'a',{parentId:'c',beforeId:null})
      assert.deepEqual(moved,[{...leaf('c'),children:[tree[0]]}])
      assert.equal(tree[1].done,false)
      const deep=['5','4','3','2','1'].reduce((children,id)=>[{...leaf(id),children}], [leaf('6')])
      deep.push(leaf('7'))
      assert.equal(relocateSubtask(deep,'7',{parentId:'6',beforeId:null}),deep)
    }],
    ['nested checklist supports three levels, completion, edit, move and delete', () => {
      let tree = [
        { id: 'a', title: '根任务', done: false, children: [
          { id: 'a1', title: '二级', done: false, children: [{ id: 'a11', title: '三级', done: false }] },
        ] },
        { id: 'b', title: '第二个根', done: false },
      ]
      tree = toggleSubtaskTree(tree, 'a11', true)
      assert.equal(tree[0].children[0].children[0].done, true)
      assert.equal(tree[0].children[0].done, true)
      assert.equal(tree[0].done, true)
      assert.equal(allSubtasksDone(tree), false)
      tree = addSubtaskNode(tree, 'a11', { id: 'a111', title: '四级', done: false })
      assert.equal(tree[0].done, false)
      assert.equal(countSubtasks(tree).total, 5)
      tree = updateSubtaskTitle(tree, 'a111', '四级改名')
      assert.equal(tree[0].children[0].children[0].children[0].title, '四级改名')
      tree = moveSubtaskNode(tree, 'b', -1)
      assert.deepEqual(tree.map(node => node.id), ['b', 'a'])
      tree = removeSubtaskNode(tree, 'a11')
      assert.deepEqual(tree.find(node => node.id === 'a').children[0].children, [])
    }],
    ['checklist nodes derive three states recursively at 2, 3 and 6 levels', () => {
      const leaf = (id, done) => ({ id, title: id, done })
      const two = { id: 'r2', title: 'r2', done: false, children: [leaf('r2a', true), leaf('r2b', false)] }
      const three = { id: 'r3', title: 'r3', done: false, children: [{ id: 'r3a', title: 'r3a', done: false, children: [leaf('r3b', true), leaf('r3c', false)] }] }
      let six = leaf('l6b', false)
      for (let level = 6; level >= 1; level -= 1) {
        if (level === 6) six = { id: 'l6', title: 'l6', done: false, children: [leaf('l6a', true), six] }
        else six = { id: `l${level}`, title: `l${level}`, done: false, children: [six] }
      }
      assert.equal(subtaskBoxState(two), 'partial')
      assert.equal(subtaskBoxState(three), 'partial')
      assert.equal(subtaskBoxState(three.children[0]), 'partial')
      assert.equal(subtaskBoxState(six), 'partial')
      let node = six
      while (node.children?.length) { assert.equal(subtaskBoxState(node), 'partial'); node = node.children[0] }
      const completedTwo = toggleSubtaskTree([two], 'r2', true)[0]
      assert.equal(subtaskBoxState(completedTwo), 'done')
      const reopened = toggleSubtaskTree([completedTwo], 'r2', false)[0]
      assert.equal(subtaskBoxState(reopened), 'empty')
      const afterLeaf = toggleSubtaskTree([three], 'r3c', true)[0]
      assert.equal(subtaskBoxState(afterLeaf), 'done')
      const afterUncheck = toggleSubtaskTree([afterLeaf], 'r3b', false)[0]
      assert.equal(subtaskBoxState(afterUncheck), 'partial')
      assert.equal(subtaskBoxState(afterUncheck.children[0]), 'partial')
    }],
    ['task box state is empty/partial/done and respects manual completion', () => {
      const leaf = (done) => ({ id: Math.random().toString(36).slice(2), title: 'x', done })
      assert.equal(taskBoxState({ status: 'todo', subtasks: [] }), 'none')
      assert.equal(taskBoxState({ status: 'doing', subtasks: [] }), 'none')
      assert.equal(taskBoxState({ status: 'todo', subtasks: [leaf(false), leaf(false)] }), 'empty')
      assert.equal(taskBoxState({ status: 'todo', subtasks: [leaf(true), leaf(false)] }), 'partial')
      assert.equal(taskBoxState({ status: 'doing', subtasks: [{ id: 'p', title: 'p', done: false, children: [{ id: 'c1', title: 'c1', done: true }, { id: 'c2', title: 'c2', done: false }] }] }), 'partial')
      assert.equal(taskBoxState({ status: 'todo', subtasks: [leaf(true), leaf(true)] }), 'done')
      assert.equal(taskBoxState({ status: 'done', subtasks: [leaf(false)] }), 'done')
    }],
    ['reorder helpers move items before/after and by direction', () => {
      const list = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
      assert.deepEqual(moveItemTo(list, 'c', 'a', false).map(item => item.id), ['c', 'a', 'b'])
      assert.deepEqual(moveItemTo(list, 'a', 'c', true).map(item => item.id), ['b', 'c', 'a'])
      assert.deepEqual(moveItemBy(list, 'b', -1).map(item => item.id), ['b', 'a', 'c'])
      assert.equal(moveItemBy(list, 'a', -1), list)
    }],
    ['timer conflict keeps earlier timer and archives the losing segment', () => {
      const projectA = demo()[0]
      const projectB = demo()[1]
      const taskA = projectA.stages[0].tasks[0]
      const taskB = projectB.stages[0].tasks[0]
      const timerA = { taskId: taskA.id, projectId: projectA.id, stageId: projectA.stages[0].id, startedAt: '2026-12-03T10:00:00.000Z', accumulatedSeconds: 0, runningSince: '2026-12-03T10:00:00.000Z', deviceId: 'tab-a' }
      const timerB = { taskId: taskB.id, projectId: projectB.id, stageId: projectB.stages[0].id, startedAt: '2026-12-03T10:01:00.000Z', accumulatedSeconds: 0, runningSince: '2026-12-03T10:01:00.000Z', deviceId: 'tab-b' }
      const now = new Date('2026-12-03T10:05:00.000Z').getTime()
      let counter = 0
      const resolved = resolveActiveTimers(null, timerA, timerB, () => `timer-copy-${++counter}`, now)
      assert.equal(resolved.activeTimer.taskId, taskA.id)
      assert.equal(resolved.archived.length, 1)
      assert.equal(resolved.archived[0].taskId, taskB.id)
      assert.equal(resolved.archived[0].seconds, 240)
      assert.equal(resolved.archived[0].source, 'timer-conflict')
      assert.equal(resolved.archived[0].actualHoursApplied, false)

      const base = upsertPlanMeta([projectA, projectB], { ...defaultPlanMeta(), activeTimer: null })
      const local = upsertPlanMeta([projectA, projectB], { ...defaultPlanMeta(), activeTimer: timerA })
      const remote = upsertPlanMeta([projectA, projectB], { ...defaultPlanMeta(), activeTimer: timerB })
      const merged = mergeProjectDocuments(base, local, remote, () => `timer-copy-${++counter}`)
      assert.equal(merged.timerConflicts, 1)
      const meta = getPlanMeta(merged.merged)
      assert.equal(meta.activeTimer.taskId, taskA.id)
      assert.equal(meta.timeEntries[0].taskId, taskB.id)
      assert.equal(meta.timeEntries[0].actualHoursApplied, true)
      const mergedTaskB = merged.merged.find(project => project.id === projectB.id).stages[0].tasks.find(task => task.id === taskB.id)
      assert.ok(mergedTaskB.actualHours > (taskB.actualHours ?? 0))
    }],
    ['three-level subtasks and edited note metadata normalize idempotently', () => {
      const project = demo()[0]
      const task = project.stages[0].tasks[0]
      task.subtasks = [{ id: 's1', title: '一级', done: false, children: [{ id: 's2', title: '二级', done: false, children: [{ id: 's3', title: '三级', done: true }] }] }]
      task.notes = [{ id: 'n1', date: '2026-12-01', content: '记录', updatedAt: '2026-12-03T00:00:00.000Z' }]
      const first = normalizeProjects([project])
      const flatTask = first.projects[0].stages[0].tasks[0]
      assert.equal(flatTask.subtasks[0].children[0].children[0].title, '三级')
      assert.equal(flatTask.notes[0].updatedAt, '2026-12-03T00:00:00.000Z')
      const second = normalizeProjects(JSON.parse(JSON.stringify(first.projects)))
      assert.equal(second.report.changed, false)
    }],
    ['review project association and history snapshots normalize safely', () => {
      const meta = { ...defaultPlanMeta(), reviews: [{ id: 'rv', weekStart: '2026-12-01', done: 'x', unfinished: '', reasons: '', next: '', createdAt: '2026-12-03T00:00:00Z', projectId: 'p1', projectTitle: '项目一' }], timeEntries: [{ id: 'te', taskId: 't1', projectId: 'p1', stageId: 's1', startedAt: '2026-12-03T08:00:00Z', endedAt: '2026-12-03T09:00:00Z', seconds: 3600, taskTitle: '任务一', projectTitle: '项目一', stageTitle: '阶段一' }], focusSessions: [{ id: 'fs', taskId: 't1', mode: 'focus', startedAt: '2026-12-03T09:00:00Z', endedAt: '2026-12-03T09:25:00Z', minutes: 25, completed: true, taskTitle: '任务一' }] }
      const input = upsertPlanMeta(demo(), meta)
      const result = normalizeProjects(JSON.parse(JSON.stringify(input)))
      assert.equal(getPlanMeta(result.projects).reviews[0].projectId, 'p1')
      assert.equal(getPlanMeta(result.projects).reviews[0].projectTitle, '项目一')
      assert.equal(getPlanMeta(result.projects).timeEntries[0].taskTitle, '任务一')
      assert.equal(getPlanMeta(result.projects).focusSessions[0].taskTitle, '任务一')
    }],
    ['project/stage/task date bounds are validated without mutating historical data', () => {
      assert.equal(projectDateError('2026-12-10', '2026-12-01'), '项目开始日期不能晚于项目结束日期')
      assert.equal(stageDateError('2026-11-01', '2026-12-01', '2026-12-01', '2027-01-01'), '阶段开始日期不能早于项目开始日期（2026-12-01）')
      assert.equal(stageDateError('2026-12-01', '2027-02-01', '2026-12-01', '2027-01-01'), '阶段结束日期不能晚于项目结束日期（2027-01-01）')
      const project = demo()[0]
      project.startDate = '2026-12-01'; project.endDate = '2026-12-31'
      project.stages[0].startDate = '2026-12-01'; project.stages[0].endDate = '2026-12-31'
      project.stages[0].tasks[0].startDate = '2026-11-01'
      project.stages[0].tasks[0].dueDate = '2026-12-05'
      const before = JSON.stringify(project)
      const issues = validateProjectDateRanges([project])
      assert.ok(issues.some(issue => issue.includes('任务开始日期')))
      assert.equal(JSON.stringify(project), before)
    }],
    ['manual and timed actual hours stay separate and are not double counted', () => {
      const entry = { id: 't1', taskId: 'task', projectId: 'p', stageId: 's', startedAt: '2026-12-03T08:00:00Z', endedAt: '2026-12-03T09:00:00Z', seconds: 3600 }
      assert.equal(timedHours([entry], 'task'), 1)
      assert.equal(manualActualHours({ id: 'task', actualHours: 3 }, [entry]), 2)
      assert.equal(manualActualHours({ id: 'task', actualHours: 3, manualActualHours: 1 }, [entry]), 1)
      assert.equal(manualActualHours({ id: 'task', actualHours: 2, focusSeconds: 1800 }, []), 1.5)
      assert.equal(totalActualHours(1, 1, 1800), 2.5)
    }],
    ['task check-in links normalize and keep multi-date planned slots', () => {
      const input = demo()
      const task = input[0].stages[0].tasks[0]
      task.checkinId = 'checkin-1'
      task.plannedSlots = [
        { start: '2026-12-02T09:00', end: '2026-12-02T09:30' },
        { start: '2026-12-03T14:00', end: '2026-12-03T14:45' },
      ]
      const normalized = normalizeProjects(input)
      const linked = normalized.projects[0].stages[0].tasks[0]
      assert.equal(linked.checkinId, 'checkin-1')
      assert.deepEqual(linked.plannedSlots, task.plannedSlots)
      assert.equal(taskSlots(linked).length, 2)
      assert.equal(normalized.report.changed, false)
      const oldData = normalizeProjects([demo()[0]])
      assert.equal(oldData.projects[0].stages[0].tasks[0].checkinId, undefined)
    }],
    ['check-in creation uses defaults and deletion clears task links without deleting tasks', () => {
      const base = demo()
      const task = base[0].stages[0].tasks[0]
      task.checkinId = 'checkin-1'
      const withMeta = upsertPlanMeta(base, {
        ...defaultPlanMeta(),
        checkinTasks: [{ id: 'checkin-1', title: '阅读', description: '', startDate: '', endDate: '', createdAt: '2026-12-01T00:00:00.000Z' }],
        checkinRecords: [{ id: 'record-1', taskId: 'checkin-1', date: '2026-12-02', checkedAt: '2026-12-02T08:00:00.000Z' }],
      })
      const created = createCheckinTaskInDocument(withMeta, { title: '写作', description: '', startDate: '', endDate: '' }, 'checkin-2')
      assert.equal(created.ok, true)
      assert.equal(getPlanMeta(created.value.projects).checkinTasks.find(item => item.id === 'checkin-2').startDate, '')
      const deleted = deleteCheckinTaskFromDocument(withMeta, 'checkin-1')
      assert.equal(deleted.ok, true)
      assert.equal(getPlanMeta(deleted.value.projects).checkinTasks.length, 0)
      assert.equal(getPlanMeta(deleted.value.projects).checkinRecords.length, 0)
      const kept = deleted.value.projects.flatMap(project => project.stages.flatMap(stage => stage.tasks)).find(item => item.id === task.id)
      assert.ok(kept)
      assert.equal(kept.checkinId, undefined)
      const copy = duplicateProject(withMeta[0], (() => { let next = 0; return () => `copy-${++next}` })(), '（副本）')
      assert.equal(copy.stages[0].tasks[0].checkinId, undefined)
    }],
    ['check-in date rule stores local date plus timezone audit fields', () => {
      const result = normalizeProjects([demo()[0], { id: '__planflow_meta__', title: 'meta', description: '', category: '系统', color: '#6d75df', priority: 'low', status: 'archived', startDate: '', endDate: '', stages: [], isSystem: true, planflowMeta: { ...defaultPlanMeta(), checkinTasks: [{ id: 'c', title: '阅读', description: '', startDate: '', endDate: '', createdAt: '2026-12-01T00:00:00Z' }], checkinRecords: [{ id: 'r', taskId: 'c', date: '2026-12-03', checkedAt: '2026-12-03T15:30:00Z', timezoneOffsetMinutes: 480, timeZone: 'Asia/Shanghai' }] } }])
      const record = getPlanMeta(result.projects).checkinRecords[0]
      assert.equal(record.date, '2026-12-03')
      assert.equal(record.timezoneOffsetMinutes, 480)
      assert.equal(record.timeZone, 'Asia/Shanghai')
    }],
    ['deleting a task clears its active timer and pomodoro but keeps history', () => {
      const activeTimer = { projectId: 'p1', stageId: 's1', taskId: 't1', startedAt: '2026-12-03T08:00:00.000Z', runningSince: '2026-12-03T08:00:00.000Z', accumulatedSeconds: 0 }
      const activePomodoro = { mode: 'focus', taskId: 't1', startedAt: '2026-12-03T08:00:00.000Z', endsAt: null, remainingSeconds: 600, deviceId: 'd1' }
      const meta = { ...defaultPlanMeta(), activeTimer, activePomodoro, overdueMarks: [{ taskId: 't1', firstOverdueAt: '2026-12-02T00:00:00.000Z', firstOverdueDate: '2026-12-02', projectId: 'p1', stageId: 's1' }], timeEntries: [{ id: 'e1', projectId: 'p1', stageId: 's1', taskId: 't1', startedAt: '2026-12-03T07:00:00.000Z', endedAt: '2026-12-03T07:30:00.000Z', seconds: 1800 }], focusSessions: [{ id: 'f1', taskId: 't1', projectId: 'p1', stageId: 's1', mode: 'focus', startedAt: '2026-12-03T08:00:00.000Z', endedAt: '2026-12-03T08:25:00.000Z', minutes: 25, seconds: 1500, creditedSeconds: 1500, completed: true, taskTitle: '历史任务' }] }
      const cleared = clearMetaTaskRefs(meta, new Set(['t1']))
      assert.equal(cleared.activeTimer, null)
      assert.equal(cleared.activePomodoro, null)
      assert.deepEqual(cleared.overdueMarks.map(mark => mark.taskId), ['t1'])
      assert.equal(cleared.timeEntries[0].id, 'e1')
      assert.equal(cleared.focusSessions.length, 1)
      assert.equal(cleared.focusSessions[0].taskId, undefined)
      assert.equal(cleared.focusSessions[0].projectId, undefined)
      assert.equal(cleared.focusSessions[0].stageId, undefined)
      assert.equal(cleared.focusSessions[0].taskTitle, '历史任务')
      assert.equal(clearMetaTaskRefs(meta, new Set(['other'])), meta)
    }],
    ['legacy reviews migrate once without deleting older records', () => {
      const base = demo()
      const legacy = [{ id: 'legacy-1', weekStart: '2026-11-23', done: 'old', unfinished: '', reasons: '', next: '', createdAt: '2026-11-29T00:00:00.000Z' }]
      const first = migrateLegacyReviews(base, legacy)
      assert.equal(getPlanMeta(first).reviews.length, 1)
      assert.equal(getPlanMeta(first).legacyReviewsMigrated, true)
      const second = migrateLegacyReviews(first, [...legacy, { ...legacy[0], id: 'legacy-2' }])
      assert.equal(getPlanMeta(second).reviews.length, 1)
    }],
    ['meta three-way merge unions reviews and keeps conflicting copies', () => {
      const meta = (reviews, activeTimer = null) => ({ ...defaultPlanMeta(), reviews, activeTimer })
      const review = (id, done) => ({ id, weekStart: '2026-11-30', done, unfinished: '', reasons: '', next: '', createdAt: '2026-12-01T00:00:00.000Z' })
      const metaProject = value => ({ id: '__planflow_meta__', title: 'meta', description: '', category: '系统', color: '#6d75df', priority: 'low', status: 'archived', startDate: '', endDate: '', stages: [], isSystem: true, planflowMeta: value })
      const base = [...demo(), metaProject(meta([review('same', 'base')]))]
      const local = [...demo(), metaProject(meta([review('same', 'local'), review('local-only', 'L')]))]
      const remote = [...demo(), metaProject(meta([review('same', 'remote'), review('remote-only', 'R')]))]
      let counter = 0
      const result = mergeProjectDocuments(base, local, remote, () => `copy-${++counter}`)
      assert.equal(result.conflicts.length, 0)
      const mergedMeta = getPlanMeta(result.merged)
      assert.deepEqual(mergedMeta.reviews.map(item => item.id).sort(), ['copy-1', 'local-only', 'remote-only', 'same'])
      assert.equal(mergedMeta.reviews.find(item => item.id === 'same').done, 'local')
      assert.equal(mergedMeta.reviews.find(item => item.id === 'copy-1').copiedFrom, 'same')
      assert.equal(getPlanMeta(result.merged).timeEntries.length, 0)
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
    ['keep-both preserves a cloud-only project when local lacks it', () => {
      const base = demo()
      const remote = demo()
      const local = demo().filter(item => item.id !== 'demo-thesis')
      let counter = 0
      const merged = mergeKeepingBoth(base, local, remote, () => `copy-${++counter}`, '（副本）')
      assert.ok(merged.some(item => item.id === 'demo-thesis'), 'cloud-only project must survive')
      assert.ok(merged.some(item => item.id === 'demo-learning'))
      assert.equal(merged.length, demo().length)
    }],
    ['keep-both can yield the unchanged remote document', () => {
      const base = demo()
      const remote = demo()
      const local = demo().filter(item => item.id !== 'demo-thesis')
      let counter = 0
      const merged = mergeKeepingBoth(base, local, remote, () => `copy-${++counter}`, '（副本）')
      assert.deepEqual(merged.map(item => item.id).sort(), remote.map(item => item.id).sort())
      assert.equal(merged.length, remote.length)
    }],
    ['keep-both combines one-sided additions, explicit deletion and a real conflict', () => {
      const clone = value => JSON.parse(JSON.stringify(value))
      const base = demo()
      const extra = clone(demo()[0])
      extra.id = 'merge-c'
      extra.title = '项目C'
      base.push(extra)
      const localBase = clone(base).filter(item => item.id !== 'merge-c')
      localBase[0].title = '本地项目A'
      const localOnly = clone(demo()[0])
      localOnly.id = 'local-only'
      localOnly.title = '本地新增'
      localBase.push(localOnly)
      const local = upsertPlanMeta(localBase, {
        ...defaultPlanMeta(),
        tombstones: [{ id: 'merge-c', kind: 'project', deletedAt: '2026-12-01T00:00:00Z' }],
      })
      const remote = clone(base)
      remote[0].title = '远端项目A'
      remote[1].description = '远端项目B'
      const remoteOnly = clone(demo()[1])
      remoteOnly.id = 'remote-only'
      remoteOnly.title = '远端新增'
      remote.push(remoteOnly)
      let counter = 0
      const merged = mergeKeepingBoth(base, local, remote, () => `copy-${++counter}`, '（副本）')
      const ids = new Set(merged.map(item => item.id))
      assert.ok(ids.has('local-only'))
      assert.ok(ids.has('remote-only'))
      assert.ok(ids.has('demo-thesis'))
      assert.ok(ids.has('demo-learning'))
      assert.ok(!ids.has('merge-c'), 'explicit tombstone must remove C')
      assert.ok(merged.some(item => item.title === '远端项目A（副本）'))
      assert.ok(merged.some(item => item.title === '本地项目A'))
      assert.ok(merged.some(item => item.id === 'demo-learning' && item.description === '远端项目B'))
    }],
    ['multiple project tombstones prevent resurrection without copies', () => {
      const base = demo()
      const local = upsertPlanMeta([], {
        ...defaultPlanMeta(),
        tombstones: [
          { id: 'demo-thesis', kind: 'project', deletedAt: '2026-12-01T00:00:00Z' },
          { id: 'demo-learning', kind: 'project', deletedAt: '2026-12-01T00:00:00Z' },
        ],
      })
      const remote = demo()
      let counter = 0
      const merged = mergeKeepingBoth(base, local, remote, () => `copy-${++counter}`, '（副本）')
      assert.ok(!merged.some(item => item.id === 'demo-thesis'))
      assert.ok(!merged.some(item => item.id === 'demo-learning'))
      assert.ok(!merged.some(item => item.title.endsWith('（副本）')))
    }],
    ['project and review tombstones both stay deleted', () => {
      const meta = (reviews, tombstones = []) => ({
        id: '__planflow_meta__', title: 'meta', description: '', category: '系统', color: '#6d75df',
        priority: 'low', status: 'archived', startDate: '', endDate: '', stages: [], isSystem: true,
        planflowMeta: { ...defaultPlanMeta(), reviews, tombstones },
      })
      const review = (id, done) => ({ id, weekStart: '2026-11-30', done, unfinished: '', reasons: '', next: '', createdAt: '2026-12-01T00:00:00.000Z' })
      const base = [...demo(), meta([review('r1', 'base')])]
      const local = upsertPlanMeta(demo().filter(item => item.id !== 'demo-thesis'), {
        ...defaultPlanMeta(),
        reviews: [review('r1', 'local')],
        tombstones: [
          { id: 'demo-thesis', kind: 'project', deletedAt: '2026-12-01T00:00:00Z' },
          { id: 'r1', kind: 'review', deletedAt: '2026-12-01T00:00:00Z' },
        ],
      })
      const remote = [...demo(), meta([review('r1', 'remote')])]
      let counter = 0
      const merged = mergeKeepingBoth(base, local, remote, () => `copy-${++counter}`, '（副本）')
      assert.ok(!merged.some(item => item.id === 'demo-thesis'))
      assert.equal(getPlanMeta(merged).reviews.length, 0)
    }],
    ['keep-both preserves one-sided meta and copies a conflicting review', () => {
      const meta = reviews => ({
        id: '__planflow_meta__', title: 'meta', description: '', category: '系统', color: '#6d75df',
        priority: 'low', status: 'archived', startDate: '', endDate: '', stages: [], isSystem: true,
        planflowMeta: { ...defaultPlanMeta(), reviews },
      })
      const review = (id, done) => ({ id, weekStart: '2026-11-30', done, unfinished: '', reasons: '', next: '', createdAt: '2026-12-01T00:00:00.000Z' })
      const base = [...demo(), meta([review('same', 'base')])]
      const local = [...demo(), meta([review('same', 'local'), review('local-only', 'L')])]
      const remote = [...demo(), meta([review('same', 'remote'), review('remote-only', 'R')])]
      let counter = 0
      const merged = mergeKeepingBoth(base, local, remote, () => `copy-${++counter}`, '（副本）')
      const reviews = getPlanMeta(merged).reviews
      assert.deepEqual(reviews.map(item => item.id).sort(), ['copy-1', 'local-only', 'remote-only', 'same'])
      assert.equal(reviews.find(item => item.id === 'same').done, 'local')
      assert.equal(reviews.find(item => item.id === 'copy-1').copiedFrom, 'same')
    }],
    ['cross-missing local and remote projects are all preserved', () => {
      const clone = value => JSON.parse(JSON.stringify(value))
      const base = demo()
      const local = [clone(base[0])]
      const localExtra = clone(base[0]); localExtra.id = 'local-c'; localExtra.title = '本地C'
      local.push(localExtra)
      const remote = [clone(base[1])]
      const remoteExtra = clone(base[1]); remoteExtra.id = 'remote-d'; remoteExtra.title = '远端D'
      remote.push(remoteExtra)
      const merged = mergeKeepingBoth(base, local, remote, (() => { let i = 0; return () => `copy-${++i}` })(), '（副本）')
      const ids = merged.map(item => item.id).sort()
      assert.deepEqual(ids, ['demo-learning', 'demo-thesis', 'local-c', 'remote-d'])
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
    ['storage stats count empty data and handle serialization failure', () => {
      const empty = analyzeProjects([])
      assert.equal(empty.ok, true)
      assert.equal(empty.bytes, utf8Bytes('[]'))
      assert.equal(empty.projects, 0)
      assert.equal(empty.stages, 0)
      assert.equal(empty.tasks, 0)
      assert.equal(empty.subtasks, 0)
      assert.equal(empty.level, 'ok')
      assert.equal(empty.largestProjects.length, 0)
      assert.equal(empty.largestTasks.length, 0)

      const circular = { id: 'circular', title: '循环数据', status: 'active', stages: [] }
      circular.self = circular
      const broken = analyzeProjects([circular])
      assert.equal(broken.ok, false)
      assert.ok(broken.error)
      assert.equal(broken.bytes, 0)
      assert.equal(broken.projects, 1)
      assert.equal(broken.stages, 0)
    }],
    ['storage stats count demo projects, stages, tasks and checklist items', () => {
      const stats = analyzeProjects(demo())
      assert.equal(stats.ok, true)
      assert.ok(stats.bytes > 0)
      assert.equal(stats.projects, 2)
      assert.equal(stats.stages, 8)
      assert.equal(stats.tasks, 26)
      assert.equal(stats.subtasks, 84)
      assert.equal(stats.templates, 0)
      assert.equal(stats.largestProjects.length, 2)
      assert.ok(stats.largestProjects[0].bytes >= stats.largestProjects[1].bytes)
      assert.ok(stats.largestTasks.length > 0)
      assert.ok(stats.largestTasks[0].bytes >= stats.largestTasks[stats.largestTasks.length - 1].bytes)
    }],
    ['storage size thresholds and byte formatting are stable', () => {
      assert.equal(sizeLevel(SIZE_NOTICE_BYTES - 1), 'ok')
      assert.equal(sizeLevel(SIZE_NOTICE_BYTES), 'notice')
      assert.equal(sizeLevel(SIZE_WARNING_BYTES), 'warning')
      assert.equal(sizeLevel(SIZE_DANGER_BYTES), 'danger')
      assert.equal(formatBytes(0), '0 B')
      assert.equal(formatBytes(1024), '1.0 KB')
      assert.equal(formatBytes(1024 * 1024), '1.00 MB')
    }],
    ['localStorage stats classify full copies, backups and duplicates', () => {
      const storage = globalThis.window.localStorage
      storage.clear()
      const doc = JSON.stringify([demo()[0]])
      storage.setItem('planflow-v1-projects', doc)
      storage.setItem('planflow-v2-cloud-draft:u1', JSON.stringify({ projects: [demo()[0]] }))
      storage.setItem('planflow-v2-cloud-ack:u1', JSON.stringify({ projects: [demo()[1]] }))
      storage.setItem('planflow-v1-backup-preimport-test', doc)
      storage.setItem('planflow-v1-reviews:u1', '[]')
      const stats = analyzeLocalStorage(storage)
      assert.equal(stats.available, true)
      assert.equal(stats.keyCount, 5)
      assert.ok(stats.totalBytes > 0)
      assert.equal(stats.keys.find(item => item.key === 'planflow-v1-projects').category, 'main')
      assert.equal(stats.keys.find(item => item.key === 'planflow-v1-backup-preimport-test').backup, true)
      assert.equal(stats.keys.find(item => item.key === 'planflow-v2-cloud-draft:u1').fullCopy, true)
      assert.ok(stats.duplicateGroups.some(group =>
        group.keys.includes('planflow-v1-projects') && group.keys.includes('planflow-v1-backup-preimport-test')))
      assert.equal(analyzeLocalStorage(null).available, false)
    }],
    ['storage estimate handles success, unsupported and error', async () => {
      const ok = await readStorageEstimate(async () => ({ usage: 2048, quota: 4096 }))
      assert.equal(ok.status, 'ok')
      assert.equal(ok.usage, 2048)
      assert.equal(ok.quota, 4096)
      const unsupported = await readStorageEstimate(null)
      assert.equal(unsupported.status, 'unsupported')
      const failed = await readStorageEstimate(async () => { throw new Error('estimate blocked') })
      assert.equal(failed.status, 'error')
      assert.equal(failed.reason, 'estimate blocked')
    }],
    ['time cleanup aggregates idempotently and preserves total hours', () => {
      const project = {
        id: 'p1', title: '清理项目', description: '', category: '测试', color: '#6d75df', priority: 'medium', status: 'active', startDate: '', endDate: '',
        stages: [{ id: 's1', title: '阶段', description: '', startDate: '', endDate: '', tasks: [{
          id: 't1', title: '任务', description: '', status: 'todo', priority: 'medium', startDate: '', dueDate: '', estimatedHours: 0,
          completionCriteria: '', steps: [], cautions: [], subtasks: [], notes: [], resources: [], manualActualHours: 3.5, actualHours: 5,
        }] }],
      }
      const stage = project.stages[0]
      const task = stage.tasks[0]
      const entries = [
        { id: 'entry-1', taskId: task.id, projectId: project.id, stageId: stage.id, startedAt: '2026-01-15T10:00:00.000Z', endedAt: '2026-01-15T11:00:00.000Z', seconds: 3600 },
        { id: 'entry-2', taskId: task.id, projectId: project.id, stageId: stage.id, startedAt: '2026-01-16T10:00:00.000Z', endedAt: '2026-01-16T10:30:00.000Z', seconds: 1800 },
        { id: 'entry-3', taskId: 'ghost-task', projectId: 'ghost-project', stageId: 'ghost-stage', startedAt: '2026-01-20T10:00:00.000Z', endedAt: '2026-01-20T12:00:00.000Z', seconds: 7200, taskTitle: '已删除任务', projectTitle: '已删除项目' },
      ]
      const projects = [project, metaProject({ ...defaultPlanMeta(), timeEntries: entries })]
      const request = { kind: 'timeEntries', start: '2026-01-01', end: '2026-01-31' }
      assert.equal(previewCleanup(projects, request).count, 3)
      const result = applyCleanup(projects, request, '2026-02-01T00:00:00.000Z')
      assert.equal(result.ok, true, result.error)
      assert.equal(result.deletedCount, 3)
      assert.equal(result.hoursBefore, 7)
      assert.equal(result.hoursAfter, 7)
      const nextMeta = getPlanMeta(result.next)
      assert.equal(nextMeta.timeEntries.length, 0)
      assert.equal(nextMeta.hourlySummaries.length, 2)
      const taskSummary = nextMeta.hourlySummaries.find(item => item.taskId === task.id)
      assert.equal(taskSummary.seconds, 5400)
      assert.equal(taskSummary.absorbedIntoTask, true)
      const ghostSummary = nextMeta.hourlySummaries.find(item => item.taskId === 'ghost-task')
      assert.equal(ghostSummary.seconds, 7200)
      assert.equal(ghostSummary.absorbedIntoTask, false)
      const nextTask = result.next.find(item => item.id === project.id).stages[0].tasks[0]
      assert.equal(nextTask.manualActualHours, 5)
      assert.equal(nextTask.actualHours, 5)

      const again = applyCleanup(result.next, request, '2026-02-02T00:00:00.000Z')
      assert.equal(again.ok, true)
      assert.equal(again.deletedCount, 0)
      assert.equal(getPlanMeta(again.next).hourlySummaries.length, 2)
      const mismatch = applyCleanup(result.next, { ...request, expectedRecordIds: ['wrong-id'] }, '2026-02-03T00:00:00.000Z')
      assert.equal(mismatch.ok, false)
    }],
    ['time cleanup handles missing manual hours and cross-day entries', () => {
      const project = {
        id: 'p2', title: '跨天项目', description: '', category: '测试', color: '#6d75df', priority: 'medium', status: 'active', startDate: '', endDate: '',
        stages: [{ id: 's2', title: '阶段', description: '', startDate: '', endDate: '', tasks: [{
          id: 't2', title: '跨天任务', description: '', status: 'todo', priority: 'medium', startDate: '', dueDate: '', estimatedHours: 0,
          completionCriteria: '', steps: [], cautions: [], subtasks: [], notes: [], resources: [],
        }] }],
      }
      const task = project.stages[0].tasks[0]
      const entry = {
        id: 'cross-day', taskId: task.id, projectId: project.id, stageId: project.stages[0].id,
        startedAt: '2026-01-15T23:30:00.000Z', endedAt: '2026-01-16T00:30:00.000Z', seconds: 3600,
      }
      const projects = [project, metaProject({ ...defaultPlanMeta(), timeEntries: [entry] })]
      const result = applyCleanup(projects, { kind: 'timeEntries', start: '2026-01-15', end: '2026-01-16' }, '2026-02-01T00:00:00.000Z')
      assert.equal(result.ok, true, result.error)
      assert.equal(result.deletedCount, 1)
      assert.equal(result.hoursBefore, 1)
      assert.equal(result.hoursAfter, 1)
      const nextTask = result.next.find(item => item.id === project.id).stages[0].tasks[0]
      assert.equal(nextTask.manualActualHours, 1)
      assert.equal(nextTask.actualHours, 1)
      const summary = getPlanMeta(result.next).hourlySummaries[0]
      assert.equal(summary.firstStartedAt, entry.startedAt)
      assert.equal(summary.lastEndedAt, entry.endedAt)
    }],
    ['time cleanup handles deleted project, deleted task and cross-month records', () => {
      const project = {
        id: 'p-mixed', title: '混合项目', description: '', category: '测试', color: '#6d75df', priority: 'medium', status: 'active', startDate: '', endDate: '',
        stages: [{ id: 's-mixed', title: '阶段', description: '', startDate: '', endDate: '', tasks: [{
          id: 't-mixed', title: '现役任务', description: '', status: 'todo', priority: 'medium', startDate: '', dueDate: '', estimatedHours: 0,
          completionCriteria: '', steps: [], cautions: [], subtasks: [], notes: [], resources: [], manualActualHours: 1, actualHours: 3,
        }] }],
      }
      const entries = [
        { id: 'active-jan', taskId: 't-mixed', projectId: 'p-mixed', stageId: 's-mixed', startedAt: '2026-01-10T10:00:00.000Z', endedAt: '2026-01-10T11:00:00.000Z', seconds: 3600 },
        { id: 'active-feb', taskId: 't-mixed', projectId: 'p-mixed', stageId: 's-mixed', startedAt: '2026-02-10T10:00:00.000Z', endedAt: '2026-02-10T11:00:00.000Z', seconds: 3600 },
        { id: 'ghost-task', taskId: 'ghost-task', projectId: 'p-mixed', stageId: 's-mixed', startedAt: '2026-01-05T10:00:00.000Z', endedAt: '2026-01-05T12:00:00.000Z', seconds: 7200, taskTitle: '已删除任务' },
        { id: 'ghost-project', taskId: 'ghost-project-task', projectId: 'deleted-project', stageId: 'deleted-stage', startedAt: '2026-02-05T10:00:00.000Z', endedAt: '2026-02-05T13:00:00.000Z', seconds: 10800, taskTitle: '已删除项目任务', projectTitle: '已删除项目' },
      ]
      const projects = [project, metaProject({ ...defaultPlanMeta(), timeEntries: entries })]
      const result = applyCleanup(projects, { kind: 'timeEntries', start: '0000-01-01', end: '9999-12-31' }, '2026-03-01T00:00:00.000Z')
      assert.equal(result.ok, true, result.error)
      assert.equal(result.deletedCount, 4)
      assert.equal(result.hoursBefore, 8)
      assert.equal(result.hoursAfter, 8)
      const nextMeta = getPlanMeta(result.next)
      assert.equal(nextMeta.timeEntries.length, 0)
      assert.equal(nextMeta.hourlySummaries.length, 4)
      const activeSummaries = nextMeta.hourlySummaries.filter(item => item.taskId === 't-mixed')
      assert.deepEqual(activeSummaries.map(item => item.month).sort(), ['2026-01', '2026-02'])
      assert.ok(activeSummaries.every(item => item.absorbedIntoTask === true))
      assert.equal(nextMeta.hourlySummaries.find(item => item.taskId === 'ghost-task').seconds, 7200)
      assert.equal(nextMeta.hourlySummaries.find(item => item.taskId === 'ghost-project-task').seconds, 10800)
      const nextTask = result.next.find(item => item.id === 'p-mixed').stages[0].tasks[0]
      assert.equal(nextTask.manualActualHours, 3)
      assert.equal(nextTask.actualHours, 3)
    }],
    ['time cleanup rejects changed selection with a specific reason', () => {
      const projects = [demo()[0], metaProject({ ...defaultPlanMeta(), timeEntries: [time_entry_fixture('x', demo()[0])] })]
      const result = applyCleanup(projects, { kind: 'timeEntries', start: '0000-01-01', end: '9999-12-31', expectedRecordIds: ['not-there'] }, '2026-03-01T00:00:00.000Z')
      assert.equal(result.ok, false)
      assert.match(result.error || '', /数据已变化/)
    }],
    ['legacy cleanup logs are stripped without touching tombstones or summaries', () => {
      const project = demo()[0]
      project.planflowMeta = {
        ...defaultPlanMeta(),
        cleanupLogs: [{ id: 'legacy', at: '2026-01-01T00:00:00.000Z' }],
        tombstones: [{ id: 'keep-project', kind: 'project', deletedAt: '2026-01-01T00:00:00.000Z' }],
        hourlySummaries: [{ id: 'keep-hours' }],
        checkinSummaries: [{ id: 'keep-checkin' }],
      }
      const stripped = stripLegacyCleanupLogs([project])
      assert.equal(stripped.changed, true)
      const meta = stripped.projects[0].planflowMeta
      assert.equal('cleanupLogs' in meta, false)
      assert.equal(meta.tombstones.length, 1)
      assert.equal(meta.hourlySummaries.length, 1)
      assert.equal(meta.checkinSummaries.length, 1)
      assert.equal(stripLegacyCleanupLogs(stripped.projects).changed, false)
    }],
    ['storage descriptions classify empty and invalid copies', () => {
      const valid = JSON.stringify([demo()[0]])
      assert.equal(describeStorageEntry('empty-string', '').empty, true)
      assert.equal(describeStorageEntry('empty-array', '[]').empty, true)
      assert.equal(describeStorageEntry('empty-object', '{}').empty, true)
      assert.equal(describeStorageEntry('empty-projects', '{"projects":[]}').empty, true)
      assert.equal(describeStorageEntry('no-business-data', '[{"foo":1}]').empty, true)
      assert.equal(describeStorageEntry('invalid', '{bad').valid, false)
      assert.match(describeStorageEntry('invalid', '{bad').summary, /无法解析/)
      const validDescription = describeStorageEntry('valid', valid)
      assert.equal(validDescription.empty, false)
      assert.equal(validDescription.valid, true)
      assert.equal(validDescription.projectCount, 1)
    }],
    ['stored projects parser handles arrays, wrappers and empty copies', () => {
      const valid = JSON.stringify([demo()[0]])
      assert.equal(parseStoredProjects(valid).projects.length, 1)
      assert.equal(parseStoredProjects(JSON.stringify({ projects: [demo()[0]] })).projects.length, 1)
      assert.match(parseStoredProjects('[]').error, /空副本/)
      assert.match(parseStoredProjects('{bad').error, /有效 JSON/)
      assert.match(parseStoredProjects(JSON.stringify({ foo: 1 })).error, /项目数组/)
    }],
    ['checkin cleanup writes a monthly summary and keeps historical counts', () => {
      const task = { id: 'checkin-1', title: '每日打卡', description: '', startDate: '', endDate: '', createdAt: '2026-01-01T00:00:00.000Z' }
      const records = [
        { id: 'r1', taskId: task.id, date: '2026-01-03', checkedAt: '2026-01-03T08:00:00.000Z' },
        { id: 'r2', taskId: task.id, date: '2026-01-03', checkedAt: '2026-01-03T09:00:00.000Z' },
        { id: 'r3', taskId: task.id, date: '2026-01-04', checkedAt: '2026-01-04T08:00:00.000Z' },
        { id: 'r4', taskId: task.id, date: '2026-02-01', checkedAt: '2026-02-01T08:00:00.000Z' },
      ]
      const projects = [metaProject({ ...defaultPlanMeta(), checkinTasks: [task], checkinRecords: records })]
      const request = { kind: 'checkinRecords', start: '2026-01-01', end: '2026-01-31' }
      const result = applyCleanup(projects, request, '2026-02-02T00:00:00.000Z')
      assert.equal(result.ok, true, result.error)
      assert.equal(result.deletedCount, 3)
      assert.equal(result.checkinBefore, 4)
      assert.equal(result.checkinAfter, 4)
      const nextMeta = getPlanMeta(result.next)
      assert.equal(nextMeta.checkinRecords.length, 1)
      assert.equal(nextMeta.checkinSummaries.length, 1)
      assert.equal(nextMeta.checkinSummaries[0].checkedDays, 2)
      assert.equal(nextMeta.checkinSummaries[0].checkedCount, 3)
      assert.deepEqual(nextMeta.checkinSummaries[0].dates, ['2026-01-03', '2026-01-04'])
      const again = applyCleanup(result.next, request, '2026-02-03T00:00:00.000Z')
      assert.equal(again.ok, true)
      assert.equal(again.deletedCount, 0)
    }],
    ['project and history tombstones prevent remote resurrection', () => {
      const base = demo()
      const remote = demo()
      remote[0].title = '远端修改'
      const local = [{ ...demo()[1] }, metaProject({ ...defaultPlanMeta(), tombstones: [{ id: base[0].id, kind: 'project', deletedAt: '2026-12-01T00:00:00.000Z' }] })]
      const merged = mergeProjectDocuments(base, local, remote)
      assert.equal(merged.merged.some(item => item.id === base[0].id), false)
      const both = mergeKeepingBoth(base, local, remote, (() => { let index = 0; return () => `copy-${index++}` })())
      assert.equal(both.some(item => item.id === base[0].id), false)
      assert.equal(both.some(item => item.title.includes('远端修改')), false)

      const entry = { id: 'history-entry', taskId: 't1', projectId: 'p1', stageId: 's1', startedAt: '2026-01-01T00:00:00.000Z', endedAt: '2026-01-01T01:00:00.000Z', seconds: 3600 }
      const mBase = { ...defaultPlanMeta(), timeEntries: [entry] }
      const mRemote = { ...defaultPlanMeta(), timeEntries: [{ ...entry, seconds: 7200 }] }
      const mLocal = { ...defaultPlanMeta(), timeEntries: [], tombstones: [{ id: entry.id, kind: 'timeEntry', deletedAt: '2026-12-01T00:00:00.000Z' }] }
      const mergedHistory = mergeProjectDocuments([metaProject(mBase)], [metaProject(mLocal)], [metaProject(mRemote)])
      assert.equal(getPlanMeta(mergedHistory.merged).timeEntries.length, 0)
      assert.equal(getPlanMeta(mergedHistory.merged).tombstones.length, 1)

      const checkinMeta = {
        ...defaultPlanMeta(),
        checkinTasks: [{ id: 'ct1', title: '洗澡', description: '', startDate: '', endDate: '', createdAt: '2026-01-01T00:00:00.000Z' }],
        checkinRecords: [{ id: 'cr1', taskId: 'ct1', date: '2026-01-02', checkedAt: '2026-01-02T00:00:00.000Z' }],
        checkinSummaries: [{ id: 'sum1', taskId: 'ct1', taskTitle: '洗澡' }],
        tombstones: [
          { id: 'ct1', kind: 'checkinTask', deletedAt: '2026-12-01T00:00:00.000Z' },
          { id: 'cr1', kind: 'checkinRecord', deletedAt: '2026-12-01T00:00:00.000Z' },
        ],
      }
      const filtered = filterTombstonedMeta(checkinMeta)
      assert.equal(filtered.checkinTasks.length, 0)
      assert.equal(filtered.checkinRecords.length, 0)
      assert.equal(filtered.checkinSummaries.length, 0)
    }],
    ['tombstones merge by latest time and prune by retention', () => {
      const older = { id: 'p1', kind: 'project', deletedAt: '2026-11-01T00:00:00.000Z' }
      const newer = { ...older, deletedAt: '2026-11-02T00:00:00.000Z' }
      const merged = mergeTombstones([older], [newer])
      assert.equal(merged.length, 1)
      assert.equal(merged[0].deletedAt, newer.deletedAt)
      const pruned = pruneTombstones([
        { id: 'old', kind: 'project', deletedAt: '2026-01-01T00:00:00.000Z' },
        { id: 'recent', kind: 'project', deletedAt: '2026-11-01T00:00:00.000Z' },
      ], Date.parse('2026-12-03T00:00:00.000Z'))
      assert.deepEqual(pruned.map(item => item.id), ['recent'])
    }],
    ['pomodoro settings normalize minutes and long-break interval', () => {
      assert.deepEqual(normalizePomodoroSettings(null), { focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15, longBreakEvery: 4 })
      assert.deepEqual(normalizePomodoroSettings({ focusMinutes: 0, shortBreakMinutes: 999, longBreakMinutes: 12.6, longBreakEvery: 99 }), { focusMinutes: 1, shortBreakMinutes: 180, longBreakMinutes: 13, longBreakEvery: 12 })
      assert.deepEqual(normalizePomodoroSettings({ focusMinutes: 40, shortBreakMinutes: 8, longBreakMinutes: 20, longBreakEvery: 1 }), { focusMinutes: 40, shortBreakMinutes: 8, longBreakMinutes: 20, longBreakEvery: 2 })
      assert.equal(phaseMinutes('focus', { focusMinutes: 40, shortBreakMinutes: 8, longBreakMinutes: 20, longBreakEvery: 2 }), 40)
      assert.equal(phaseMinutes('long', { focusMinutes: 40, shortBreakMinutes: 8, longBreakMinutes: 20, longBreakEvery: 2 }), 20)
    }],
    ['pomodoro automatic cycle reaches long break and resets', () => {
      const settings = { focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15, longBreakEvery: 3 }
      assert.deepEqual(nextPhase('focus', 0, settings), { mode: 'short', cycleFocusCount: 1 })
      assert.deepEqual(nextPhase('short', 1, settings), { mode: 'focus', cycleFocusCount: 1 })
      assert.deepEqual(nextPhase('focus', 2, settings), { mode: 'long', cycleFocusCount: 3 })
      assert.deepEqual(nextPhase('long', 3, settings), { mode: 'focus', cycleFocusCount: 0 })
      assert.deepEqual(nextPhase('focus', 1, settings, { countFocus: false }), { mode: 'short', cycleFocusCount: 1 })
      assert.deepEqual(upcomingPhase(settings, 2), { mode: 'long', cycleFocusCount: 3 })
    }],
    ['pomodoro active phase uses a target end time and stable session id', () => {
      const settings = { focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15, longBreakEvery: 4 }
      const active = createActivePomodoro('focus', 0, settings, { now: Date.parse('2026-12-04T08:00:00.000Z'), deviceId: 'tab-a', sessionId: 's-1', taskId: 't-1' })
      assert.equal(active.startedAt, '2026-12-04T08:00:00.000Z')
      assert.equal(active.endsAt, '2026-12-04T08:25:00.000Z')
      assert.equal(active.cycleFocusCount, 0)
      assert.equal(active.sessionId, 's-1')
      assert.equal(active.taskId, 't-1')
      assert.equal(active.remainingSeconds, null)
      assert.equal(active.minutes, 25)
    }],
    ['hour display removes floating tails and keeps estimated/actual consistent', () => {
      assert.equal(formatHours(0), '0')
      assert.equal(formatHours(20), '20')
      assert.equal(formatHours(0.009000000000000001), '0.01')
      assert.equal(formatHours(1.5), '1.5')
      assert.equal(formatHours(0.1), '0.1')
      assert.equal(formatHours(0.004), '<0.01')
      const entries = [{ id: 'e1', taskId: 't1', projectId: 'p1', stageId: 's1', startedAt: '2026-12-04T09:00:00.000Z', endedAt: '2026-12-04T09:00:36.000Z', seconds: 36 }]
      assert.equal(formatHours(timedHours(entries, 't1')), '0.01')
      assert.equal(formatHours(totalActualHours(0, timedHours(entries, 't1'))), '0.01')
    }],
    ['template application resets nested completion, hours and nested ids', () => {
      const nested = { id: 'sub-old', title: '父项', done: true, children: [{ id: 'sub-child-old', title: '子项', done: true, children: [{ id: 'sub-grand-old', title: '孙项', done: true }] }] }
      const project = {
        id: 'tmpl-old', title: '毕业设计模板', description: '', category: '模板', color: '#6d75df', priority: 'high', status: 'active', startDate: '2026-01-01', endDate: '2026-12-31', isTemplate: true,
        stages: [{ id: 'stage-old', title: '阶段', description: '', startDate: '2026-01-01', endDate: '2026-12-31', tasks: [{
          id: 'task-old', title: '任务', description: '', status: 'done', priority: 'high', startDate: '2026-01-01', dueDate: '2026-02-01', estimatedHours: 3, completionCriteria: '完成',
          steps: ['一步'], cautions: ['注意'], subtasks: [nested], notes: [{ id: 'note-old', date: '2026-02-01', content: '旧记录' }], resources: [],
          actualHours: 5, manualActualHours: 2, focusSeconds: 1200, completedAt: '2026-02-01', plannedStart: '2026-01-02T09:00', plannedEnd: '2026-01-02T10:00',
        }] }],
      }
      let seq = 0
      const built = buildProjectFromTemplate(project, () => `new-${++seq}`, { title: '新项目' })
      const task = built.stages[0].tasks[0]
      assert.equal(built.title, '新项目')
      assert.equal(built.isTemplate, false)
      assert.equal(task.status, 'todo')
      assert.equal(task.manualActualHours, undefined)
      assert.equal(task.focusSeconds, undefined)
      assert.equal(task.actualHours, undefined)
      assert.equal(task.completedAt, undefined)
      assert.equal(task.plannedStart, undefined)
      assert.equal(task.plannedEnd, undefined)
      assert.equal(task.notes.length, 0)
      const allNodes = (nodes) => nodes.flatMap(node => [node, ...(node.children ? allNodes(node.children) : [])])
      const nodes = allNodes(task.subtasks)
      assert.equal(nodes.length, 3)
      assert.ok(nodes.every(node => node.done === false))
      assert.ok(nodes.every(node => node.id.startsWith('new-') && !node.id.endsWith('-old')))
      assert.equal(new Set(nodes.map(node => node.id)).size, 3)
      const duplicates = duplicateProject(project, () => `dup-${++seq}`, '')
      const dupNodes = allNodes(duplicates.stages[0].tasks[0].subtasks)
      assert.ok(dupNodes.every(node => node.id.startsWith('dup-')))
      assert.equal(new Set(dupNodes.map(node => node.id)).size, 3)
      const withFocus = JSON.parse(JSON.stringify(project))
      withFocus.stages[0].tasks[0].focusSeconds = 1800
      withFocus.stages[0].tasks[0].manualActualHours = 1
      withFocus.stages[0].tasks[0].actualHours = 2.5
      const focusCopy = duplicateProject(withFocus, () => `focus-${++seq}`, '')
      assert.equal(focusCopy.stages[0].tasks[0].focusSeconds, undefined)
      assert.equal(focusCopy.stages[0].tasks[0].actualHours, 2)
    }],
    ['focus sessions credit active seconds exactly once and reverse on delete', () => {
      const project = {
        id: 'p1', title: '项目', description: '', category: '', color: '#6d75df', priority: 'medium', status: 'active', startDate: '', endDate: '',
        stages: [{ id: 's1', title: '阶段', description: '', startDate: '', endDate: '', tasks: [{
          id: 't1', title: '任务', description: '', status: 'todo', priority: 'medium', startDate: '', dueDate: '', estimatedHours: 1, completionCriteria: '',
          steps: [], cautions: [], subtasks: [], notes: [], resources: [], actualHours: 1,
        }] }],
      }
      const session = { id: 'f1', mode: 'focus', taskId: 't1', startedAt: '2026-12-05T08:00:00.000Z', endedAt: '2026-12-05T08:01:30.000Z', minutes: 2, seconds: 90, creditedSeconds: 90, completed: true }
      const credited = applyFocusSession([project], session)
      const task = credited[0].stages[0].tasks[0]
      assert.equal(task.focusSeconds, 90)
      assert.equal(task.actualHours, 1.025)
      assert.equal(getPlanMeta(credited).focusSessions.length, 1)
      assert.deepEqual(applyFocusSession(credited, session), credited)
      const removed = removeFocusSession(credited, 'f1')
      assert.equal(removed[0].stages[0].tasks[0].focusSeconds, 0)
      assert.equal(removed[0].stages[0].tasks[0].actualHours, 1)
      assert.equal(getPlanMeta(removed).focusSessions.length, 0)
      assert.deepEqual(removeFocusSession(removed, 'f1'), removed)
      const rest = applyFocusSession([project], { ...session, id: 'f2', mode: 'short', creditedSeconds: 0, seconds: 300 })
      assert.equal(rest[0].stages[0].tasks[0].focusSeconds, undefined)
      assert.equal(totalActualHours(1, 1, 3600), 3)
      const now = Date.parse('2026-12-05T08:00:00.000Z')
      assert.equal(activeFocusSeconds({ mode: 'focus', startedAt: '2026-12-05T08:00:00.000Z', endsAt: '2026-12-05T08:10:00.000Z', remainingSeconds: null, deviceId: '', minutes: 25 }, now), 900)
      assert.equal(activeFocusSeconds({ mode: 'focus', startedAt: '2026-12-05T08:00:00.000Z', endsAt: null, remainingSeconds: 600, deviceId: '', minutes: 25 }, now), 900)
      assert.equal(activeFocusSeconds({ mode: 'focus', startedAt: '2026-12-05T07:50:00.000Z', endsAt: '2026-12-05T08:00:00.000Z', remainingSeconds: null, deviceId: '', minutes: 10 }, now), 600)
    }],
    ['backup reminder interval and same-day dismissal are stable', () => {
      assert.equal(backupDaysSince('2026-11-30', '2026-12-05'), 5)
      assert.equal(backupDaysSince(null, '2026-12-05'), null)
      assert.equal(shouldShowBackupReminder(null, '2026-12-05'), false)
      assert.equal(shouldShowBackupReminder(null, '2026-12-05', '2026-12-05'), false)
      assert.equal(shouldShowBackupReminder(null, '2026-12-05', null, 14, '2026-11-01'), true)
      assert.equal(shouldShowBackupReminder(null, '2026-12-05', null, 14, '2026-12-01'), false)
      assert.equal(shouldShowBackupReminder('2026-12-01', '2026-12-05'), false)
      assert.equal(shouldShowBackupReminder('2026-11-20', '2026-12-05'), true)
      assert.equal(shouldShowBackupReminder('2026-11-20', '2026-12-05', null, 30), false)
    }],
    ['weekly review summary fills done, unfinished and next week only', () => {
      const task = (id, title, status, dueDate, completedAt) => ({ id, title, description: '', status, priority: 'medium', startDate: '', dueDate, estimatedHours: 1, completionCriteria: '', steps: [], cautions: [], subtasks: [], notes: [], resources: [], ...(completedAt ? { completedAt } : {}) })
      const project = { id: 'p1', title: '项目甲', description: '', category: '', color: '#6d75df', priority: 'medium', status: 'active', startDate: '', endDate: '', stages: [{ id: 's1', title: '阶段', description: '', startDate: '', endDate: '', tasks: [
        task('done', '本周完成', 'done', '2026-12-02', '2026-12-02'),
        task('unfinished', '本周未完成', 'todo', '2026-12-04'),
        task('overdue', '历史逾期', 'todo', '2026-11-20'),
        task('next', '下周任务', 'todo', '2026-12-09'),
        task('later', '以后任务', 'todo', '2027-01-01'),
      ] }] }
      const summary = weeklyReviewSummary([project], '2026-12-05')
      assert.match(summary.done, /本周完成/)
      assert.doesNotMatch(summary.done, /本周未完成/)
      assert.match(summary.unfinished, /本周未完成/)
      assert.match(summary.unfinished, /历史逾期/)
      assert.doesNotMatch(summary.unfinished, /本周完成/)
      assert.match(summary.next, /下周任务/)
      assert.doesNotMatch(summary.next, /以后任务/)
    }],
    ['account switching distinguishes direct switch and first interactive login', () => {
      assert.equal(isDirectAccountSwitch('a', 'b'), true)
      assert.equal(isDirectAccountSwitch('a', 'a'), false)
      assert.equal(isDirectAccountSwitch(null, 'b'), false)
      assert.equal(isDirectAccountSwitch('a', null), false)
      assert.equal(isInteractiveInitialLogin(null, 'b', 'SIGNED_IN'), true)
      assert.equal(isInteractiveInitialLogin('a', 'b', 'SIGNED_IN'), false)
      assert.equal(isInteractiveInitialLogin(null, 'b', 'INITIAL_SESSION'), false)
    }],
    ['web push subscription and deep-link helpers are strict', () => {
      assert.equal(urlBase64ToUint8Array(PUSH_P256).byteLength, 65)
      assert.equal(urlBase64ToUint8Array(PUSH_AUTH).byteLength, 16)
      assert.equal(isValidVapidPublicKey(PUSH_P256), true)
      assert.equal(isValidVapidPublicKey('not-a-key'), false)
      assert.equal(isValidPushEndpoint('https://push.example.com/sub'), true)
      assert.equal(isValidPushEndpoint('http://localhost:5173/push'), true)
      assert.equal(isValidPushEndpoint('http://example.com/push'), false)
      const subscription = { endpoint: 'https://push.example.com/sub', expirationTime: null, keys: { p256dh: PUSH_P256, auth: PUSH_AUTH } }
      assert.deepEqual(parsePushSubscription(subscription), subscription)
      assert.equal(parsePushSubscription({ ...subscription, keys: { p256dh: PUSH_P256, auth: 'bad' } }), null)
      assert.equal(parsePushSubscription({ ...subscription, endpoint: 'ftp://push.example.com/sub' }), null)
      const target = { projectId: 'p 1', stageId: 's/1', taskId: 't?1' }
      const link = buildPushDeepLink('https://planflow.example', target)
      assert.equal(new URL(link).searchParams.get('pushProject'), 'p 1')
      assert.match(link, /#projects$/)
      assert.deepEqual(parsePushTarget(new URL(link).search), target)
      assert.equal(parsePushTarget('?push=1'), null)
      assert.equal(stripPushQuery('https://planflow.example/?push=1&pushProject=p&pushStage=s&pushTask=t&keep=1#projects'), '/?keep=1#projects')
      assert.deepEqual(parsePushTargetMessage({ type: 'PLANFLOW_OPEN_TASK', ...target }), target)
      assert.equal(parsePushTargetMessage({ type: 'PLANFLOW_OPEN_TASK', projectId: 'p' }), null)
    }],
    ['web push reminder selection and notification payload are deterministic', () => {
      const projects = [
        project('main', [
          task('overdue', { dueDate: '2026-12-05' }),
          task('due-today', { dueDate: '2026-12-07', priority: 'high' }),
          task('important-no-date', { priority: 'high' }),
          task('important-soon', { dueDate: '2026-12-10', priority: 'high' }),
          task('not-important-yet', { dueDate: '2026-12-20', priority: 'high' }),
          task('done', { dueDate: '2026-12-07', status: 'done' }),
        ]),
        project('archived', [task('archived-task', { dueDate: '2026-12-07' })], { status: 'archived' }),
        project('template', [task('template-task', { dueDate: '2026-12-07' })], { isTemplate: true }),
      ]
      const { androidPlan, currentSlot } = require(path.join(outDir, 'lib', 'androidPlan.js'))
      const morning = androidPlan(projects, new Date('2026-12-07T08:59'))
      assert.equal(new Set(morning.map(s=>s.wall.slice(0,10))).size,14)
      assert.deepEqual(morning.slice(0,3).map(s=>s.reminders[0].kind),['overdue','due-today','important'])
      assert.equal(morning[2].reminders.length,2)
      assert.equal(morning[2].actionTypeId,'group')
      const slot = morning[0]
      const at = new Date('2026-12-07T09:05')
      assert.equal(slot.actionTypeId,'task')
      assert.equal(currentSlot(projects,slot.id,slot.signature,at).reminders.length,1)
      assert.equal(currentSlot(projects,slot.id,slot.signature,new Date('2026-12-08T10:00')),undefined)
      assert.equal(currentSlot(projects,slot.id,slot.signature,new Date('2026-12-07T08:55')),undefined)
      assert.equal(currentSlot(projects,slot.id,'changed',at),undefined)
      const single=[project('one',[task('only',{dueDate:'2026-12-07'})])]
      const first=androidPlan(single,new Date('2026-12-07T08:00'))[0]
      assert.equal(first.actionTypeId,'task')
      const scheduledTask=single[0].stages[0].tasks[0]
      scheduledTask.plannedSlots=[
        {start:'2026-12-07T09:15',end:'2026-12-07T10:45'},
        {start:'2026-12-07T23:45',end:'2026-12-08T00:15'}]
      const daily=upsertPlanMeta(single,{...defaultPlanMeta(),reminderSettings:{
        dailyPlanEnabled:true,dailyPlanTime:'08:35',taskAdvanceDays:0,taskReminderTime:'09:00',overdueEnabled:true}})
      const schedule=androidPlan(daily,new Date('2026-12-07T07:00'),1)
      assert.deepEqual(schedule.map(n=>n.reminders[0].kind),['daily-plan','due-today','slot-start','slot-start'])
      assert.equal(schedule[0].schedule.at.getMinutes(),35)
      assert.match(schedule[2].body,/09:15–10:45 · 1 小时 30 分钟/)
      assert.match(schedule[3].body,/23:45–12-08 00:15 · 30 分钟/)
      assert.equal(currentSlot(daily,schedule[2].id,schedule[2].signature,new Date('2026-12-07T09:16')).actionTypeId,'task')
      scheduledTask.reminderEnabled=false
      assert.equal(androidPlan(daily,new Date('2026-12-07T07:00'),1).length,0)
      scheduledTask.reminderEnabled=true
      assert.equal(androidPlan(single,new Date('2026-12-07T10:00'),1).length,1)
      single[0].stages[0].tasks[0].status='done'
      assert.equal(currentSlot(single,first.id,first.signature,at),undefined)
      assert.equal(morning[0].schedule.at.getHours(), 9)
      assert.equal(morning[0].title, '任务已逾期 2 天')
      assert.ok(!schedule[0].body.includes('only'))
      assert.match(schedule[0].body,/1 项任务/)
      const overdue=androidPlan(projects,new Date('2026-12-23T08:00'),1).find(s=>s.reminders[0].kind==='overdue')
      assert.equal(overdue.reminders.length,4)
      assert.match(overdue.title,/4 项任务已逾期/)
      assert.ok(overdue.body.includes('等任务已逾期'))
      const {defaults}=require(path.join(outDir,'lib','androidPlan.js'))
      const from=new Date('2026-12-07T07:00')
      const temp=project('__planflow_inbox__',[task('temp',{plannedStart:'2026-12-07T09:15',plannedEnd:'2026-12-07T09:45'})],{isSystem:true})
      const ordinary=project('normal',[task('regular',{plannedSlots:scheduledTask.plannedSlots})])
      const starts=androidPlan([ordinary,temp],from,1,{...defaults,lead:5}).filter(r=>r.reminders[0].kind==='slot-start')
      assert.deepEqual(starts.map(r=>r.wall),['2026-12-07T09:10','2026-12-07T23:40'])
      assert.equal(starts[0].reminders.length,2)
      assert.equal(starts[1].reminders[0].taskId,'regular')
      assert.equal(androidPlan([ordinary],from,1,{...defaults,lead:-1}).filter(r=>r.reminders[0].kind==='slot-start').length,0)
      assert.equal(androidPlan(projects,new Date('2026-12-07T07:00'),1,{...defaults,quiet:true,to:'10:00'}).length,0)
      assert.equal(new Set(androidPlan(projects, new Date('2026-12-07T09:01')).map(s=>s.wall.slice(0,10))).size,13)
      assert.deepEqual(androidPlan([]), [])
      const reminders = collectPushReminders(projects, '2026-12-07', { ownerKey: 'user-1' })
      assert.deepEqual(reminders.map(item => item.taskId), ['overdue', 'due-today', 'important-no-date', 'important-soon'])
      assert.equal(reminders[0].kind, 'overdue')
      assert.equal(reminders[1].kind, 'due-today')
      assert.equal(reminders[2].kind, 'important')
      assert.equal(reminders[0].dedupeKey, 'user-1:overdue:2026-12-07:overdue')
      const payload = buildPushMessage(reminders[0])
      assert.equal(payload.type, 'task-reminder')
      assert.match(payload.body, /已逾期/)
      assert.equal(payload.tag, 'planflow-task-overdue')
      assert.deepEqual(payload.data, { projectId: 'main', stageId: 'main-s', taskId: 'overdue' })
    }],
    ['daily plan only counts active scheduled tasks once, including overnight overlap', () => {
      const slot = (start,end) => ({start:'2026-12-17T'+start,end:'2026-12-17T'+end})
      const data = upsertPlanMeta([project('p',[
        task('late',{dueDate:'2026-12-01'}), task('today',{dueDate:'2026-12-17'}),
        task('done',{status:'done',plannedSlots:[slot('10:00','11:00')]}),
        task('muted',{reminderEnabled:false,plannedSlots:[slot('11:00','12:00')]}),
        task('split',{plannedSlots:[slot('16:00','17:00'),slot('09:00','10:00')]}),
        task('overnight',{plannedStart:'2026-12-16T23:00',plannedEnd:'2026-12-17T01:00'}),
        task('midnight',{plannedStart:'2026-12-16T22:00',plannedEnd:'2026-12-17T00:00'}),
      ])],{...defaultPlanMeta(), reminderSettings:{dailyPlanEnabled:true,dailyPlanTime:'08:00',taskReminderTime:'09:00'}})
      const [plan] = collectPushReminders(data,'2026-12-17',{pagesOnly:true})
      assert.equal(plan.body,'今天有 2 项安排：00:00 overnight、09:00 split')
      assert.equal(plan.target.page,'schedule')
      assert.deepEqual(collectPushReminders(data,'2026-12-18',{pagesOnly:true}),[])
    }],
    ['only a changed future ten-minute slot re-arms a check-in', () => {
      const {rescheduleCheckin} = require(path.join(outDir,'lib','reminders.js'))
      const now = new Date(2026,11,17,6,12)
      const habit = {reminderTime:'06:05'}
      assert.equal(rescheduleCheckin(habit,'06:09',now),undefined)
      assert.equal(rescheduleCheckin(habit,'06:19',now),undefined)
      assert.equal(rescheduleCheckin(habit,'06:21',now),'2026-12-17T06:20')
    }],
    ['personal reminders use calendar windows across years and keep the due date', () => {
      const { scheduledTime, defaultReminders, mergeReminders } = require(path.join(outDir, 'lib', 'reminders.js'))
      assert.equal(scheduledTime('00:09'), '00:00')
      assert.equal(scheduledTime('08:30'), '08:30')
      assert.equal(scheduledTime('23:59'), '23:50')
      const merged = mergeReminders(undefined, { ...defaultReminders, dailyPlanEnabled: true }, { ...defaultReminders, taskAdvanceDays: 7 })
      assert.equal(merged.dailyPlanEnabled, true)
      assert.equal(merged.taskAdvanceDays, 7)
      for (const [days, date] of [[0,'2027-01-01'],[1,'2026-12-31'],[3,'2026-12-29'],[7,'2026-12-25']]) {
        const meta = { ...defaultPlanMeta(), reminderSettings: { ...defaultReminders, taskAdvanceDays: days, dailyPlanEnabled: true } }
        const projects = upsertPlanMeta([project('main', [
          task('active', { dueDate: '2027-01-01', priority: 'high', plannedStart:'2027-01-01T08:00', plannedEnd:'2027-01-01T09:00' }),
          task('muted', { dueDate: '2027-01-01', reminderEnabled: false }),
        ])], meta)
        assert.equal(collectPushReminders(projects, '2026-12-30').length, days >= 2 ? 1 : 0)
        if (days) assert.deepEqual(collectPushReminders(projects, date).map(item => item.kind), ['due-soon'])
        const due = collectPushReminders(projects, '2027-01-01')
        assert.deepEqual(due.map(item => item.kind), ['daily-plan','due-today'])
        assert.deepEqual(buildPushMessage(due[0]).data, { page: 'schedule' })
        assert.match(due[0].body, /1 项安排/)
      }
    }],
    ['web push API uses auth headers and reports invalid subscriptions', async () => {
      const calls = []
      const fetcher = async (url, init) => {
        calls.push({ url, init })
        return { ok: true, status: 204, text: async () => '' }
      }
      const subscription = { endpoint: 'https://push.example.com/sub', expirationTime: null, keys: { p256dh: PUSH_P256, auth: PUSH_AUTH } }
      await submitPushSubscription({
        subscription,
        userAgent: 'test-agent',
        timezone: 'Asia/Shanghai',
        consentVersion: '2026-12-07',
      }, 'access-token', { fetcher })
      assert.equal(calls[0].url, '/api/push/subscriptions')
      assert.equal(calls[0].init.method, 'POST')
      assert.equal(calls[0].init.headers.get('Authorization'), 'Bearer access-token')
      const body = JSON.parse(calls[0].init.body)
      assert.equal(body.subscription.endpoint, subscription.endpoint)
      assert.equal(body.timezone, 'Asia/Shanghai')
      await removePushSubscription(subscription.endpoint, 'access-token', { fetcher })
      assert.equal(calls[1].init.method, 'DELETE')
      assert.equal(JSON.parse(calls[1].init.body).endpoint, subscription.endpoint)
      await assert.rejects(() => submitPushSubscription({ subscription, consentVersion: 'v1' }, ''), error => error instanceof PushApiError && error.status === 401)
      const gone = async () => ({ ok: false, status: 410, text: async () => '{"error":"subscription gone","code":"expired"}' })
      await assert.rejects(
        () => submitPushSubscription({ subscription, consentVersion: 'v1' }, 'access-token', { fetcher: gone }),
        error => error instanceof PushApiError && error.status === 410 && error.code === 'expired',
      )
    }],
    ['navigation page metadata and hash parsing are stable', () => {
      assert.equal(pageFromHash(''), 'home')
      assert.equal(pageFromHash('#settings'), 'settings')
      assert.equal(pageFromHash('#widgets'), 'widgets')
      assert.equal(PAGE_PARENTS.widgets, 'more')
      assert.equal(isSecondaryPage('widgets'), true)
      assert.equal(pageFromHash('#/reviews'), 'reviews')
      assert.equal(pageFromHash('#not-a-page'), 'home')
      assert.equal(normalizePage('calendar'), 'calendar')
      assert.equal(normalizePage('unknown'), null)
      assert.equal(isSecondaryPage('settings'), true)
      assert.equal(isSecondaryPage('data-management'), true)
      assert.equal(isSecondaryPage('projects'), false)
      assert.equal(isSecondaryPage('more'), false)
      assert.equal(isPrimaryPage('home'), true)
      assert.equal(isPrimaryPage('project-list'), true)
      assert.equal(isPrimaryPage('calendar'), true)
      assert.equal(isPrimaryPage('checkin'), true)
      assert.equal(isPrimaryPage('more'), true)
      assert.equal(isPrimaryPage('projects'), false)
      assert.equal(isPrimaryPage('settings'), false)
      assert.equal(PAGE_PARENTS.reviews, 'stats')
      assert.equal(PAGE_PARENTS.projects, 'project-list')
      assert.equal(PAGE_PARENTS['data-management'], 'settings')
      assert.equal(PAGE_TITLES.today, undefined)
      assert.equal(pageFromHash('#today'), 'home')
      assert.equal(PAGE_TITLES.schedule, '每日计划')
      assert.equal(PAGE_TITLES.projects, '项目详情')
    }],
  ]

  let failed = 0
  for (const [name, run] of tests) {
    try {
      await run()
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
