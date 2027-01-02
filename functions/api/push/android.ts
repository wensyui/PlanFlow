import { authenticate } from '../../_lib/auth'
import { supabaseServiceRoleKey } from '../../_lib/config'
import { bearerToken, HttpError, json, methodNotAllowed, readJson } from '../../_lib/http'
import { checkRateLimit } from '../../_lib/rateLimit'
import { SupabaseStore } from '../../_lib/store'
import { isValidTimeZone, localDateTimeForZone } from '../../_lib/time'
import type { PagesContext } from '../../_lib/types'
import { base64UrlToBytes, bytesToBase64Url } from '../../_lib/webpushCrypto'
import { alarmPayload, androidPlan, defaults } from '../../../src/lib/androidPlan'
import { validTime } from '../../../src/lib/reminders'
import { widgetData } from '../../../src/lib/widgets'
import { normalizeProjects } from '../../../src/normalize'

const encoder=new TextEncoder()
const reply=(data:unknown,status=200)=>json(data,status,{'Cache-Control':'private, no-store'})
const lifetime=7*86400000

// This short-lived capability is accepted only here. No Supabase session on disk in the job.
async function grantOwner(key:CryptoKey,value:string,now:number){
  const [scope,owner,expiry,nonce,mac,...extra]=value.split('.')
  if((scope==='alarm1'||scope==='display1') && /^[a-f0-9-]{36}$/i.test(owner) && /^\d{13}$/.test(expiry) &&
    +expiry>now && +expiry<=now+lifetime && nonce && /^[\w-]{43}$/.test(mac) && !extra.length){
    const data=encoder.encode([scope,owner,expiry,nonce].join('.'))
    if(await crypto.subtle.verify('HMAC',key,base64UrlToBytes(mac),data))return {owner,widgets:scope==='display1'}
  }
  throw new HttpError(401,'invalid_grant','重新授权')
}

export async function handleAndroid(context:PagesContext,fetcher=fetch,now=Date.now()){
  const {request,env}=context
  if(request.method!=='POST')return methodNotAllowed(['POST'])
  try{
    const secret=env.ANDROID_REMINDER_SECRET
    if(!secret||secret.trim().length<32)return reply({code:'disabled'},503)
    const key=await crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign','verify'])
    const body=await readJson<{mode:string;widgets?:boolean;zone:string;version:number;options:typeof defaults}>(request,2048)
    if(body?.mode==='enable'){
      const {userId}=await authenticate(request,env,fetcher)
      checkRateLimit('android-enable:'+userId,6)
      const expires=now+lifetime
      const data=[body.widgets===true?'display1':'alarm1',userId,expires,crypto.randomUUID()].join('.')
      const mac=await crypto.subtle.sign('HMAC',key,encoder.encode(data))
      return reply({owner:userId,grant:data+'.'+bytesToBase64Url(new Uint8Array(mac)),expires})
    }
    if(body?.mode!=='read')return reply({code:'bad_mode'},400)
    const {owner,widgets}=await grantOwner(key,bearerToken(request),now)
    checkRateLimit('android-read:'+owner,12)
    const opt=body.options
    const local=typeof body.zone==='string'&&isValidTimeZone(body.zone)&&localDateTimeForZone(new Date(now),body.zone)
    if(!local||!Number.isSafeInteger(body.version)||body.version<0||!opt||
      ![-1,0,5,10,15,30].includes(opt.lead)||![5,10,15,30].includes(opt.later)||
      !validTime(opt.from)||!validTime(opt.to)||Object.keys(defaults).some(k=>typeof opt[k as keyof typeof defaults]!==typeof defaults[k as keyof typeof defaults]))
      return reply({code:'bad_options'},400)
    const store=new SupabaseStore(env,supabaseServiceRoleKey(env),true,fetcher)
    const doc=await store.reminderDocument(owner,body.version)
    if(!doc)return reply({unchanged:true,owner})
    if(!Number.isSafeInteger(doc.version)||doc.version<=body.version||!Array.isArray(doc.projects))return reply({code:'invalid_snapshot'},503)
    const {projects,report}=normalizeProjects(doc.projects)
    if(report.dropped)return reply({code:'invalid_snapshot'},503)
    // Reconstruct phone wall time, never use the server's current calendar day.
    const start=new Date(local.date+'T00:00:00')
    const rows=androidPlan(projects,new Date(start.getTime()-1),91,opt).map(s=>alarmPayload(s,opt))
    return reply({owner,version:doc.version,rows,...(widgets?{widget:widgetData(projects,local.date)}:{})})
  }catch(e){
    if(e instanceof HttpError&&[400,401,413,429].includes(e.status))return reply({code:e.code},e.status)
    return reply({code:'unavailable'},503)
  }
}
export function onRequest(context:PagesContext){return handleAndroid(context)}
