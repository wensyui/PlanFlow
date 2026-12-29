import {buildSync} from 'esbuild'
import assert from 'node:assert/strict'
const code=buildSync({entryPoints:['functions/api/traffic.ts'],bundle:true,write:false,format:'esm',platform:'node'}).outputFiles[0].text
const {onRequestPost}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'))
const env={V2FREE_OWNER_ID:'owner',SUPABASE_URL:'https://example.invalid',SUPABASE_ANON_KEY:'mock'}
let record, writes=0
globalThis.fetch=async(url,opts)=>{
  assert.equal(url,'https://example.invalid/auth/v1/user')
  if(opts.method==='PUT'){
    writes++
    const body=JSON.parse(opts.body)
    record=body.data.planflow_traffic
    assert.deepEqual(body,{data:{planflow_traffic:record}})
  }
  return Response.json({id:'owner',user_metadata:{planflow_traffic:record,private:'never return'}})
}
const call=(data,config=env)=>onRequestPost({env:config,request:new Request('https://example.invalid',{method:'POST',headers:{Authorization:'Bearer mock',...(data?{'X-Traffic-Write':'1'}:{})},body:JSON.stringify(data)})})
assert.equal((await call({},{...env,V2FREE_OWNER_ID:'other'})).status,403)
assert.deepEqual(await (await call()).json(),{snapshot:null})
assert.equal((await call({main:'invalid',pack:'1B'})).status,400)
assert.equal(writes,0)
const result=await (await call({main:'0B',pack:'99.98GB',updated:1,extra:'discard'})).json()
assert.equal(result.snapshot.pack,'99.98GB')
assert.ok(result.snapshot.updated>1)
assert.equal(record.extra,undefined)
assert.deepEqual(await (await call()).json(),result)
assert.equal(writes,1)
console.log('owner isolation, snapshot write and read passed')
