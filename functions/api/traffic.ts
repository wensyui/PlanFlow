import { supabaseAnonKey, supabaseUrl } from '../_lib/config'
import { bearerToken, HttpError, json, readJson } from '../_lib/http'
import type { Env } from '../_lib/types'

type Config = Env & { V2FREE_OWNER_ID?: string }
const size = /^\d{1,10}(?:\.\d{1,8})?(?:[KMGT]i?)?B$/i
function snapshot(value:unknown) {
  if (!value || typeof value!=='object') return null
  const {main,pack,today,reset,updated}=value as Record<string,unknown>
  if(typeof main!=='string'||!size.test(main)||typeof pack!=='string'||!size.test(pack)) return null
  return {main,pack,today:typeof today==='string'&&size.test(today)?today:'—',
    reset:typeof reset==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(reset)?reset:'—',
    updated:typeof updated==='number' && Number.isSafeInteger(updated)?updated:0}
}

// Verify the bearer with Auth and read only the owner's latest snapshot.
// Never forward arbitrary metadata or trust a client-supplied owner or timestamp.
export async function onRequestPost({request,env}:{request:Request;env:Config}) {
  const reply=(data:unknown,status=200)=>json(data,status,{'Cache-Control':'private, no-store'})
  const owner=env.V2FREE_OWNER_ID
  if(!owner) return reply(null,404)
  try {
    const headers={Authorization:'Bearer '+bearerToken(request),apikey:supabaseAnonKey(env),'Content-Type':'application/json'}
    const url=supabaseUrl(env)+'/auth/v1/user'
    const auth=await fetch(url,{headers,signal:AbortSignal.timeout(10000)})
    if(!auth.ok) return reply(null,auth.status===401||auth.status===403?401:503)
    const user=await auth.json() as {id?:string;user_metadata?:{planflow_traffic?:unknown}}
    if(user.id!==owner) return reply(null,403)
    if(request.headers.get('X-Traffic-Write')!=='1') return reply({snapshot:snapshot(user.user_metadata?.planflow_traffic)})
    const input=snapshot(await readJson(request,512))
    if(!input) return reply(null,400)
    const record={...input,updated:Date.now()}
    const saved=await fetch(url,{method:'PUT',headers,signal:AbortSignal.timeout(10000),
      body:JSON.stringify({data:{planflow_traffic:record}})})
    if(!saved.ok) return reply(null,502)
    return reply({snapshot:record})
  } catch(e){return reply(null,e instanceof HttpError?e.status:503)}
}
