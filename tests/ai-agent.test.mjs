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
    path.join(root, 'src/lib/ai/agent/reviseItem.ts'),
    path.join(root, 'src/lib/ai/agent/nextAction.ts'),
    path.join(root, 'src/lib/ai/agent/runtime.ts'),
    path.join(root, 'src/lib/ai/agent/supervisor.ts'),
    path.join(root, 'src/lib/ai/agent/flow.ts'),
    path.join(root, 'src/lib/ai/agent/clarification.ts'),
    '--strict',
    '--outDir', outDir,
    '--rootDir', root,
    '--module', 'commonjs',
    '--target', 'es2022',
    '--skipLibCheck',
    '--esModuleInterop',
  ], { cwd: root, stdio: 'inherit' })

  const require = createRequire(import.meta.url)
  {
    const {supervise,collaborate}=require(path.join(outDir,'src/lib/ai/agent/supervisor.js'))
    const {parseAiActionProposal}=require(path.join(outDir,'src/lib/ai/actions/protocol.js'))
    const projects=[{id:'p',status:'active',stages:[{id:'s',tasks:[
      {id:'t',title:'private',status:'todo',priority:'high',estimatedHours:2},
      {id:'busy',status:'doing',plannedStart:'2026-12-28T09:00',plannedEnd:'2026-12-28T09:30'}
    ]}]}]
    const {weekReview}=require(path.join(outDir,'src/lib/ai/agent/weekReview.js'))
    const history=structuredClone(projects)
    const tasksForReview=history[0].stages[0].tasks
    for(const [date,actual] of [['20',2],['25',3],['26',1],['19',2],['27',2]]){
      tasksForReview.push({status:'done',completedAt:'2026-12-'+date,actualHours:actual,estimatedHours:1})
    }
    tasksForReview.push({title:'missed',status:'todo',plannedStart:'2026-12-25T09:00',plannedEnd:'2026-12-25T10:00'})
    const recap=weekReview(history,'2026-12-26')
    assert.deepEqual([recap.count,recap.prior,recap.overruns,recap.buffer,recap.missed.length],[3,1,2,true,1])
    tasksForReview.find(t=>t.completedAt==='2026-12-26').actualHours=0
    assert.equal(weekReview(history,'2026-12-26').buffer,false)
    const memory=require(path.join(outDir,'src/lib/ai/agent/preferences.js'))
    const store=new Map()
    globalThis.localStorage={setItem:(k,v)=>store.set(k,v),getItem:k=>store.get(k),removeItem:k=>store.delete(k)}
    try{
      const defaults={weights:{app:2,study:1},cap:180,reserve:25}
      memory.saveWeekDefaults('a',{...defaults,expert:true,habits:{private:1}})
      assert.deepEqual(memory.loadWeekDefaults('a'),defaults)
      assert.equal(memory.loadWeekDefaults('b'),undefined)
      memory.savePreferences('a')
      assert.equal(memory.loadWeekDefaults('a'),undefined)
    }finally{delete globalThis.localStorage}
    const before=JSON.stringify(projects)
    const team=supervise(projects,'2026-12-26','重新安排下周计划 09:00-11:00',{breaks:[{start:'10:00',end:'11:00'}]})
    assert.deepEqual(team.action.changes.blocks.map(b=>b.start),['2026-12-28T09:30','2026-12-29T09:00','2026-12-30T09:00'])
    const daily=structuredClone(team.action)
    delete daily.changes.week
    assert.equal(parseAiActionProposal(daily).ok,false)
    const calls=[]
    let rows
    await collaborate(team,new AbortController().signal,async(role,input)=>{
      assert.ok(!input.includes('private'))
      calls.push(role)
      return {usage:{totalTokens:100},reply:JSON.stringify({note:'test',index:0,parts:[60,60],approve:false})}
    },r=>rows=r)
    assert.deepEqual(calls,['risk','planner','auditor'])
    assert.equal(rows.at(-1).role,'仲裁')
    await collaborate(team,new AbortController().signal,async()=>{throw Error()},r=>rows=r)
    assert.equal(rows.at(-1).role,'本地回退')
    const refined=await collaborate(team,new AbortController().signal,async()=>({
      usage:{totalTokens:120},reply:JSON.stringify({note:'ok',index:0,parts:[60,60],approve:true})
    }),r=>rows=r)
    assert.deepEqual(refined.changes.blocks.map(b=>b.start),['2026-12-28T09:30','2026-12-29T09:00','2026-12-29T09:30','2026-12-30T09:00'])
    assert.equal(team.action.changes.blocks.length,3)
    for(const override of [{estimatedHours:100},{dueDate:'2026-12-27'}]){
      const copy=structuredClone(projects)
      Object.assign(copy[0].stages[0].tasks[0],override)
      const local=supervise(copy,'2026-12-26','安排下周计划 09:00-11:00')
      let calls=0
      assert.equal(await collaborate(local,new AbortController().signal,async()=>{calls++},()=>{}),local.action)
      assert.equal(calls,0)
    }
    const {scheduleSuggestion}=require(path.join(outDir,'src/lib/ai/agent/nextAction.js'))
    const shifted=scheduleSuggestion(projects,'2026-12-26','整体推迟半小时',refined,[])
    assert.equal(shifted.action.changes.blocks[3].start,'2026-12-30T09:30')
    assert.equal(shifted.action.changes.week,true)
    const cache=new Map()
    const hits=[]
    const review=async role=>{
      hits.push(role)
      if(hits.length===2) throw new Error('offline')
      return {usage:{totalTokens:100},reply:JSON.stringify({note:'ok',index:0,parts:[60,60],approve:true})}
    }
    for(let i=0;i<3;i++) await collaborate(team,new AbortController().signal,review,r=>rows=r,cache)
    assert.deepEqual(hits,['risk','planner','planner','auditor'])
    assert.ok(rows.some(r=>r.result.includes('0 Token')))
    let attempts=0
    await collaborate(team,new AbortController().signal,async()=>{attempts++;return {usage:{totalTokens:null},reply:'{}'}},r=>rows=r)
    assert.equal(attempts,1)
    assert.match(rows.at(-1).result,/用量未知/)
    const {insights}=require(path.join(outDir,'src/lib/ai/agent/supervisor.js'))
    assert.equal(insights(projects,'2026-12-26'),undefined)
    const {upsertPlanMeta,defaultPlanMeta}=require(path.join(outDir,'src/lib/meta.js'))
    const {buildSchedulePlan}=require(path.join(outDir,'src/lib/schedulePlan.js'))
    const chain=[{id:'app',status:'active',stages:[
      {id:'stage1',tasks:[{id:'dev',title:'3.4',status:'doing',priority:'low',estimatedHours:4}]},
      {id:'stage2',tasks:[{id:'test',title:'3.5',status:'todo',priority:'high',estimatedHours:2,dueDate:'2026-12-27'}]}
    ]}]
    const weekly=()=>supervise(chain,'2026-12-26','安排下周计划 09:00-17:00').action.changes
    const seq=weekly()
    assert.equal(seq.blocks[0].taskId,'dev')
    assert.equal(seq.blocks.find(b=>b.taskId==='test').start,'2026-12-29T10:00')
    const reviewChain=structuredClone(chain)
    const firstTask=reviewChain[0].stages[0].tasks[0]
    assert.equal(buildSchedulePlan(chain,seq).blocks.at(-1).deadline,'2026-12-27')
    firstTask.startDate='2026-12-29'
    assert.match(buildSchedulePlan(reviewChain,seq).error,/最早可安排/)
    firstTask.startDate=''
    firstTask.estimatedHours=3.5
    assert.match(buildSchedulePlan(reviewChain,seq).error,/剩余估时/)
    firstTask.status='paused'
    assert.match(buildSchedulePlan(reviewChain,seq).error,/暂停/)
    const reversed={...seq,blocks:seq.blocks.filter(b=>b.taskId==='test')}
    assert.match(buildSchedulePlan(chain,reversed).error,/3.4/)
    chain[0].stages[1].tasks[0].allowParallel=true
    assert.equal(weekly().blocks[0].taskId,'test')
    chain[0].stages[1].tasks[0].allowParallel=false
    chain[0].stages[0].tasks[0].estimatedHours=40
    assert.ok(weekly().blocks.every(b=>b.taskId==='dev'))
    chain[0].stages[0].tasks[0].status='done'
    assert.equal(weekly().blocks[0].taskId,'test')
    // The first task is still doing in the source. Its projected finish alone unlocks test.
    const {nextAction:planDay}=require(path.join(outDir,'src/lib/ai/agent/nextAction.js'))
    const first=chain[0].stages[0].tasks[0]
    Object.assign(first,{status:'doing',estimatedHours:4,actualHours:1,plannedStart:'2026-12-28T09:00',plannedEnd:'2026-12-28T10:00'})
    const dayPlan=()=>planDay(chain,'2026-12-27',{goal:'tomorrow',date:'2026-12-29',window:'09:00-15:00'}).action.changes
    const original=JSON.stringify(chain)
    const rest=dayPlan()
    assert.equal(rest.append,true)
    assert.deepEqual(rest.blocks.map(b=>[b.taskId,b.start.slice(11),b.end.slice(11)]),[['dev','09:00','11:00'],['test','11:00','13:00']])
    assert.equal(buildSchedulePlan(chain,rest,'2026-12-27').ok,true)
    assert.equal(JSON.stringify(chain),original)
    first.plannedEnd='2026-12-28T12:00'
    assert.equal(dayPlan().blocks[0].taskId,'test')
    const fullExisting=weekly()
    assert.equal(fullExisting.blocks[0].taskId,'test')
    assert.equal(fullExisting.blocks[0].start,'2026-12-28T12:15')
    assert.equal(first.status,'doing')
    assert.equal(first.actualHours,1)
    assert.equal(first.completedAt,undefined)
    first.status='paused'
    assert.equal(supervise(chain,'2026-12-26','安排下周计划 09:00-17:00').action,undefined)
    first.status='doing'
    first.estimatedHours=0
    assert.equal(supervise(chain,'2026-12-26','安排下周计划 09:00-17:00').action,undefined)
    const data=upsertPlanMeta(['a','b','c'].map(id=>({id,title:id,status:'active',stages:[{id:'s'+id,tasks:[1,2,3].map(i=>({
      id:id+i,title:id+i,allowParallel:true,status:'todo',priority:'high',dueDate:'2026-12-26',estimatedHours:40
    }))}]})),{...defaultPlanMeta(),checkinTasks:[{id:'read',title:'阅读',weekdaysOnly:true}]})
    const options={date:'2026-12-28',window:'09:00-18:00',reserve:15,cap:180,weights:{a:2,b:1},habits:{read:{minutes:30,start:'09:00'}}}
    const workload=structuredClone(data.slice(0,3))
    for(const p of workload) p.stages[0].tasks=p.stages[0].tasks.slice(0,1)
    const prefs={breaks:[{start:'11:30',end:'14:30'},{start:'18:00',end:'19:30'}]}
    const schedule=(cap)=>supervise(workload,'2026-12-26','安排下周计划',prefs,
      {...options,cap,weekdays:true,window:'10:00-23:30',weights:{a:2,b:2,c:1},habits:{}})
    const minutes=s=>Number(s.slice(11,13))*60+Number(s.slice(14))
    const totals=blocks=>workload.map(p=>blocks.filter(b=>b.projectId===p.id).reduce((n,b)=>n+minutes(b.end)-minutes(b.start),0))
    const full=schedule(0).action.changes.blocks
    for(const date of ['2026-12-28','2026-12-29','2026-12-30','2026-12-31','2027-01-01']){
      assert.deepEqual(totals(full.filter(b=>b.start.startsWith(date))),[180,180,90])
    }
    workload[0].stages[0].tasks[0].estimatedHours=4
    workload[1].stages[0].tasks[0].estimatedHours=2.5
    const limited=schedule(180)
    assert.deepEqual(totals(limited.action.changes.blocks),[240,150,840])
    assert.ok(limited.trace.some(r=>r.result.includes('达到单任务上限')))
    const filled=schedule(0)
    assert.deepEqual(totals(filled.action.changes.blocks),[240,150,840])
    const {dailyLimit}=require(path.join(outDir,'src/lib/ai/agent/week.js'))
    assert.deepEqual([0.4,0.69,0.7,1].map(w=>dailyLimit(0,w)),[180,180,360,360])
    assert.equal(dailyLimit(90,1),90)
    const search=workload[1].stages[0].tasks
    search[0].allowParallel=false
    for(let i=2;i<=18;i++) search.push({...search[0],id:'b'+i,title:'求职后续'+i,estimatedHours:2})
    const withFollowups=schedule(0).action.changes.blocks
    assert.equal(withFollowups[0].projectId,'a')
    assert.deepEqual(totals(withFollowups),[240,1560,450])
    assert.ok(withFollowups.find(b=>b.taskId==='b2').start>=withFollowups.filter(b=>b.taskId==='b1').at(-1).end)
    search[0].plannedStart='2026-12-28T10:00'
    search[0].plannedEnd='2026-12-28T11:00'
    const partial=schedule(0).action.changes
    assert.equal(partial.append,true)
    assert.equal(totals(partial.blocks.filter(b=>b.taskId==='b1'))[1],90)
    assert.ok(partial.blocks.some(b=>b.taskId==='b2'))
    assert.equal(buildSchedulePlan(workload,partial).ok,true)
    assert.ok(filled.trace.some(r=>r.result.includes('可排工时不足')))
    delete search[0].plannedStart
    delete search[0].plannedEnd
    search[0].status='paused'
    const paused=schedule(0)
    assert.ok(paused.action.changes.blocks.every(b=>b.projectId!=='b'))
    assert.ok(paused.trace.some(row=>row.result.includes('前序任务已暂停')))
    assert.equal(totals(paused.action.changes.blocks)[2],900)
    // Wednesday: 30 min check-in, 3 h preparation, 1 h research. The remaining
    // hour of preparation keeps the interview locked until Thursday.
    const wednesday=upsertPlanMeta([
      {id:'job',title:'求职',status:'active',stages:[{id:'s',tasks:[
        {id:'prep',title:'技术准备',estimatedHours:4,status:'todo'},
        {id:'mock',title:'模拟面试',estimatedHours:3,status:'todo'}]}]},
      {id:'thesis',title:'毕设',status:'active',stages:[{id:'t',tasks:[
        {id:'exp',title:'基线实验',estimatedHours:20,status:'todo'}]}]}
    ],{...defaultPlanMeta(),checkinTasks:[{id:'apply',title:'提交申请'}]})
    const wed=supervise(wednesday,'2026-12-29','安排一周任务',prefs,{...options,date:'2026-12-30',
      weights:{job:6,thesis:1},cap:180,window:'10:00-23:30',habits:{apply:{minutes:30,start:'10:00'}}})
    const wedBlocks=wed.action.changes.blocks.filter(b=>b.start.startsWith('2026-12-30'))
    assert.equal(wedBlocks.reduce((n,b)=>n+minutes(b.end)-minutes(b.start),0),390)
    assert.equal(wed.action.changes.blocks.find(b=>b.taskId==='mock').start.slice(0,10),'2026-12-31')
    assert.ok(wed.trace.some(r=>r.result.includes('技术准备」达到单任务上限 3h')&&r.result.includes('12-30 1h')))
    assert.ok(wed.trace.some(r=>r.result.includes('毕设补位 2h')))
    const checkBreaks=blocks=>{
      let end='',run=0
      for(const block of blocks){
        if(block.start!==end) run=0
        run+=minutes(block.end)-minutes(block.start)
        assert.ok(run<=90,JSON.stringify(block))
        end=block.end
      }
    }
    checkBreaks(wed.action.changes.blocks)
    checkBreaks(withFollowups)
    wednesday[0].stages[0].tasks.push({id:'extra',title:'独立资料收集',status:'todo',estimatedHours:3,allowParallel:true,
      priority:'low',dueDate:'2027-01-05'})
    const independent=supervise(wednesday,'2026-12-29','安排一周任务',prefs,{...options,date:'2026-12-30',
      weights:{job:6,thesis:1},cap:180,window:'10:00-23:30',habits:{apply:{minutes:30,start:'10:00'}}})
    const firstDay=independent.action.changes.blocks.filter(b=>b.start.startsWith('2026-12-30'))
    assert.equal(firstDay.filter(b=>b.taskId==='extra').reduce((n,b)=>n+minutes(b.end)-minutes(b.start),0),180)
    assert.equal(firstDay.filter(b=>b.taskId==='exp').reduce((n,b)=>n+minutes(b.end)-minutes(b.start),0),60)
    assert.ok(!firstDay.some(b=>b.taskId==='mock'))
    checkBreaks(firstDay)
    const plan=supervise(data,'2026-12-26','帮我安排一周任务',undefined,options)
    const blocks=plan.action.changes.blocks
    assert.ok(blocks.length>20&&blocks.length<=84)
    assert.equal(blocks.filter(b=>b.taskId==='@habit:read').length,5)
    assert.ok(blocks.every(b=>b.projectId!=='c'))
    const count=id=>blocks.filter(b=>b.projectId===id).length
    assert.ok(count('a')>count('b'))
    const built=buildSchedulePlan(data,plan.action.changes)
    assert.ok(built.ok)
    assert.equal(built.projects.flatMap(p=>p.stages.flatMap(s=>s.tasks)).filter(t=>t.checkinId==='read').length,1)
    assert.equal(data.length,4)
    assert.ok(insights(data,'2026-12-26'))
    assert.equal(buildSchedulePlan(built.projects,plan.action.changes).ok,false)
    assert.equal(JSON.stringify(projects),before)
  }
  {
    const {memoryCommand,projectShares,balanceShares} = require(path.join(outDir,'src/lib/ai/agent/preferences.js'))
    const first = memoryCommand('记住我以后晚上七点到十点学习，周末休息')
    assert.deepEqual(first.value,{start:'19:00',end:'22:00',weekdays:true})
    assert.equal(memoryCommand('记住我的近期目标是准备实习',first.value).kind,'help')
    assert.deepEqual(projectShares(['a','b','c'],{a:2,b:2,c:1}),{a:40,b:40,c:20})
    const weights={a:50,b:30,c:20}
    assert.deepEqual(balanceShares(weights,new Set(),'a',60),{a:60,b:24,c:16})
    assert.deepEqual(balanceShares(weights,new Set(['c']),'a',60),{a:60,b:20,c:20})
    for(let n=0;n<=105;n++){
      const adjusted=balanceShares(weights,new Set(['c']),'b',n)
      assert.equal(adjusted.c,20)
      assert.equal(adjusted.a+adjusted.b,80)
      assert.ok(adjusted.a>=0)
    }
    assert.deepEqual(balanceShares({a:100,b:0,c:0},new Set(),'a',51),{a:51,b:25,c:24})
    const update = memoryCommand('记住我周末也安排任务',first.value)
    assert.deepEqual(update.value,{...first.value,weekdays:false})
    assert.equal(memoryCommand('记住每天19:12到22:00').kind,'help')
    assert.equal(memoryCommand('记住晚上十点到凌晨一点').kind,'help')
    assert.equal(memoryCommand('记住我每天上午九点半到十一点学习').value.start,'09:30')
    assert.equal(memoryCommand('查看我的规划记忆').kind,'view')
    const rest = memoryCommand('记住每天 12:00 到 13:30 午休，18:00 到 19:00 吃饭',first.value)
    assert.equal(rest.value.start,first.value.start)
    assert.deepEqual(rest.value.breaks,[{start:'12:00',end:'13:30'},{start:'18:00',end:'19:00'}])
    assert.equal(memoryCommand('记住午休14:00到12:00').kind,'help')
    assert.equal(memoryCommand('清除记忆').kind,'clear')
    assert.equal(memoryCommand('帮我创建一个学习项目'),undefined)
    assert.equal(memoryCommand('清除记忆是什么意思'),undefined)
  }
  const { AgentQueryCache, ReadAgent } = require(path.join(outDir, 'src/lib/ai/agent/runtime.js'))
  {
    const { AgentFlow } = require(path.join(outDir, 'src/lib/ai/agent/flow.js'))
    const { planInput, planPrompt, clarification, newTopic, resolveReference } = require(path.join(outDir, 'src/lib/ai/agent/clarification.js'))
    const today = '2026-12-17'
    const start = planInput('帮我创建一个学习项目', today)
    assert.ok(clarification(start).choices.some(v => v.includes('Python')))
    const partial = planInput('每天一小时，周末休息，持续十二周', today, start)
    assert.equal(partial.subject, '')
    assert.equal(partial.duration, '持续 12 周')
    const filled = planInput('英语六级，每天改为两小时，从明天开始', today, partial)
    assert.equal(clarification(filled), null)
    assert.equal(filled.hours, '每天 2 小时')
    assert.equal(filled.start, '2026-12-18')
    assert.equal(filled.rest, '周末休息')
    assert.equal(partial.hours, '每天 1 小时')
    const revised = planInput('改成8周，周末也学', today, filled)
    assert.equal(revised.duration, '持续 8 周')
    assert.doesNotMatch(planPrompt(revised, today), /12 周|周末休息|每天 1 小时/)
    const direct = planInput('帮我制定一个为期八周的 Python 学习计划，每天90分钟，周末休息', today)
    assert.equal(direct.subject, 'Python')
    assert.equal(direct.hours, '每天 1.5 小时')
    assert.equal(clarification(direct), null)
    assert.equal(planInput('帮我创建一个任务', today), undefined)
    assert.ok(newTopic('今天有什么任务'))
    assert.ok(!newTopic('周末也学'))
    assert.equal(planInput('2026-12-01', today, filled).duration, '')
    const projects = ['项目甲', '项目乙'].map(title => ({ title, stages: [{ title: '准备', tasks: [{title: '练习'}] }] }))
    assert.equal(resolveReference('分析这个项目', '**建议先检查「项目乙」**。项目甲', projects)[0].question, '分析项目「项目乙」')
    assert.equal(resolveReference('刚才那个任务', '练习', projects).length, 2)
    const flow = new AgentFlow()
    flow.ask(partial)
    assert.equal(flow.phase, 'clarifying')
    const first = flow.begin('问题', 'analysis')
    assert.throws(() => flow.begin('重复', 'analysis'))
    assert.ok(flow.connected(first))
    first.reader = { waiting: true }
    flow.finish(first, 'complete')
    const second = flow.begin('两小时', 'analysis')
    assert.equal(second.reader, first.reader)
    assert.equal(second.goal, '问题')
    assert.equal(flow.retryText(second), '问题，补充要求：两小时')
    flow.reset()
    const third = flow.begin('创建', 'stream', filled)
    assert.ok(second.controller.signal.aborted)
    assert.ok(!flow.connected(second))
    flow.finish(second, 'complete')
    assert.ok(flow.owns(third))
    flow.finish(third, 'failed')
    assert.equal(flow.draft.hours, filled.hours)
    const retry = flow.begin('重新生成', 'stream', revised)
    retry.proposal = 'p1'
    flow.finish(retry, 'complete')
    flow.resolve('old', true)
    assert.equal(flow.phase, 'preview')
    flow.resolve('p1', true)
    assert.equal(flow.phase, 'complete')
    assert.equal(flow.priorPlan, undefined)
    console.log('PASS flow lifecycle, stale requests, references and structured constraints')
  }
  {
    const { nextAction, scheduleShortfalls, scheduleSuggestion, scheduleDetails, actionGoal, suggestTaskBatch, reviseTaskBatch } = require(path.join(outDir, 'src/lib/ai/agent/nextAction.js'))
    const today = '2026-12-31'
    const task = { id: 'task', title: '准备材料', startDate: today, dueDate: '2026-12-28', estimatedHours: 3, actualHours: 1, status: 'todo', priority: 'medium' }
    const project = { id: 'p', title: '求职', status: 'active', stages: [{ id: 's', title: '材料', tasks: [task] }] }
    const busy = { ...task, id: 'b', plannedStart: '2027-01-01T09:30', plannedEnd: '2027-01-01T10:15' }
    const projects = [project, { ...project, id: 'other', stages: [{ id: 's2', tasks: [busy] }] }]
    const before = JSON.stringify(projects)
    assert.equal(actionGoal('那你帮我调整一下', '建议先检查「求职」'), 'risk')
    assert.equal(actionGoal('帮我处理逾期任务', ''), 'overdue')
    assert.equal(actionGoal('帮我给明天安排任务', ''), 'tomorrow')
    assert.equal(actionGoal('最近太忙了，帮我减负', ''), 'relief')
    assert.equal(actionGoal('帮我继续完善这个项目', '求职'), 'extend')
    assert.equal(actionGoal('如何处理逾期任务？', ''), undefined)
    const request = '把「求职」的任务顺延 3 天，跳过周末'
    const scoped = suggestTaskBatch([project, { ...projects[1], title: '其他' }], today, request)
    assert.equal(scoped.actions.length, 1)
    const revise = (q, a = scoped.actions) => reviseTaskBatch([project], today, q, a)
    assert.equal(revise('改成 5 天，跳过周末').actions[0].changes.dueDate, '2027-01-07')
    assert.equal(revise('再顺延 2 天').actions[0].changes.dueDate, '2027-01-07')
    assert.equal(revise('全部改为高优先级').actions[0].changes.priority, 'high')
    assert.equal(typeof revise('改成 2 天', []), 'string')
    assert.equal(revise('今天忙吗'), undefined)
    assert.equal(scoped.actions[0].changes.dueDate, '2027-01-05')
    assert.equal(typeof suggestTaskBatch(projects, today, request), 'string')
    assert.equal(suggestTaskBatch([project], today, '批量调整任务').actions[0].changes.dueDate, '2027-01-01')
    const due = nextAction(projects, today, {goal:'overdue', projectId:'p'}).choices[0].step
    const date = nextAction(projects, today, due).choices[0].step
    assert.equal(nextAction(projects, today, date).action.changes.dueDate, '2027-01-01')
    assert.equal(nextAction([], today, date).action, undefined)
    assert.equal(nextAction(projects, today, {goal:'relief'}).choices.length, 1)
    const schedule = {goal:'tomorrow', projectId:'p', window:'09:00-12:00'}
    const refs = [{projectId:'p',stageId:'s',taskId:'task'}]
    const follow = {goal:'tomorrow',taskRefs:refs,...scheduleDetails('安排这些任务',today,true)}
    assert.deepEqual(nextAction(projects,today,follow).choices.map(c=>c.label),['今天','明天','后天'])
    const later = {...follow,...scheduleDetails('改到后天 14：00 到 16：00',today)}
    const laterPlan = nextAction(projects,today,later).action.changes
    assert.equal(laterPlan.date,'2027-01-02')
    assert.deepEqual(laterPlan.blocks.map(b=>b.taskId),['task'])
    assert.equal(nextAction(projects,today,{...later,date:'2027-02-29'}).action,undefined)
    assert.equal(scheduleDetails('今天有什么安排',today,true),undefined)
    const suggestion = scheduleSuggestion(projects,today,'明天 09:00-12:00 安排这些任务',null,refs)
    assert.deepEqual(suggestion.action.changes.blocks.map(b=>b.taskId),['task','task'])
    const revised = scheduleSuggestion(projects,today,'第二项改到 19:00-20:00，其他不变',suggestion.action,[])
    assert.equal(revised.revised,true)
    const moved = scheduleSuggestion(projects,today,'第二项改到晚上7点半，其他不变',revised.action,[])
    assert.equal(moved.action.changes.blocks[1].start,'2027-01-01T19:30')
    assert.equal(moved.action.changes.blocks[1].end,'2027-01-01T20:30')
    assert.ok(scheduleSuggestion(projects,today,'第二项改到23:30',revised.action,[]).error)
    assert.ok(scheduleSuggestion(projects,today,'第一项改到晚上',revised.action,[]).error)
    assert.deepEqual(revised.action.changes.blocks[0],suggestion.action.changes.blocks[0])
    assert.equal(revised.action.changes.blocks[1].start,'2027-01-01T19:00')
    assert.ok(scheduleSuggestion(projects,today,'第二项改到 09:00-09:30',suggestion.action,[]).error)
    assert.ok(scheduleSuggestion(projects,today,'明天 09:00-12:00 安排这些任务',null,[]).error)
    assert.equal(scheduleSuggestion([projects[1]],today,'给准备材料明天追加 14:00-15:00',null,[]).action.changes.append,true)
    const blocks = nextAction(projects, today, schedule).action.changes.blocks
    const rest = {breaks:[{start:'10:15',end:'11:00'}]}
    assert.ok(nextAction(projects,today,schedule,rest).action.changes.blocks.every(b=>b.end.slice(11)<='10:15'||b.start.slice(11)>='11:00'))
    const multi = scheduleSuggestion(projects,today,'明天 14:00-16:00、09:00-11:00 安排这些任务',null,refs,rest)
    assert.deepEqual(multi.action.changes.blocks.map(b=>[b.start.slice(11),b.end.slice(11)]),[['09:00','09:30'],['14:00','15:30']])
    const packed = scheduleSuggestion(projects,today,'上午不变，下午重新安排到13:00-16:00',multi.action,[],{breaks:[{start:'13:30',end:'14:15'}]})
    assert.deepEqual(packed.action.changes.blocks.map(b=>b.start.slice(11)),['09:00','14:15'])
    assert.equal(packed.action.changes.blocks[1].end.slice(11),'15:45')
    assert.ok(scheduleSuggestion(projects,today,'上午不变，下午重新安排到13:00-14:00',multi.action,[]).error)
    const afternoon = scheduleSuggestion(projects,today,'上午不变，下午推迟半小时',multi.action,[])
    assert.equal(afternoon.revised,true)
    assert.deepEqual(afternoon.action.changes.blocks.map(b=>b.start.slice(11)),['09:00','14:30'])
    const earlier = scheduleSuggestion(projects,today,'全部提前30分钟',multi.action,[])
    assert.deepEqual(earlier.action.changes.blocks.map(b=>b.start.slice(11)),['08:30','13:30'])
    assert.ok(scheduleSuggestion(projects,today,'全部推迟半小时',multi.action,[]).error)
    assert.ok(scheduleSuggestion(projects,today,'整体提前10小时',multi.action,[]).error)
    assert.ok(scheduleSuggestion(projects,today,'下午提前一小时',multi.action,[],{breaks:[{start:'13:00',end:'14:00'}]}).error)
    assert.deepEqual(scheduleShortfalls(projects,multi.scheduleScope,multi.action.changes.date,multi.action.changes.blocks),[])
    assert.match(scheduleShortfalls(projects,multi.scheduleScope,multi.action.changes.date,multi.action.changes.blocks.slice(0,1))[0],/部分排入.*1.5h/)
    const multiStep = {...follow,...scheduleDetails('明天 09:00-11:00 和 14:00-16:00',today)}
    assert.deepEqual(nextAction(projects,today,multiStep,rest).action,multi.action)
    const merged = scheduleSuggestion(projects,today,'安排明天的任务 14:00-15:00、14:30-16:00',null,[])
    assert.deepEqual(merged.action.changes.windows,[{start:'14:00',end:'16:00'}])
    assert.equal(scheduleDetails('明天 09:00-11:00 或 14:00-16:00',today),undefined)
    assert.ok(scheduleSuggestion(projects,today,'安排明天的任务 09:00-11:00、16:00-14:00',null,[]).error)
    assert.ok(nextAction(projects,today,{...schedule,window:Array(9).fill('09:00-10:00').join('、')}).title.includes('8'))
    const temporary = { ...projects[1], id:'__planflow_inbox__', isSystem:true }
    assert.deepEqual(nextAction([project, temporary], today, schedule).action.changes.blocks, blocks)
    const pending = { ...temporary, stages:[{id:'capture', tasks:[{...task, id:'temp'}]}] }
    assert.equal(nextAction([pending], today, {...schedule, projectId:undefined}).action.changes.blocks[0].taskId, 'temp')
    assert.deepEqual(blocks.map(b => [b.start.slice(11),b.end.slice(11)]), [['09:00','09:30'],['10:15','11:45']])
    assert.ok(blocks.every(b => b.taskId === 'task'))
    assert.equal(nextAction(projects, today, {...schedule, window:'09:30-10:15'}).action, undefined)
    assert.equal(JSON.stringify(projects), before)
    console.log('PASS analysis follow-ups, overdue dates, workload and scheduling around other projects')
  }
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
  const {reviseItem, transferSuggestion} = require(path.join(outDir,'src/lib/ai/agent/reviseItem.js'))
  const pendingDay = {state:'pending',operation:{type:'important_day.create',target:{},changes:{title:'生日',date:day}}}
  assert.deepEqual(reviseItem([],day,'每年重复，在首页显示',pendingDay).changes,
    {title:'生日',date:day,repeat:'yearly',showOnHome:true})
  const pendingTemp = {state:'pending',operation:{type:'task.create',target:{projectId:'__planflow_inbox__',stageId:'__planflow_capture__'},changes:{title:'取件'}}}
  assert.deepEqual(reviseItem([],day,'改到明天，设为高优先级',pendingTemp).changes,
    {title:'取件',dueDate:'2026-12-18',priority:'high'})
  assert.equal(reviseItem([],day,'明天有哪些任务？',pendingTemp),undefined)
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
  const cache = new AgentQueryCache(context.projects)
  async function cachedRun(ctx, breaks) {
    const reader = new ReadAgent(ctx)
    reader.cache = cache
    reader.preferences = {breaks}
    await run(reader,call('query_tasks'),finish)
    return reader
  }
  assert.equal((await cachedRun(context)).cacheHits,0)
  const reused = await cachedRun(context)
  assert.equal(reused.cacheHits,1)
  assert.ok(reused.taskRefs.has('t'))
  assert.equal((await cachedRun({...context,projects:[...context.projects]})).cacheHits,0)
  assert.equal((await cachedRun({...context,today:'2026-12-20'})).cacheHits,0)
  assert.equal((await cachedRun(context,[{start:'10:00',end:'11:00'}])).cacheHits,0)
  cache.clear()
  assert.equal((await cachedRun(context)).cacheHits,0)
  const dates = { dateFrom: day, dateTo: day }
  const snapshot = JSON.stringify(context.projects)
  const temp = { ...task, id:'temp', title:'取件', estimatedHours:1, actualHours:0.25,
    plannedSlots:[{ start:day+'T10:45', end:day+'T11:15' }] }
  const inbox = { id:'__planflow_inbox__', isSystem:true, status:'active', stages:[{ id:"__planflow_capture__", tasks:[temp] }] }
  const birthday = { id:'birthday', title:'生日', date:'2020-12-18', mode:'auto', repeat:'yearly', reminderDays:[], milestones:[] }
  const meta = context.projects[1]
  const mixed = { ...context, projects:[context.projects[0], inbox, { ...meta, planflowMeta:{
    ...meta.planflowMeta, importantDays:[birthday, {...birthday,id:'old',archived:true}, {...birthday,id:'other',title:'纪念日'}],
  } }] }
  assert.equal(runTool('available_time', { ...dates, start:'09:30', end:'12:00' }, mixed).data.freeMinutes, 15)
  const gaps = runTool('available_time',{...dates,start:'09:00',end:'15:00'},mixed,
    [{start:'12:00',end:'13:00'},{start:'12:30',end:'13:30'}]).data
  assert.deepEqual(gaps.days[0].gaps,['11:15–11:30','13:30–15:00'])
  assert.equal(gaps.freeMinutes,105)
  assert.equal(reviseItem(mixed.projects,day,'改到后天',{...pendingTemp,state:'applied',resultId:'temp'}).target.taskId,'temp')
  assert.equal(reviseItem(mixed.projects,day,'每年重复',{...pendingDay,state:'applied',resultId:'birthday'}).type,'important_day.update')
  const destination = {id:'p1',title:'求职',status:'active',stages:[{id:'s1',title:'准备',tasks:[]}]}
  const move = transferSuggestion([inbox,destination],'把临时任务「取件」转入项目「求职」的阶段「准备」')
  assert.deepEqual(move.target,{taskId:'temp',projectId:'p1',stageId:'s1'})
  assert.deepEqual(transferSuggestion([inbox,destination],'再转到「求职」的「准备」阶段',{...pendingTemp,state:'applied',resultId:'temp'}),move)
  assert.equal(typeof transferSuggestion([inbox,destination,destination],'把临时任务「取件」转入项目「求职」的阶段「准备」'),'string')
  const load = runTool('project_load', {}, mixed).data
  assert.equal(load.remainingHours, 2.75)
  assert.equal(load.inbox.remainingHours, 0.75)
  const compactReader = new ReadAgent(mixed)
  const prompts = []
  await compactReader.run('查询任务', async messages => {
    prompts.push(messages.map(m=>m.content).join(''))
    return reply(prompts.length === 1 ? call('query_tasks') : finish)
  },noop,noop)
  assert.match(prompts[1], /"fields":\["taskId"/)
  assert.ok(prompts[1].includes('取件') && prompts[1].includes('"temp"'))
  assert.ok(compactReader.taskRefs.has('temp'))
  assert.equal(runTool('query_tasks', {scope:'inbox'}, mixed).data.items[0].title, '取件')
  assert.equal(runTool('query_tasks', {scope:'projects'}, mixed).data.items.length, 1)
  assert.equal(runTool('query_important_days', {keyword:'生日',withinDays:1}, mixed).data.total, 0)
  assert.deepEqual(runTool('query_important_days', {keyword:'生日',withinDays:2}, mixed).data.items.map(d=>d.daysUntil), [1])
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
