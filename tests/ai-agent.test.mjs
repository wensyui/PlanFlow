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
    path.join(root, 'src/lib/ai/agent/compoundPlan.ts'),
    path.join(root, 'src/lib/ai/agent/planningSession.ts'),
    path.join(root, 'src/lib/ai/agent/releaseSimulation.ts'),
    path.join(root, 'src/lib/ai/agent/scheduleDay.ts'),
    path.join(root, 'src/lib/ai/agent/dayCandidate.ts'),
    path.join(root, 'src/lib/ai/agent/intentResolver.ts'),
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
    const {parseCompoundPlan,readModelIntent}=require(path.join(outDir,'src/lib/ai/agent/compoundPlan.js'))
    const parse=q=>parseCompoundPlan(q,'2026-12-31')
    for(const [q,mode,kind] of [
      ['重新安排今晚','replace','existing'],['今晚重新安排，只做 A 和 B','replace','specified'],
      ['今晚再加一个任务','append','specified'],['把英语改到九点','adjust','existing'],
      ['今天下午全部重新来','replace','existing'],['重新安排今晚，保留英语','replace','existing'],
      ['今晚去掉阅读，剩下的重新排','replace','existing'],['今晚原计划不要了，改做 A、B','replace','specified'],
      ['今晚重新安排，保留英语学习，去掉阅读论文，再加一个投递简历','replace','mixed']
    ]) assert.deepEqual([parse(q)?.mode,parse(q)?.taskSource],[mode,kind],q)
    assert.equal(parse('看看今晚有什么任务'),undefined)
    assert.equal(parse('如果重新安排今晚会怎么样')?.simulate,true)
    assert.deepEqual(parse('今晚重新安排，只做 A 和 B').items.map(t=>t.title),['A','B'])
    assert.deepEqual(parse('今晚去掉阅读，剩下的重新排').removeFromSchedule,['阅读'])
    assert.deepEqual(parse('重新安排今晚，保留英语').preserve,['英语'])
    assert.ok(parse('把英语改到九点').missing.length)
    assert.deepEqual(parse('明天19:00-21:00重新安排').scope,{date:'2027-01-01',start:'19:00',end:'21:00'})
    assert.deepEqual(parse('今晚七点到九点重新安排').scope,{date:'2026-12-31',period:'evening',start:'19:00',end:'21:00'})
    assert.equal(parse('帮我重新安排待排期任务二'),undefined)
    const sim=parse('如果重新安排今晚会怎么样')
    assert.equal(readModelIntent(JSON.stringify({...sim,simulate:false}),sim).simulate,true)
    assert.throws(()=>readModelIntent(JSON.stringify({...sim,items:[{title:'虚构',minutes:30}]}),sim))
    assert.throws(()=>readModelIntent('{"mode":"delete"}',sim))
    const plan=parse('我想要改一下今天晚上的计划，先做饭吃饭一个半小时，再催毕设实验数据集30分钟，然后重新填写任务书、百度地图平台年审，最后投递简历，其他时间不变')
    assert.deepEqual([plan.scope.date,plan.scope.period,plan.mode,plan.ordered],['2026-12-31','evening','replace',true])
    assert.deepEqual(plan.items.map(i=>[i.title,i.minutes]),[['做饭吃饭',90],['催毕设实验数据集',30],['重新填写任务书',null],['百度地图平台年审',null],['投递简历',null]])
    assert.deepEqual(plan.constraints,['其他时间不变'])
    const {startPlanning,revisePlanning}=require(path.join(outDir,'src/lib/ai/agent/planningSession.js'))
    const slot={start:'2026-12-31T19:00',end:'2026-12-31T19:30'}
    const projects=slots=>[{id:'p',stages:[{id:'s',tasks:[{id:'t',title:'阅读',plannedSlots:slots}]}]}]
    const before=projects([slot,{start:'2026-12-31T21:00',end:'2026-12-31T21:30'}])
    const first=startPlanning({...plan,preserve:['英语']},before,3)
    const refreshed=revisePlanning(first,'我刚刚拿出去一个任务了，你重新看一下',projects([slot]))
    assert.match(refreshed.changes[0],/阅读.*时间已变化/)
    const removed=revisePlanning(refreshed,'按之前的重新算',projects([]))
    assert.match(removed.changes[0],/阅读.*移出/)
    assert.equal(removed.plan.items.length,5)
    const timed=revisePlanning(removed,'投简历要给45分钟，其他的没给的时间就是临时任务的时长。',[])
    assert.equal(timed.plan.items[4].minutes,45)
    assert.equal(timed.original.items[4].minutes,null)
    assert.deepEqual(timed.plan.items.slice(0,4),plan.items.slice(0,4))
    assert.deepEqual(timed.plan.preserve,['英语'])
    assert.equal(timed.plan.mode,'replace')
    assert.equal(timed.plan.constraints.length,2)
    const shifted=revisePlanning(timed,'先做年审',[])
    assert.equal(shifted.plan.items[0].title,'百度地图平台年审')
    const fewer=revisePlanning(shifted,'第二个任务不要了',[])
    assert.equal(fewer.plan.items.length,4)
    const extra=revisePlanning(fewer,'再加半小时运动',[])
    assert.deepEqual(extra.plan.items.at(-1),{title:'运动',minutes:30})
    assert.equal(revisePlanning(extra,'第二项改为45分钟',[]).plan.items[1].minutes,45)
    assert.ok(revisePlanning(extra,'45分钟',[]).clarification)
    const edited=revisePlanning(extra,'第二项改为45分钟',[])
    const moved=revisePlanning(edited,'把它挪到晚上八点',[])
    assert.equal(moved.plan.items[1].fixedStart,'20:00')
    assert.equal(moved.plan.items[1].minutes,45)
    assert.equal(edited.plan.items[1].fixedStart,undefined)
    assert.ok(revisePlanning({...extra,focus:undefined},'把它挪到晚上八点',[]).clarification)
    assert.equal(revisePlanning(extra,'查看项目进度',[]),undefined)
    assert.equal(revisePlanning(extra,'其他不变',[]).plan.items.length,5)
    assert.equal(extra.history.length,6)
    const inherit=revisePlanning(removed,'重新安排今晚，其他没有给时间的就按照临时任务原来的时长。',[],'2026-12-31')
    assert.equal(inherit.plan.constraints.length,2)
    assert.deepEqual(inherit.plan.items,plan.items)
    assert.equal(revisePlanning(extra,'明晚重新安排阅读30分钟',[],'2026-12-31'),undefined)
    const ambiguous=startPlanning({...plan,items:[{title:'阅读论文',minutes:null},{title:'阅读资料',minutes:null}]},[],1)
    assert.ok(revisePlanning(ambiguous,'阅读给30分钟',[]).clarification)
    assert.equal(revisePlanning(extra,'明晚',[],'2026-12-31').plan.scope.date,'2027-01-01')
    assert.equal(before[0].stages[0].tasks[0].plannedSlots.length,2)
    const {matchPlanningItems,bindPlanningItems}=require(path.join(outDir,'src/lib/ai/agent/planningMatch.js'))
    const project=(id,tasks)=>({id,title:id,stages:[{id:'s',title:'阶段',tasks}]})
    const thesis=project('毕设',[
      {id:'book',title:'完成任务书',estimatedHours:1,actualHours:.5,plannedSlots:[slot]},
      {id:'audit',title:'百度地图平台年审',plannedSlots:[slot]},
      {id:'done',title:'提交报告',status:'done'},
      {id:'read',title:'阅读论文',checkinId:'reading'},
      {id:'write',title:'写作'}
    ])
    const second=project('学习',[{id:'write2',title:'写作',estimatedHours:2}])
    const inbox={...project('__planflow_inbox__',[{id:'in',title:'投递简历',estimatedHours:1}]),isSystem:true}
    const meta={id:'__planflow_meta__',isSystem:true,stages:[],planflowMeta:{
      checkinTasks:[{id:'reading',title:'阅读打卡'},{id:'run',title:'跑步'},{id:'daily',title:'喝水'}],
      checkinRecords:[{taskId:'daily',date:'2026-12-31'}]
    }}
    const docs=[thesis,second,inbox,meta,{...project('归档',[{id:'other',title:'写作'}]),status:'archived'}]
    const backup=structuredClone(docs)
    const request=(...names)=>({...plan,items:names.map(title=>({title,minutes:null}))})
    const [book,audit,done,reading,run,water,writing,resume,temp,duplicate]=matchPlanningItems(
      request('重新填写任务书','百度地图平台年审','提交报告','阅读打卡','跑步','喝水','写作','投简历','催数据集','完成任务书'),docs)
    assert.equal(book.selected.ref.taskId,'book')
    assert.equal(book.minutes,30)
    assert.equal(audit.minutes,30)
    assert.equal(audit.source,'原排程')
    assert.equal(done.kind,'blocked')
    assert.equal(reading.selected.ref.taskId,'read')
    assert.equal(run.selected.ref.checkinId,'run')
    assert.equal(water.reason,'当天已打卡')
    assert.equal(writing.kind,'choose')
    assert.equal(writing.choices.length,2)
    assert.equal(resume.selected.ref.taskId,'in')
    assert.equal(temp.target.stageId,'__planflow_capture__')
    assert.equal(duplicate.kind,'duplicate')
    assert.equal(matchPlanningItems(request('年审'),docs)[0].kind,'choose')
    const weak=request('年审')
    assert.equal(matchPlanningItems(weak,docs)[0].canProposeNew,true)
    weak.items[0].preferTemporary=true
    assert.equal(matchPlanningItems(weak,docs)[0].kind,'temporary')
    assert.equal(matchPlanningItems(weak,[...docs,project('新增',[{id:'new',title:'年审'}])])[0].kind,'matched')
    assert.equal(matchPlanningItems(request('学习的写作'),docs)[0].selected.ref.taskId,'write2')
    const picked=request('写作')
    picked.items[0].ref=writing.choices[1].ref
    const continued=revisePlanning(startPlanning(picked,docs,1),'写作给45分钟',docs)
    assert.equal(matchPlanningItems(continued.plan,docs)[0].minutes,45)
    assert.equal(continued.plan.items[0].ref.taskId,'write2')
    assert.equal(matchPlanningItems(continued.plan,[thesis])[0].kind,'stale')
    assert.equal(bindPlanningItems(request('跑步'),[run]).items[0].ref.checkinId,'run')
    const oneUnknown=startPlanning(request('完成任务书','联系导师'),docs,1)
    const filled=revisePlanning(oneUnknown,'45分钟',docs)
    assert.equal(filled.plan.items[1].minutes,45)
    assert.equal(filled.plan.items[0].minutes,null)
    const changed=structuredClone(docs)
    changed[0].stages[0].tasks[0].actualHours=.75
    const update=revisePlanning(filled,'刷新数据',changed)
    assert.equal(matchPlanningItems(update.plan,changed)[0].minutes,15)
    assert.match(update.changes[0],/任务信息已变化/)
    assert.deepEqual(docs,backup)
    const {simulateRelease,afterTaskPlan}=require(path.join(outDir,'src/lib/ai/agent/releaseSimulation.js'))
    const date='2026-12-31T'
    const block=(start,end)=>({start:date+start,end:date+end})
    const task=(title,start,end,more={})=>({id:title,title,status:'todo',dueDate:'2027-01-02',
      plannedStart:date+start,plannedEnd:date+end,...more})
    const full=[project('全部',[task('英语','19:30','20:30'),task('任务书','20:30','21:30'),task('论文','21:30','22:30')])]
    const fullCopy=structuredClone(full)
    const prefs={start:'09:00',end:'22:30',weekdays:false,breaks:[{start:'18:00',end:'19:30'}]}
    const preview=(q,doc=full,now='17:50')=>simulateRelease(parse(q),doc,prefs,date+now)
    {
      const docs=[project('研究',[task('整理资料','14:00','15:00')]),project('产品',[{id:'d',title:'设计',status:'todo'}])]
      const spoken='今天下午完成整理资料后休息半小时，再做产品设计一小时'
      const draft=afterTaskPlan(spoken,'2026-12-31',docs)
      assert.equal(draft.scope.start,'15:30')
      assert.equal(draft.items[0].minutes,60)
      const sessions=require(path.join(outDir,'src/lib/ai/agent/planningSession.js'))
      const revise=(old,text)=>sessions.revisePlanning(old,text,docs)
      const shifted=revise(sessions.startPlanning(draft,docs,1),'把它改到下午四点')
      const longer=revise(shifted,'它改成一个半小时')
      const rested=revise(longer,'休息改成45分钟')
      assert.equal(rested.plan.items[0].fixedStart,'16:00')
      assert.equal(rested.plan.items[0].minutes,90)
      assert.equal(rested.plan.scope.start,'15:45')
      assert.ok(revise(rested,'把它移到下午三点半').clarification)
      assert.equal(rested.original.anchor.rest,30)
      assert.equal(afterTaskPlan(spoken+'吗','2026-12-31',docs),undefined)
      const check=()=>simulateRelease(draft,docs,prefs,date+'10:00')
      assert.equal(check().ok,true)
      const list=docs[0].stages[0].tasks
      list.push(task('电话','15:15','15:30'))
      assert.match(check().error,/休息/)
      list.pop()
      list.push(task('会议','15:45','16:00'))
      const scheduler=require(path.join(outDir,'src/lib/ai/agent/scheduleDay.js'))
      assert.equal(scheduler.scheduleDay(draft,check(),prefs,date+'10:00').complete,false)
      list.pop()
      list[0].plannedEnd=date+'15:15'
      assert.match(check().error,/变化/)
      docs[1].stages[0].tasks.push({id:'e',title:'设计',status:'todo'})
      assert.equal(matchPlanningItems(afterTaskPlan(spoken,'2026-12-31',docs),docs)[0].kind,'choose')
      const {conversationalPlan}=require(path.join(outDir,'src/lib/ai/agent/compoundPlan.js'))
      const talk=q=>conversationalPlan(q,'2026-12-31')
      assert.equal(talk('今晚八点到九点洗衣服').items[0].minutes,60)
      assert.equal(talk('今晚八点到九点洗衣服').scope.start,'20:00')
      assert.equal(talk('今天下午做一下测试优化').items[0].title,'测试优化')
      const explicit=talk('我打算今天下午4:00开始做测试优化一个半小时')
      assert.equal(explicit.items[0].fixedStart,'16:00')
      assert.equal(explicit.items[0].minutes,90)
      assert.equal(explicit.items[0].title,'测试优化')
      assert.equal(talk('今天下午4点开始做什么？'),undefined)
      const oral=afterTaskPlan('我打算今天下午整理资料结束后休息半小时，再做产品设计一小时','2026-12-31',docs)
      assert.equal(oral.scope.start,'15:45')
      assert.equal(afterTaskPlan(spoken+'能不能','2026-12-31',docs),undefined)
      const spokenPair='我打算做一个半小时的3.5测试优化，然后做一个小时提交申请，你安排下'
      const requested=talk(spokenPair)
      assert.ok(requested,'明确要求排程但未给日期时应先追问')
      assert.deepEqual(requested.missing,['请指定日期'])
      assert.equal(requested.scope.date,undefined)
      assert.deepEqual(requested.items,[{title:'3.5测试优化',minutes:90},{title:'提交申请',minutes:60}])
      const realDocs=[project('应用',[{id:'opt',title:'3.5 测试优化',estimatedHours:2,actualHours:4.98}]),
        project('求职',[task('提交申请','10:30','11:15',{estimatedHours:1})])]
      const initial=startPlanning(requested,realDocs,1)
      assert.equal(checkDate(initial.plan).advice.step,'scope')
      function checkDate(plan){
        return require(path.join(outDir,'src/lib/ai/agent/planningAdvice.js')).assessPlanning(plan,realDocs,prefs,date+'10:30')
      }
      for(const reply of ['今天','今天自动安排','今天下午','下午','今晚','明天','2027-01-02']){
        const accepted=revisePlanning(initial,reply,realDocs,'2026-12-31')
        assert.ok(accepted,reply)
        assert.equal(accepted.plan.scope.date,reply==='明天'?'2027-01-01':reply.startsWith('2027')?reply:'2026-12-31')
        let result=checkDate(accepted.plan)
        if(accepted.plan.scope.date==='2026-12-31'){
          assert.deepEqual(result.slotOptions.map(o=>o.label),['保留并增加'])
          assert.ok(!result.preview.ok)
          result=checkDate(revisePlanning(accepted,'增加',realDocs,'2026-12-31',result).plan)
        }
        assert.equal(result.advice.step,'ready',reply+result.advice.prompt)
        assert.deepEqual(result.day.rows.map(r=>[r.item.ref.taskId,r.end-r.start]),[['opt',90],['提交申请',60]])
      }
      assert.deepEqual(talk('今晚先做90分钟的3.5测试优化，再做60分钟提交申请，帮我安排一下').items,requested.items)
      assert.deepEqual(talk('帮我安排3.5测试优化90分钟，然后提交申请60分钟').items,requested.items)
      for(const q of ['我打算做一个小时阅读，然后做半小时运动','我做了一个小时阅读，你安排下','如果阅读一小时，帮我安排一下','阅读一小时，你安排下？','帮我分析阅读一小时','阅读一小时别安排','阅读一小时不用安排','我打算做一个小时阅读，别安排','帮我安排下周阅读一小时','帮我安排明天的任务'])
        assert.equal(talk(q),undefined,q)
      const pair=talk('今天晚上我要投简历，然后做一下毕业设计。')
      const jobs=[project('工作',[{id:'a',title:'投简历'},{id:'b',title:'毕业设计',estimatedHours:2}])]
      const revised=revisePlanning(startPlanning(pair,jobs,1),'投简历一个小时，毕业设计按照原来的。',jobs)
      assert.deepEqual(matchPlanningItems(revised.plan,jobs).map(m=>m.minutes),[60,120])
      assert.equal(talk('今晚我想知道剩余时间'),undefined)
      assert.equal(talk('今天下午做一下测试优化可以吗？'),undefined)
      assert.equal(talk('今晚我要重新安排'),undefined)
    }
    const whole=preview('重新安排今晚')
    assert.equal(whole.before.minutes,0)
    assert.equal(whole.after.minutes,180)
    assert.deepEqual(whole.after.gaps,[block('19:30','22:30')])
    assert.deepEqual(whole.queue.map(i=>i.title),['英语','任务书','论文'])
    assert.equal(whole.queue[0].minutes,60)
    assert.equal(whole.projects[0].stages[0].tasks[0].plannedStart,undefined)
    assert.equal(whole.projects[0].stages[0].tasks[0].dueDate,'2027-01-02')
    assert.deepEqual(full,fullCopy)
    const keep=preview('今晚重新安排，保留英语，去掉论文，再加一个运动')
    assert.equal(keep.after.minutes,120)
    assert.deepEqual(keep.queue.map(i=>i.title),['任务书','运动'])
    assert.equal(keep.kept[0].reason,'指定保留')
    assert.equal(preview('今晚重新安排，英语保留').kept[0].title,'英语')
    assert.equal(preview('今晚重新安排，只做任务书，其他安排不变').released.length,1)
    assert.equal(preview('今天的计划全部重新来').released.length,3)
    assert.equal(preview('今晚把英语改到21:00').released.length,1)
    assert.deepEqual(preview('今晚重新安排，只做任务书和运动').queue.map(i=>i.title),['任务书','运动'])
    assert.equal(preview('今晚再加一个运动').released.length,0)
    assert.equal(preview('今晚去掉论文').released.length,1)
    assert.equal(preview('今晚去掉论文').queue.length,0)
    assert.equal(preview('重新安排今晚，保留不存在').ok,false)
    assert.equal(preview('重新安排今晚，保留英语',[...full,project('另一个',[task('英语','19:00','19:30')])]).ok,false)
    const nextDay={start:'2027-01-01T10:00',end:'2027-01-01T11:00'}
    const multi=[project('项目',[task('拆分','17:30','18:30',{plannedSlots:[block('17:30','18:30'),
      block('19:30','20:00'),block('20:00','20:30'),nextDay]})])]
    const split=preview('重新安排今晚',multi)
    assert.equal(split.released.length,2)
    assert.equal(split.queue.length,1)
    assert.equal(split.queue[0].minutes,60)
    assert.equal(preview('今晚重新安排，只做拆分',multi).queue[0].minutes,60)
    assert.equal(preview('今晚重新安排，英语不变').kept[0].title,'英语')
    const singleLeft=preview('今天19:00-21:00重新安排',[project('测试',[task('两段','19:30','20:00',{plannedSlots:[slot,nextDay]})])])
    const remainingTask=singleLeft.projects[0].stages[0].tasks[0]
    assert.equal(remainingTask.plannedStart,nextDay.start)
    assert.equal(remainingTask.plannedSlots,undefined)
    assert.deepEqual(split.projects[0].stages[0].tasks[0].plannedSlots,[block('17:30','18:30'),nextDay])
    const guarded=[project('测试',[task('过去','18:00','18:30'),task('当前','18:30','19:30'),
      task('锁定','19:30','20:30',{timeLocked:true}),task('完成','19:45','20:00',{status:'done'}),
      task('计时','20:30','21:00'),task('番茄','21:00','21:30'),task('普通','21:30','22:30')]),
      {...meta,planflowMeta:{...meta.planflowMeta,activeTimer:{taskId:'计时'},activePomodoro:{taskId:'番茄'}}}]
    const protectedResult=preview('重新安排今晚',guarded,'18:40')
    assert.deepEqual(protectedResult.released.map(b=>b.title),['普通'])
    assert.equal(protectedResult.kept.length,6)
    assert.equal(protectedResult.before.minutes,0)
    assert.equal(protectedResult.after.minutes,60)
    assert.equal(preview('今天19:45-21:30重新安排').released.length,1)
    assert.equal(preview('重新安排今晚',full,'22:45').ok,false)
    assert.equal(preview('如果重新安排今晚会怎么样').after.minutes,180)
    const {scheduleDay,itemKey}=require(path.join(outDir,'src/lib/ai/agent/scheduleDay.js'))
    const evening={...prefs,end:'22:45'}
    const dinner={...evening,breaks:[{...evening.breaks[0],purpose:'dinner'}]}
    const five=parse('今晚重新安排，先做饭吃饭一个半小时，再催数据集30分钟，然后重新填写任务书30分钟、百度地图年审30分钟，最后投简历45分钟')
    const independent=structuredClone(full)
    independent[0].stages[0].tasks[1].allowParallel=true
    const daily=(intent,p=evening,docs=independent,at='17:50')=>{
      const sim=simulateRelease(intent,docs,p,date+at)
      assert.ok(sim.ok,sim.error)
      return scheduleDay(intent,sim,p,date+at)
    }
    assert.match(daily(five,dinner,full).issues[0].reason,/须先完成/)
    const {assessPlanning,queryScope,planFromQuery}=require(path.join(outDir,'src/lib/ai/agent/planningAdvice.js'))
    const assess=(p,docs=[],pref=evening)=>assessPlanning(p,docs,pref,date+'17:50')
    const advance=(session,text,docs=[])=>revisePlanning(session,text,docs,'2026-12-31',assess(session.plan,docs))
    assert.equal(parse('把今天的测试任务的截止日期改为12/15'),undefined)
    assert.equal(parse('开始日期改为今天，结束为这个月底'),undefined)
    assert.equal(revisePlanning(startPlanning(parse('今天重新安排'),[],1),'晚上',[],'2026-12-31').plan.scope.period,'evening')
    {
      const {IntentResolver}=require(path.join(outDir,'src/lib/ai/agent/intentResolver.js'))
      const resolver=new IntentResolver()
      const input=parse('今晚重新安排，只做写作30分钟')
      let calls=0
      const signal=new AbortController().signal
      const resolve=()=>resolver.resolve(input,'2026-12-31',signal,async()=> 'token',async(_,content)=>{
        assert.deepEqual(Object.keys(JSON.parse(content)),['today','source'])
        calls++
        if(calls===1) throw Object.assign(Error('private'),{code:'timeout'})
        return {reply:JSON.stringify(input),usageRecorded:true,usage:{totalTokens:120},costCny:0.003}
      })
      const failed=await resolve()
      assert.equal(failed.usage.failure,'超时')
      assert.equal(failed.usage.tokens,null)
      assert.ok(!JSON.stringify(failed.usage).includes('private'))
      assert.ok((await resolve()).plan)
      assert.equal((await resolve()).cached,true)
      assert.equal(calls,2)
      resolver.clear()
      assert.equal((await resolve()).usage.tokens,120)
      const controller=new AbortController()
      await assert.rejects(resolver.resolve(input,'2027-01-01',controller.signal,async()=> 'token',async()=>{
        controller.abort()
        return {reply:JSON.stringify(input)}
      }))
    }
    const eveningScope=queryScope('今晚还有哪些空档？','2026-12-31')
    assert.equal(eveningScope.scope.period,'evening')
    assert.equal(planFromQuery(eveningScope,[]).mode,'replace')
    assert.equal(planFromQuery(eveningScope,docs,[book.selected.ref]).items[0].title,'完成任务书')
    assert.equal(queryScope('今天和明天','2026-12-31'),undefined)
    assert.equal(queryScope('今天 09:00 到 18:00 有哪些空档？','2026-12-31').scope.end,'18:00')
    const adjusted=advance(startPlanning(parse('把英语改到九点'),[],1),'今晚')
    assert.equal(adjusted.plan.scope.start,'21:00')
    assert.deepEqual(adjusted.plan.missing,[])
    const unnamed=startPlanning(parse('今晚再加一个任务'),[],1)
    assert.equal(advance(unnamed,'投简历45分钟').plan.items[0].minutes,45)
    const unclear=startPlanning(request('写作'),docs,1)
    assert.equal(assess(unclear.plan,docs).advice.step,'match')
    assert.equal(advance(unclear,'选第二个',docs).plan.items[0].ref.taskId,'write2')
    let conversation=startPlanning(request('写报告','绘画'),[],1)
    assert.equal(assess(conversation.plan).advice.step,'duration')
    conversation=advance(conversation,'45分钟')
    assert.equal(assess(conversation.plan).advice.index,1)
    conversation=advance(conversation,'30分钟')
    assert.equal(assess(conversation.plan).advice.step,'ready')
    assert.equal(assess({...conversation.plan,simulate:true}).advice.step,'view')
    const mealSession=startPlanning(five,[],1)
    assert.equal(assess(five).advice.step,'adjust')
    for(const q of ['复用固定休息','延长至23:15','暂缓投简历']) assert.equal(assess(advance(mealSession,q).plan).advice.step,'ready',q)
    assert.equal(advance(mealSession,'允许拆分').plan.timing.split,true)
    assert.deepEqual(advance(mealSession,'重新检查今晚空档').plan.items,five.items)
    assert.equal(advance(mealSession,'请分析项目风险'),undefined)
    const separate=daily(five)
    assert.equal(separate.capacity,195)
    assert.equal(separate.required,225)
    assert.equal(separate.shortfall,30)
    assert.equal(separate.issues[0].title,'投简历')
    const shared=daily({...five,timing:{meal:separate.choices[0].key}})
    assert.deepEqual(shared.rows.map(r=>[r.start,r.end]),[[1080,1170],[1170,1200],[1200,1230],[1230,1260],[1260,1305]])
    assert.equal(shared.free,60)
    assert.equal(shared.required,135)
    assert.deepEqual(daily(five,dinner).rows,shared.rows)
    assert.equal(daily(five,dinner,full,'18:45').rows.some(r=>r.meal),false)
    assert.equal(daily(five,{...dinner,breaks:[{...dinner.breaks[0],purpose:'free'}]}).choices.length,0)
    assert.ok(daily({...five,timing:{extendTo:'23:15'}}).complete)
    const lastKey=itemKey(five.items[4])
    assert.ok(daily({...five,timing:{durations:{[lastKey]:15}}}).complete)
    assert.equal(daily({...five,timing:{defer:[lastKey]}}).deferred.length,1)
    const fragmented={...evening,start:'19:00',end:'21:00',breaks:[{start:'19:45',end:'20:15'}]}
    const long=parse('今晚重新安排，只做绘画90分钟')
    assert.equal(daily(long,fragmented).shortfall,0)
    assert.equal(daily(long,fragmented).complete,false)
    assert.deepEqual(daily({...long,timing:{split:true}},fragmented).rows.map(r=>r.end-r.start),[45,45])
    assert.equal(daily(parse('今晚把英语改到21:00')).complete,false)
    assert.equal(daily(parse('今晚把英语改到19:30')).rows[0].start,1170)
    {
      const {prepareDay,confirmDay}=require(path.join(outDir,'src/lib/ai/agent/dayCandidate.js'))
      const now=date+'17:50',applied=new Set(),writes=[]
      let n=0
      const opts={userId:'u',now,preferences:dinner,writeEnabled:true,idFactory:()=> 'temp'+(++n),
        session:{hasApplied:id=>applied.has(id),markApplied:id=>applied.add(id)},apply:v=>writes.push(v)}
      {
        const {conversationalPlan}=require(path.join(outDir,'src/lib/ai/agent/compoundPlan.js'))
        const {taskSlots}=require(path.join(outDir,'src/lib/plan.js'))
        const at=date+'10:00'
        const source=[project('计划',[task('阅读','14:00','14:45',{estimatedHours:3}),task('论文','16:00','16:30'),
          task('跑步','19:00','20:00'),{id:'study',title:'学习',status:'todo',estimatedHours:1,allowParallel:true}])]
        const original=structuredClone(source)
        const planned=(q,data=source)=>prepareDay('u',conversationalPlan(q,date.slice(0,10)),data,prefs,at)
        const apply=q=>{
          const result=planned(q)
          assert.ok(result.ok,q+result.error)
          let saved
          const confirmed=confirmDay(result.candidate,source,{...opts,now:at,preferences:prefs,apply:docs=>saved=docs})
          assert.ok(confirmed.ok,confirmed.error)
          assert.deepEqual(source,original)
          return saved[0].stages[0].tasks.map(taskSlots)
        }
        const moved=apply('把阅读挪到下午三点')
        assert.deepEqual(moved[0],[block('15:00','15:45')])
        assert.deepEqual(moved[1],[block('16:00','16:30')])
        const extra=apply('今天下午再加半小时阅读')
        assert.equal(extra[0].length,2)
        assert.ok(extra[0].some(s=>s.start===date+'14:00'))
        const overwritten=apply('今天下午四点到六点改成学习')
        assert.deepEqual(overwritten,[[block('14:00','14:45')],[],[block('19:00','20:00')],[block('16:00','18:00')]])
        const replaced=apply('今天下午全部重新安排，只做学习')
        assert.deepEqual(replaced.slice(0,3),[[],[],[block('19:00','20:00')]])
        assert.equal(replaced[3].length,1)
        assert.equal(planned('把阅读挪到下午四点').ok,false)
        assert.equal(planned('下午四点到六点学习').ok,false)
        assert.equal(planned('下午四点半到六点改成学习').candidate.summary.released.length,0)
        const locked=structuredClone(source)
        locked[0].stages[0].tasks[1].timeLocked=true
        assert.equal(planned('下午四点到六点改成学习',locked).ok,false)
        const multiple=structuredClone(source)
        multiple[0].stages[0].tasks[0].plannedSlots=[block('14:00','14:45'),block('17:00','17:30')]
        assert.equal(planned('把阅读挪到下午三点',multiple).ok,false)
        const atFour=conversationalPlan('今天下午四点开始做阅读半小时',date.slice(0,10))
        const assess=(plan,data=multiple)=>assessPlanning(plan,data,prefs,at)
        const pick=assess(atFour)
        assert.deepEqual(pick.slotOptions.map(o=>o.label),['修改 14:00–14:45','修改 17:00–17:30','保留并增加'])
        assert.equal(prepareDay('u',atFour,multiple,prefs,at).ok,false)
        const edit=pick.slotOptions[1].plan
        const conflict=assess(edit)
        assert.deepEqual(conflict.slotOptions.map(o=>o.label),['覆盖 16:00–16:30 论文'])
        assert.equal(assess(edit,locked).slotOptions.some(o=>o.label.startsWith('覆盖')),false)
        const chosen=conflict.slotOptions[0].plan
        const confirmed=prepareDay('u',chosen,multiple,prefs,at)
        assert.ok(confirmed.ok,confirmed.error)
        let result
        assert.ok(confirmDay(confirmed.candidate,multiple,{...opts,now:at,preferences:prefs,apply:v=>result=v}).ok)
        assert.deepEqual(taskSlots(result[0].stages[0].tasks[0]),[block('14:00','14:45'),block('16:00','16:30')])
        assert.deepEqual(taskSlots(result[0].stages[0].tasks[1]),[])
        const retimed=revisePlanning(startPlanning(chosen,multiple,1),'把它改到下午三点',multiple,date.slice(0,10),assess(chosen))
        assert.equal(retimed.plan.replaceSlots,undefined)
        assert.equal(assess(retimed.plan).preview.released.length,1)
        const protectedDocs=structuredClone(multiple)
        protectedDocs[0].stages[0].tasks[1].timeLocked=true
        assert.equal(assess(edit,protectedDocs).slotOptions.length,0)
        assert.equal(prepareDay('u',chosen,protectedDocs,prefs,at).ok,false)
        const noSpace={...prefs,breaks:[{start:'16:00',end:'17:00'}]}
        assert.equal(assessPlanning(edit,multiple,noSpace,at).slotOptions.length,0)
        const fullAfternoon=[project('忙碌',[task('资料','12:00','15:00'),task('报告','15:00','18:00'),
          {id:'practice',title:'练习',status:'todo',allowParallel:true}])]
        const flex=conversationalPlan('今天下午做练习一小时',date.slice(0,10))
        const options=assess(flex,fullAfternoon).slotOptions
        assert.deepEqual(options.map(o=>o.label),['覆盖 12:00–15:00 资料','覆盖 15:00–18:00 报告'])
        assert.deepEqual(assess(options[1].plan,fullAfternoon).preview.released.map(b=>b.title),['报告'])
        const two=conversationalPlan('今天下午两点开始做练习两小时',date.slice(0,10))
        assert.equal(assess(two,fullAfternoon).slotOptions[0].plan.replaceSlots.length,2)
      }
      const ready=prepareDay('u',five,independent,dinner,now)
      assert.ok(ready.ok,ready.error)
      const c=ready.candidate
      assert.equal(c.summary.newCount,3)
      assert.equal(c.summary.existingCount,1)
      assert.equal(c.summary.removed.length,2)
      assert.equal(prepareDay('u',five,independent,evening,now).ok,false)
      assert.equal(prepareDay('u',{...five,simulate:true},independent,dinner,now).ok,false)
      assert.equal(confirmDay(c,independent,{...opts,userId:'other'}).ok,false)
      assert.equal(confirmDay(c,independent,{...opts,writeEnabled:false}).ok,false)
      assert.equal(confirmDay({...c,expiresAt:0},independent,opts).ok,false)
      assert.equal(confirmDay(c,independent,{...opts,now:date+'20:00'}).ok,false)
      assert.equal(confirmDay(c,independent,{...opts,preferences:evening}).ok,false)
      assert.equal(confirmDay(c,independent,{...opts,idFactory:()=> 'same'}).ok,false)
      assert.equal(confirmDay(c,[...independent,project('冲突',[task('占用','20:00','21:00')])],opts).ok,false)
      assert.equal(writes.length,0)
      assert.ok(confirmDay(c,independent,opts).ok)
      assert.equal(confirmDay(c,independent,opts).ok,false)
      assert.equal(writes.length,1)
      const saved=writes[0]
      assert.equal(saved[0].stages[0].tasks[0].plannedStart,undefined)
      assert.equal(saved[0].stages[0].tasks[1].plannedStart,date+'20:00')
      assert.equal(saved[0].stages[0].tasks[1].dueDate,'2027-01-02')
      assert.equal(saved.at(-1).stages[0].tasks.length,3)
      assert.equal(independent[0].stages[0].tasks[0].plannedStart,date+'19:30')
      const splitPlan=prepareDay('u',{...long,timing:{split:true}},[],fragmented,now)
      assert.ok(confirmDay(splitPlan.candidate,[],{...opts,preferences:fragmented}).ok)
      const temp=writes[1][0].stages[0].tasks
      assert.equal(temp.length,1)
      assert.equal(temp[0].plannedSlots.length,2)
      assert.equal(temp[0].estimatedHours,1.5)
      const habitPlan=prepareDay('u',parse('今晚再加跑步30分钟'),[meta],dinner,now)
      assert.ok(habitPlan.ok,habitPlan.error)
      assert.ok(confirmDay(habitPlan.candidate,[meta],opts).ok)
      assert.equal(writes[2].at(-1).stages[0].tasks[0].checkinId,'run')
      assert.deepEqual(writes[2][0],meta)
    }
    assert.deepEqual(full,fullCopy)
    assert.equal(parse('今晚先做饭，再催数据集，然后完成年审和投简历').items.length,4)
    const tomorrow=parse('安排明晚：阅读半小时，投简历要给45分钟')
    assert.equal(tomorrow.scope.date,'2027-01-01')
    assert.deepEqual(tomorrow.items.map(i=>i.minutes),[30,45])
    for(const q of ['安排明天的任务','第一项改到晚上七点','今晚先做饭再学习可以吗','安排下周的任务','今晚读书，明天安排写作','投简历要给45分钟','今晚安排19:00-20:00阅读']) assert.equal(parse(q),undefined,q)
  }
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
  const { AgentQueryCache, ReadAgent, compactHistory } = require(path.join(outDir, 'src/lib/ai/agent/runtime.js'))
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
  const compact=compactHistory([
    {role:'user',status:'complete',content:'开头'+'内容'.repeat(250)+'末尾'},
    {role:'assistant',status:'complete',operation:{},content:'不发送操作'},
    {role:'assistant',status:'error',content:'不发送失败内容'},
    {role:'assistant',status:'complete',content:'开头'+'中间'.repeat(250)+'需要补充投递时长'}
  ])
  assert.equal(compact.length,2)
  assert.ok(compact[0][1].endsWith('末尾') && compact[1][1].endsWith('需要补充投递时长'))
  assert.ok(JSON.stringify(compact).length<400)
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
  {
    const partialReader=new ReadAgent(mixed)
    partialReader.preferences={breaks:[{start:'12:00',end:'13:00'}]}
    const combined={type:'tools',calls:[{name:'query_tasks',args:{}},{name:'available_time',args:{...dates,start:'09:00',end:'15:00'}}]}
    const answer=await run(partialReader,combined,combined,null)
    assert.match(answer,/未能生成完整分析/)
    assert.match(answer,/取件 · 剩余估时 45 分钟/)
    assert.match(answer,/固定休息/)
    assert.equal(partialReader.failureStage,'总结格式')
    assert.equal(partialReader.trace.length,2)
    const timed=new ReadAgent(mixed)
    let count=0
    const result=await timed.run('查询任务',async()=>{
      if(++count===1) return reply(call('query_tasks'))
      await new Promise(resolve => setTimeout(resolve, 10))
      throw Object.assign(Error(),{code:'provider_timeout'})
    },noop,noop)
    assert.match(result,/取件/)
    assert.ok(timed.requestMs > 0)
    assert.equal(timed.failedRequest,true)
    assert.equal(timed.failureStage,'分析请求')
    const budgeted=new ReadAgent(mixed,true,.01)
    assert.match(await budgeted.run('任务',async()=>({...reply(call('query_tasks')),costCny:.01}),noop,noop),/取件/)
    assert.equal(budgeted.rounds,1)
    assert.equal(budgeted.failureStage,'费用上限')
  }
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
  const costly = async () => ({ ...reply(batch), costCny: 0.02 })
  const limitedAnswer = await limited.run('test', costly, noop, noop)
  assert.match(limitedAnswer, /费用提醒额度/)
  assert.match(limitedAnswer, /test · 剩余估时 120 分钟/)
  assert.equal(limited.partialAnswer, true)
  const noFacts = new ReadAgent({ ...context, projects: [] }, true, 0.01)
  await assert.rejects(noFacts.run('test', costly, noop, noop), /额度/)
  assert.equal(noFacts.rounds, 1)
  assert.equal(limited.rounds, 1)
  console.log('Agent runtime mock checks passed')
} finally {
  rmSync(outDir, { recursive: true, force: true })
}
