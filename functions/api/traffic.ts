import { authenticate } from '../_lib/auth'
import { HttpError, json } from '../_lib/http'
import type { Env } from '../_lib/types'

type Config = Env & { V2FREE_OWNER_ID?: string; V2FREE_EMAIL?: string; V2FREE_PASSWORD?: string }
const cookies = new Map<string,string>()
let owner = ''
let blocked = false
let retryAfter = 0
let failure = 'traffic'
let upstreamStatus: number | undefined
class PageError extends Error {
  constructor(reason:string, readonly status:number) { super(reason) }
}
function loginForm(html:string) {
  return /<input\b[^>]*\s(?:id|name)\s*=\s*(?:"passwd"|'passwd'|passwd(?=[\s/>]))/i.test(html)
}
let cached: ReturnType<typeof readTraffic> | undefined
let busy = false
const origin = 'https://cdn.maxo.top'

export function readTraffic(html: string) {
  const plain = html.replace(/<!--[^]*?-->|<(script|style)\b[^>]*>[^]*?<\/\1>/gi, '')
    .replace(/<[^>]*>|&nbsp;|&#160;|\s/gi, '')
  function field(label: string, pattern: string) {
    const hits = [...plain.matchAll(new RegExp(label + '[:：]' + pattern, 'gi'))]
    if (!hits.length || hits.some(hit=>hit[1]!==hits[0][1])) {
      if (label==='今日已用' || label==='下次重置') return '—'
      throw Error('balance')
    }
    return hits[0][1]
  }
  const size = '([0-9]+(?:[.][0-9]+)?(?:[KMGT]i?)?B)'
  return { updated: Date.now(),
    main: field('主套餐剩余', '(?:\\[VIP[0-9]+\\])?' + size),
    pack: field('流量包剩余', size),
    today: field('今日已用', size),
    reset: field('下次重置', '([0-9]{4}-[0-9]{2}-[0-9]{2})')
  }
}


async function visit(path: string, body?: URLSearchParams, hops=0): Promise<string> {
  const cookie = Array.from(cookies, ([k,v]) => k + '=' + v).join('; ')
  const response = await fetch(origin + path, {
    method: body ? 'POST' : 'GET', body, redirect: 'manual',
    headers: { ...(cookie ? {cookie} : {}), Accept:body?'application/json':'text/html,application/xhtml+xml', 'Cache-Control': 'no-store', ...(body ? {'X-Requested-With':'XMLHttpRequest', Origin:origin, Referer:origin+'/auth/login'} : {}) },
    signal: AbortSignal.timeout(10000)
  })
  const headers = response.headers as Headers & { getAll(name:string): string[] }
  for (const line of headers.getSetCookie?.() ?? headers.getAll('Set-Cookie')) {
    const pair = line.split(';')[0]
    const i = pair.indexOf('=')
    if (i > 0) cookies.set(pair.slice(0,i), pair.slice(i+1))
  }
  const stage = path === '/user' ? 'user' : body ? 'submit' : 'form'
  if (response.headers.get('cf-mitigated') === 'challenge') throw new PageError('challenge',response.status)
  if (!body && [301,302,303,307,308].includes(response.status)) {
    const target = new URL(response.headers.get('location') || '/', origin+path)
    if (target.origin !== origin || !/^\/auth\/login\/?$/.test(target.pathname) || hops>=2)
      throw new PageError('redirect',response.status)
    if (path === '/user') return ''
    return visit(target.pathname+target.search,undefined,hops+1)
  }
  if (!response.ok) throw new PageError(stage,response.status)
  return response.text()
}

async function query(email:string, passwd:string) {
  if (cookies.size) {
    const html = await visit('/user')
    if (html && !loginForm(html)) return readTraffic(html)
  }
  cookies.clear()
  const form = await visit('/auth/login')
  if (!loginForm(form)) throw new PageError('markup',200)
  const result = JSON.parse(await visit('/auth/login',new URLSearchParams({email,passwd,code:'',agree:'',remember_me:''})))
  if (String(result.ret) !== '1' || !cookies.size) {
    cookies.clear()
    blocked = true
    throw Error()
  }
  const page = await visit('/user')
  if (!page || loginForm(page)) {
    cookies.clear()
    throw Error('session')
  }
  return readTraffic(page)
}

// Warm isolates can reuse one owner's session. Never cache HTTP responses.
export async function onRequestPost({request,env}:{request:Request;env:Config}) {
  const reply = (data:unknown,status=200) => json(data,status,{'Cache-Control':'private, no-store'})
  const {V2FREE_OWNER_ID:id,V2FREE_EMAIL:email,V2FREE_PASSWORD:password} = env
  if (!id || !email || !password) return reply(null,404)
  try {
    if ((await authenticate(request,env)).userId !== id) return reply(null,403)
  } catch (e) { return reply(null,e instanceof HttpError ? e.status : 503) }
  if (owner && owner !== id) return reply(null,403)
  owner = id
  const manual = request.headers.get('X-Refresh') === '1'
  if (blocked && !manual) return reply({error:'login'},502)
  if (Date.now()<retryAfter) return reply({error:failure,retryAfter,upstreamStatus},502)
  if (cached && Date.now()-cached.updated < (manual ? 60000 : 1800000)) return reply(cached)
  if (busy) return reply({error:'busy'},409)
  busy = true
  blocked = false
  try {
    cached = await query(email,password)
    return reply(cached)
  } catch (e) {
    const reason = e instanceof Error ? e.message : ''
    upstreamStatus = e instanceof PageError ? e.status : undefined
    failure = e instanceof PageError ? e.message : blocked ? 'login' : e instanceof SyntaxError ? 'submit' :
      ['form','submit','session','user','balance'].includes(reason) ? reason : 'traffic'
    retryAfter = Date.now()+60000
    return reply({error:failure,retryAfter,upstreamStatus},502)
  } finally { busy = false }
}
