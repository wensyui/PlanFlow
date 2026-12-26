import assert from 'node:assert/strict'
import {buildSync} from 'esbuild'
import {fileURLToPath} from 'node:url'
const root=fileURLToPath(new URL('../',import.meta.url))
const bundle=buildSync({stdin:{contents:"export * from './src/lib/workLog';export * from './src/lib/statsMetrics';export * from './src/lib/actualHours'",resolveDir:root},bundle:true,write:false,platform:'node',format:'esm'})
const {rankTasks,parseWork,interval,hasConflict,computePeriodMetrics,timedHours,totalActualHours}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'))
const parse=text=>parseWork(text,'2025-02-03','2025-02-02')
const a={title:'毕业设计管理系统开发',project:'课程',id:'a'}
const b={...a,id:'b'}
assert.equal(rankTasks([a],parse('开始做毕设').query,[])[0].t.id,'a')
assert.deepEqual(rankTasks([a,b],'毕设',['b']).map(x=>x.t.id),['b','a'])
assert.equal(rankTasks([a],'英语',[]).length,0)
assert.equal(parse('今天写论文用了两个小时').draft.minutes,120)
assert.equal(parse('如果做毕设用了三个小时'),undefined)
const d=parse('昨天做毕设花了三个小时').draft
assert.equal(d.date,'2025-02-02')
const manual={...interval(d),durationOnly:true,taskId:'a',id:'1'}
assert.equal(manual.seconds,10800)
const r=parse('昨天下午三点到五点在做毕设')
assert.equal(r.query,'毕设')
const range={...interval(r.draft),taskId:'a',id:'2'}
assert.equal(range.seconds,7200)
assert.equal(interval({...r.draft,end:'13:00'}),undefined)
assert.ok(hasConflict([range],null,range,false,'b'))
assert.ok(!hasConflict([range],null,range,false,'a','2'))
assert.ok(hasConflict([manual],null,manual,true,'a'))
const period={start:'2025-02-02',endExclusive:'2025-02-03'}
for(const [entries,total] of [[[manual,range],5],[[range],2],[[],0]]){
  assert.equal(computePeriodMetrics([],entries,[],period).actualHours,total)
  assert.equal(totalActualHours(1,timedHours(entries,'a'),3600),total+2)
}
console.log('work log tests passed')
