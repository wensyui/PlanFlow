import {buildSync} from 'esbuild'
import assert from 'node:assert/strict'
const code=buildSync({entryPoints:['functions/api/traffic.ts'],bundle:true,write:false,format:'esm',platform:'node'}).outputFiles[0].text
const {onRequestPost}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'))
const id='11111111-1111-4111-8111-111111111111'
const env={V2FREE_OWNER_ID:id,V2FREE_EMAIL:'mock',V2FREE_PASSWORD:'mock',SUPABASE_URL:'https://example.invalid',SUPABASE_ANON_KEY:'mock'}
const request=new Request('https://example.invalid',{method:'POST',headers:{Authorization:'Bearer mock'}})
let calls=0
globalThis.fetch=async (url,opts)=>{
  if(url.startsWith(env.SUPABASE_URL))return Response.json({id})
  calls++
  assert.equal(opts.redirect,'manual')
  if(calls===1)return new Response('<input id="passwd">')
  if(calls===2)return Response.json({ret:1},{headers:{'Set-Cookie':'session=mock; HttpOnly'}})
  assert.equal(opts.headers.cookie,'session=mock')
  return new Response('主套餐剩余:[VIP2]0B 流量包剩余:99.98GB 今日已用:486.32MB 下次重置:2027-01-17')
}
for(const [owner,status] of [['',404],['other',403]]){
  assert.equal((await onRequestPost({request,env:{...env,V2FREE_OWNER_ID:owner}})).status,status)
  assert.equal(calls,0)
}
for(let i=0;i<2;i++){
  const res=await onRequestPost({request,env})
  assert.equal(res.status,200)
  const data=await res.json()
  assert.equal(data.pack,'99.98GB')
  assert.equal(JSON.stringify(data).includes('mock'),false)
}
assert.equal(calls,3)
console.log('traffic mock passed')
const fresh=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64')+'#failure')
const partial=fresh.readTraffic('主套餐剩余:0B 流量包剩余:99.98GB')
assert.equal(partial.pack,'99.98GB')
assert.equal(partial.today,'—')
const original=globalThis.fetch
let release
globalThis.fetch=async (url,opts)=>url.startsWith(env.SUPABASE_URL)?original(url,opts):new Promise(resolve=>{release=resolve})
const pending=fresh.onRequestPost({request,env})
await new Promise(resolve=>setImmediate(resolve))
assert.equal((await fresh.onRequestPost({request,env})).status,409)
release(new Response('unavailable',{status:503}))
const failed=await (await pending).json()
assert.equal(failed.error,'form')
assert.deepEqual(await (await fresh.onRequestPost({request,env})).json(),failed)
console.log('concurrency, partial details and cooldown passed')
assert.equal(failed.upstreamStatus,503)
for (const [key,response] of [
  ['redirect',Response.redirect('https://example.org/auth/login')],
  ['challenge',new Response('private',{status:403,headers:{'cf-mitigated':'challenge'}})],
  ['markup',new Response('<title>unexpected</title>')],
  ['form',new Response('denied',{status:403})]
]){
  const api=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64')+'#'+key)
  let count=0
  globalThis.fetch=async (url,opts)=>{
    if(url.startsWith(env.SUPABASE_URL))return original(url,opts)
    count++
    return response
  }
  const result=await (await api.onRequestPost({request,env})).json()
  assert.equal(count,1)
  assert.equal(result.error,key)
  assert.equal(result.upstreamStatus,response.status)
}
const canonical=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64')+'#canonical')
calls=0
let first=true
globalThis.fetch=async (url,opts)=>{
  if(!url.startsWith(env.SUPABASE_URL) && first){
    first=false
    return Response.redirect('https://cdn.maxo.top/auth/login/')
  }
  if(url.endsWith('/auth/login/')){calls++;return new Response("<input id = 'passwd'>")}
  return original(url,opts)
}
assert.equal((await canonical.onRequestPost({request,env})).status,200)
console.log('login page handling passed')
