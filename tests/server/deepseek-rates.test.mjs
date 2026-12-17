import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync,readFileSync,rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { tmpdir } from 'node:os'

const root=process.cwd()
const out=mkdtempSync(path.join(tmpdir(),'planflow-rates-'))
try{
  execFileSync(process.execPath,['node_modules/typescript/bin/tsc','functions/_lib/ai/store.ts','src/lib/ai/cost.ts',
    '--target','ES2022','--module','commonjs','--rootDir',root,'--outDir',out,'--skipLibCheck'],{stdio:'inherit'})
  const load=file=>createRequire(import.meta.url)(path.join(out,file+'.js'))
  const {parseRates,refreshRates}=load('functions/_lib/ai/officialRates')
  const {AiAdminStore}=load('functions/_lib/ai/store')
  const {computeAiCost}=load('src/lib/ai/cost')
  const {chinaPeriod,rateFor,officialDeepSeek}=load('src/lib/ai/deepseekRates')
  const row=(...cells)=>'<tr>'+cells.map(v=>'<td>'+v+'</td>').join('')+'</tr>'
  const html='<table>'+row('模型','deepseek-flash','deepseek-v4-pro')+
    row('百万tokens输入（缓存命中）','空闲时段','0.02元','0.15元')+row('高峰时段','0.04元','0.30元')+
    row('百万tokens输入（缓存未命中）','空闲时段','1元','4.5元')+row('高峰时段','2元','9元')+
    row('百万tokens输出','空闲时段','4元','13.5元')+row('高峰时段','8元','27元')+
    '</table>空闲时段价格为高峰时段价格的一半。北京时间周一至周五（不含中国法定节假日）9:00 - 12:00、14:00 - 18:00'
  if(process.argv.includes('--stdin'))console.log('Official HTML',parseRates(readFileSync(0,'utf8')))
  const rates=parseRates(html)
  assert.throws(()=>parseRates(html.replace('8元','')))
  assert.throws(()=>parseRates(html.replace('18:00','19:00')))
  assert(!officialDeepSeek('https://api.deepseek.com.example.com'))
  const peak=Date.parse('2026-12-16T01:00:00Z')
  assert.equal(chinaPeriod(peak).period,'peak')
  assert.equal(chinaPeriod(peak+3*3600000).period,'offpeak')
  assert.equal(chinaPeriod(Date.parse('2026-10-01T01:00:00Z')).period,'offpeak')
  const edition={id:'mock',rates,checked_at:new Date(peak).toISOString(),effective_at:new Date(peak).toISOString()}
  assert.equal(rateFor(edition,'deepseek-v4-flash',peak).input,2)
  assert.equal(rateFor(edition,'deepseek-unknown',peak),null)
  const store=Object.create(AiAdminStore.prototype)
  store.latestEdition=async()=>edition
  store.editions=async()=>[edition]
  const config={id:'cfg',user_id:'owner',base_url:'https://api.deepseek.com',price_mode:'locked',locked_edition:'mock'}
  const quote=await store.getActivePricing('owner','cfg','deepseek-flash',edition.checked_at,config)
  assert.equal(quote.cached_input_price_per_million,.04)
  assert.match(quote.pricing_version,/locked:peak/)
  const bad=await refreshRates(store,true,async()=>new Response('unrecognized'))
  assert.equal(bad.edition,edition)
  assert.equal(bad.failed,true)
  let requests=0
  const redirects=await refreshRates(store,true,async (_url,options)=>{
    assert.equal(options.redirect,'manual')
    return Response.redirect('https://example.invalid/',302)
  })
  assert.deepEqual(redirects.failures.map(f=>f.code),['REDIRECT_302','REDIRECT_302'])
  store.latestEdition=async()=>null
  store.publishEdition=async rates=>({...edition,rates})
  const first=await refreshRates(store,true,async()=>++requests===1?new Response('',{status:503}):new Response(html))
  assert.equal(requests,2)
  assert.equal(first.failed,false)
  assert.deepEqual(first.edition.rates,rates)
  store.publishEdition=async()=>{throw Object.assign(new Error('private'),{status:400})}
  const rpc=await refreshRates(store,true,async()=>new Response(html))
  assert.equal(rpc.failures[0].code,'DB_RPC_400')
  assert(!JSON.stringify(rpc).includes('private'))
  const tiny=computeAiCost({inputTokens:1,cachedInputTokens:1,outputTokens:0},{inputPricePerMillion:1,cachedInputPricePerMillion:.02,outputPricePerMillion:4})
  assert.equal(tiny.totalCostCny,2e-8)
  console.log('PASS DeepSeek tariff, boundaries, fallback, lock and precision')
}finally{rmSync(out,{recursive:true,force:true})}
