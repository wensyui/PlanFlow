import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const PUSH_P256 = 'BEK85iMwdQhc1Irph4rf83uVxeoIWcIaBM0YglNKdm3RxuED4QxlD3fdGeKvGdNPkx69A5gJKdcU2ZDDz6LnZjk'
const PUSH_AUTH = 'BwcHBwcHBwcHBwcHBwcHBw'
const outDir = mkdtempSync(path.join(root, 'node_modules', '.tmp', 'planflow-server-'))

try {
  const tsc = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc')
  execFileSync(process.execPath, [
    tsc,
    path.join(root, 'src', 'types.ts'),
    path.join(root, 'src', 'date.ts'),
    path.join(root, 'src', 'normalize.ts'),
    path.join(root, 'src', 'lib', 'pomodoro.ts'),
    path.join(root, 'src', 'lib', 'webPush.ts'),
    path.join(root, 'functions', '_lib', 'http.ts'),
    path.join(root, 'functions', '_lib', 'config.ts'),
    path.join(root, 'functions', '_lib', 'rateLimit.ts'),
    path.join(root, 'functions', '_lib', 'types.ts'),
    path.join(root, 'functions', '_lib', 'auth.ts'),
    path.join(root, 'functions', '_lib', 'time.ts'),
    path.join(root, 'functions', '_lib', 'store.ts'),
    path.join(root, 'functions', '_lib', 'webpushCrypto.ts'),
    path.join(root, 'functions', '_lib', 'dispatch.ts'),
    path.join(root, 'functions', 'api', 'push', 'subscriptions.ts'),
    path.join(root, 'functions', 'api', 'push', 'status.ts'),
    path.join(root, 'functions', 'api', 'push', 'android.ts'),
    path.join(root, 'functions', 'api', 'push', 'dispatch.ts'),
    path.join(root, 'functions', 'api', 'push', 'test.ts'),
    path.join(root, 'workers', 'push-cron.ts'),
    '--outDir', outDir,
    '--rootDir', root,
    '--module', 'commonjs',
    '--moduleResolution', 'node',
    '--target', 'es2022',
    '--lib', 'ES2022,DOM,DOM.Iterable',
    '--skipLibCheck',
    '--esModuleInterop',
  ], { cwd: root, stdio: 'inherit' })

  const require = createRequire(import.meta.url)
  const { HttpError } = require(path.join(outDir, 'functions', '_lib', 'http.js'))
  const { authenticate } = require(path.join(outDir, 'functions', '_lib', 'auth.js'))
  const { SupabaseStore } = require(path.join(outDir, 'functions', '_lib', 'store.js'))
  const { localDateTimeForZone } = require(path.join(outDir, 'functions', '_lib', 'time.js'))
  const { encryptWebPushPayload, createVapidJwt, sendWebPush, loadVapidConfig, base64UrlToBytes, bytesToBase64Url } = require(path.join(outDir, 'functions', '_lib', 'webpushCrypto.js'))
  const { dispatchPush, requireCronSecret } = require(path.join(outDir, 'functions', '_lib', 'dispatch.js'))
  const { checkRateLimit } = require(path.join(outDir, 'functions', '_lib', 'rateLimit.js'))
  const { runScheduled } = require(path.join(outDir, 'workers', 'push-cron.js'))
  const { handleSubscriptions } = require(path.join(outDir, 'functions', 'api', 'push', 'subscriptions.js'))
  const { onRequest: subscriptionsOnRequest } = require(path.join(outDir, 'functions', 'api', 'push', 'subscriptions.js'))
  const { handleStatus } = require(path.join(outDir, 'functions', 'api', 'push', 'status.js'))
  const { handleTestPush } = require(path.join(outDir, 'functions', 'api', 'push', 'test.js'))
  const { errorResponse } = require(path.join(outDir, 'functions', '_lib', 'http.js'))

  const subtle = globalThis.crypto.subtle
  const encoder = new TextEncoder()
  const concat = (...parts) => {
    const length = parts.reduce((sum, part) => sum + part.length, 0)
    const out = new Uint8Array(length)
    let offset = 0
    for (const part of parts) { out.set(part, offset); offset += part.length }
    return out
  }
  const hkdf = async (salt, ikm, info, bits) => {
    const key = await subtle.importKey('raw', ikm, { name: 'HKDF' }, false, ['deriveBits'])
    return new Uint8Array(await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bits))
  }
  const rawPublic = async key => new Uint8Array(await subtle.exportKey('raw', key))
  const b64 = bytes => bytesToBase64Url(bytes)

  const uaKeys = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
  const uaPublic = await rawPublic(uaKeys.publicKey)
  const authSecret = globalThis.crypto.getRandomValues(new Uint8Array(16))
  const payload = encoder.encode(JSON.stringify({ title: 'PlanFlow 提醒', body: '测试' }))

  const vapidKeys = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const vapidPrivateJwk = await subtle.exportKey('jwk', vapidKeys.privateKey)
  const vapidPublicJwk = await subtle.exportKey('jwk', vapidKeys.publicKey)
  const vapidPublic = b64(concat(new Uint8Array([4]), base64UrlToBytes(vapidPublicJwk.x), base64UrlToBytes(vapidPublicJwk.y)))

  const env = {
    SUPABASE_URL: 'https://supabase.test',
    SUPABASE_ANON_KEY: 'anon-test',
    SUPABASE_SERVICE_ROLE_KEY: 'service-test',
    VAPID_PRIVATE_KEY_JWK: JSON.stringify(vapidPrivateJwk),
    VITE_VAPID_PUBLIC_KEY: vapidPublic,
    VAPID_SUBJECT: 'mailto:test@example.com',
    PUSH_CRON_SECRET: 'cron-secret',
    PUSH_REMINDER_HOUR: '9',
  }

  const tests = []
  const test = (name, fn) => tests.push([name, fn])

  test('Android grants are read-only, account-scoped, time-limited and return only wall-clock alarms',async()=>{
    const {handleAndroid}=require(path.join(outDir,'functions/api/push/android.js'))
    const {defaults}=require(path.join(outDir,'src/lib/androidPlan.js'))
    const owner='11111111-1111-4111-8111-111111111111'
    const now=Date.parse('2027-01-01T17:00Z')
    const config={...env,ANDROID_REMINDER_SECRET:crypto.randomBytes(32).toString('hex')}
    let reads=0
    const fetcher=async(url,init)=>{
      if(url.endsWith('/auth/v1/user'))return Response.json({id:owner})
      reads++
      assert.equal(init.method??'GET','GET')
      const params=new URL(url).searchParams
      assert.equal(params.get('user_id'),'eq.'+owner)
      if(params.get('version')==='gt.9')return Response.json([])
      assert.equal(params.get('version'),'gt.8')
      return Response.json([{version:9,projects:[{id:'p',title:'project',stages:[{id:'s',title:'stage',tasks:[
        {id:'t',title:'Read',notes:'PRIVATE-NOTES',plannedStart:'2027-01-02T08:00',plannedEnd:'2027-01-02T09:00'}]}]}]}])
    }
    const call=(body,token,at=now)=>handleAndroid({env:config,request:new Request('https://local.test/api/push/android',{
      method:'POST',headers:{authorization:'Bearer '+token},body:JSON.stringify(body)})},fetcher,at)
    const {grant}=await (await call({mode:'enable'},'mock-login')).json()
    assert.ok(grant)
    const input={mode:'read',zone:'Asia/Shanghai',version:8,options:{...defaults,lead:5},userId:'other'}
    assert.equal((await call(input,'mock-login')).status,401)
    assert.equal((await call(input,grant,now+7*86400000)).status,401)
    assert.equal((await call({...input,zone:'invalid'},grant)).status,400)
    assert.equal(reads,0)
    const result=await call(input,grant)
    assert.equal(result.status,200)
    assert.equal(result.headers.get('cache-control'),'private, no-store')
    const payload=await result.json()
    assert.equal(payload.owner,owner)
    assert.ok(!('widget' in payload))
    assert.ok(!('widget' in await (await call({...input,widgets:true},grant)).json()))
    const display=await (await call({mode:'enable',widgets:true},'mock-login')).json()
    const snapshot=await (await call(input,display.grant)).json()
    assert.equal(snapshot.widget.day,'2027-01-02')
    assert.equal(snapshot.widget.calendar.length,7)
    assert.equal(snapshot.widget.timeline[0].title,'Read')
    assert.ok(!JSON.stringify(snapshot).includes('PRIVATE-NOTES'))
    assert.equal((await call(input,display.grant,now+7*86400000)).status,401)
    assert.equal(payload.rows[0].wall,'2027-01-02T07:55')
    assert.ok(!JSON.stringify(payload).includes('PRIVATE-NOTES'))
    assert.deepEqual(await (await call({...input,version:9},grant)).json(),{owner,unchanged:true})
  })

  test('Web Push aes128gcm payload decrypts with the subscription auth secret', async () => {
    const encrypted = await encryptWebPushPayload(payload, b64(uaPublic), b64(authSecret))
    assert.equal(encrypted.body[20], 65)
    const salt = encrypted.body.slice(0, 16)
    const serverPublic = encrypted.body.slice(21, 86)
    const ciphertext = encrypted.body.slice(86)
    const serverKey = await subtle.importKey('raw', serverPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, [])
    const shared = new Uint8Array(await subtle.deriveBits({ name: 'ECDH', public: serverKey }, uaKeys.privateKey, 256))
    const context = concat(encoder.encode('WebPush: info\0'), uaPublic, serverPublic)
    const ikm = await hkdf(authSecret, shared, context, 256)
    const cek = await hkdf(salt, ikm, encoder.encode('Content-Encoding: aes128gcm\0'), 128)
    const nonce = await hkdf(salt, ikm, encoder.encode('Content-Encoding: nonce\0'), 96)
    const aesKey = await subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt'])
    const plaintext = new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: nonce }, aesKey, ciphertext))
    assert.deepEqual(plaintext.slice(0, -1), payload)
    assert.equal(plaintext[plaintext.length - 1], 2)
  })

  test('VAPID JWT is ES256 signed and has the endpoint audience', async () => {
    const config = {
      privateKey: vapidPrivateJwk,
      publicKey: vapidPublic,
      subject: 'mailto:test@example.com',
    }
    const jwt = await createVapidJwt('https://push.example/sub', config, new Date())
    const [header, payloadPart, signature] = jwt.split('.')
    const verifier = crypto.createPublicKey({ key: vapidPublicJwk, format: 'jwk' })
    const valid = crypto.verify(
      'sha256',
      Buffer.from(`${header}.${payloadPart}`),
      { key: verifier, dsaEncoding: 'ieee-p1363' },
      Buffer.from(base64UrlToBytes(signature)),
    )
    assert.equal(valid, true)
    const decoded = JSON.parse(Buffer.from(base64UrlToBytes(payloadPart)).toString('utf8'))
    assert.equal(decoded.aud, 'https://push.example')
    assert.equal(decoded.sub, 'mailto:test@example.com')
    assert.ok(decoded.exp > Math.floor(Date.now() / 1000))
  })

  test('Web Push sender uses VAPID headers and classifies 410 as invalid', async () => {
    let captured = null
    const fakeFetch = async (url, init) => {
      captured = { url, init }
      return new Response(null, { status: 201 })
    }
    const result = await sendWebPush(
      { endpoint: 'https://push.example/sub', p256dh: b64(uaPublic), auth: b64(authSecret) },
      payload,
      env,
      fakeFetch,
      new Date('2026-12-07T09:00:00Z'),
    )
    assert.equal(result.ok, true)
    assert.match(captured.init.headers.Authorization, /^vapid t=.+, k=.+$/)
    assert.equal(captured.init.headers['Content-Encoding'], 'aes128gcm')
    assert.equal(captured.init.headers.TTL, '86400')
    assert.ok(captured.init.body instanceof Uint8Array)
    const gone = await sendWebPush(
      { endpoint: 'https://push.example/sub', p256dh: b64(uaPublic), auth: b64(authSecret) },
      payload,
      env,
      async () => new Response(null, { status: 410 }),
    )
    assert.equal(gone.invalidSubscription, true)
    const authError = await sendWebPush(
      { endpoint: 'https://push.example/sub', p256dh: b64(uaPublic), auth: b64(authSecret) },
      payload,
      env,
      async () => new Response(null, { status: 401 }),
    )
    assert.equal(authError.retryable, false)
  })

  test('VAPID public mismatch is rejected before sending', () => {
    assert.throws(
      () => loadVapidConfig({ ...env, VITE_VAPID_PUBLIC_KEY: 'not-the-generated-public-key' }),
      error => error instanceof HttpError && error.code === 'vapid_public_mismatch',
    )
  })

  test('Supabase Vite env names are accepted as server fallbacks', async () => {
    const fallbackEnv = {
      ...env,
      SUPABASE_URL: undefined,
      SUPABASE_ANON_KEY: undefined,
      VITE_SUPABASE_URL: 'https://fallback.supabase.test',
      VITE_SUPABASE_PUBLISHABLE_KEY: 'fallback-anon',
    }
    const fakeFetch = async (url, init) => {
      assert.equal(String(url), 'https://fallback.supabase.test/auth/v1/user')
      assert.equal(init.headers.apikey, 'fallback-anon')
      return new Response(JSON.stringify({ id: '11111111-1111-4111-8111-111111111111' }), { status: 200 })
    }
    const auth = await authenticate(new Request('https://planflow.test/api/push/status', { headers: { Authorization: 'Bearer token' } }), fallbackEnv, fakeFetch)
    assert.equal(auth.userId, '11111111-1111-4111-8111-111111111111')
  })

  test('JWT verification uses Supabase Auth and rejects missing/forged tokens', async () => {
    const users = new Map([['good-token', '11111111-1111-4111-8111-111111111111']])
    const fakeFetch = async (url, init) => {
      const token = String(init?.headers?.Authorization || '').replace(/^Bearer\s+/i, '')
      const user = users.get(token)
      return user ? new Response(JSON.stringify({ id: user }), { status: 200 }) : new Response('unauthorized', { status: 401 })
    }
    await assert.rejects(
      () => authenticate(new Request('https://planflow.test/api/push/status'), env, fakeFetch),
      error => error instanceof HttpError && error.status === 401,
    )
    await assert.rejects(
      () => authenticate(new Request('https://planflow.test/api/push/status', { headers: { Authorization: 'Bearer forged' } }), env, fakeFetch),
      error => error instanceof HttpError && error.status === 401,
    )
    const auth = await authenticate(new Request('https://planflow.test/api/push/status', { headers: { Authorization: 'Bearer good-token' } }), env, fakeFetch)
    assert.equal(auth.userId, '11111111-1111-4111-8111-111111111111')
  })

  test('Supabase fetch failures log sanitized diagnostics and keep the 503 mapping', async () => {
    const originalError = console.error
    const logs = []
    console.error = (...args) => { logs.push(args) }
    try {
      const fakeToken = 'token-must-not-log'
      const fakeAnonKey = 'anon-must-not-log'
      const fakeEndpoint = 'https://push.example/secret-endpoint'
      const fakeJwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyIn0.signature-must-not-log'
      const store = new SupabaseStore(
        { SUPABASE_URL: 'https://supabase.test', SUPABASE_ANON_KEY: fakeAnonKey },
        fakeToken,
        false,
        async () => {
          throw new TypeError(
            `fetch failed ${fakeEndpoint}?token=${fakeToken}&apikey=${fakeAnonKey} jwt=${fakeJwt} Authorization=Bearer ${fakeToken}`,
          )
        },
        'request-id-test',
      )
      await assert.rejects(
        () => store.findSubscriptionByEndpoint(fakeEndpoint),
        error => error instanceof HttpError
          && error.status === 503
          && error.code === 'database_unavailable'
          && error.message === '数据库暂不可用',
      )
      const text = JSON.stringify(logs)
      assert.equal(logs.length, 1)
      const payload = logs[0][1]
      assert.equal(payload.method, 'GET')
      assert.equal(payload.fetcherIsGlobal, false)
      assert.equal(payload.errorMessage, 'fetch failed')
      assert.match(text, /supabase_fetch_failed/)
      assert.match(text, /request-id-test/)
      assert.match(text, /TypeError/)
      assert.match(text, /network/)
      assert.match(text, /https:\/\/supabase\.test/)
      assert.match(text, /push_subscriptions/)
      assert.doesNotMatch(text, /token-must-not-log|anon-must-not-log|secret-endpoint|signature-must-not-log/)
      assert.doesNotMatch(text, /\?token=|\?apikey=|\?endpoint=|\?jwt=/)
      assert.doesNotMatch(text, /Authorization|Bearer/i)
      assert.doesNotMatch(text, /https:\/\/push\.example/)
      assert.doesNotMatch(text, /error\.cause|stack/i)

      await assert.rejects(
        () => store.insertSubscription({
          user_id: 'user-id-must-not-log',
          endpoint: fakeEndpoint,
          p256dh: 'p256dh-must-not-log',
          auth: 'auth-must-not-log',
          user_agent: 'user-agent-must-not-log',
          timezone: 'UTC',
          consent_version: 'v1',
        }),
        error => error instanceof HttpError
          && error.status === 503
          && error.code === 'database_unavailable',
      )
      assert.equal(logs.length, 2)
      const postPayload = logs[1][1]
      assert.equal(postPayload.method, 'POST')
      assert.equal(postPayload.fetcherIsGlobal, false)
      const postText = JSON.stringify(logs[1])
      assert.doesNotMatch(postText, /user-id-must-not-log|p256dh-must-not-log|auth-must-not-log|user-agent-must-not-log/)

      const unknownStore = new SupabaseStore(
        { SUPABASE_URL: 'https://supabase.test', SUPABASE_ANON_KEY: fakeAnonKey },
        fakeToken,
        false,
        async () => { throw new TypeError('short-secret-must-not-log') },
        'unknown-request-id',
      )
      await assert.rejects(
        () => unknownStore.findSubscriptionByEndpoint(fakeEndpoint),
        error => error instanceof HttpError && error.status === 503,
      )
      assert.equal(logs.length, 3)
      assert.equal(logs[2][1].errorMessage, '[redacted]')
      assert.doesNotMatch(JSON.stringify(logs[2]), /short-secret-must-not-log/)
    } finally {
      console.error = originalError
    }
  })

  test('SupabaseStore invokes injected fetch without binding it to the store', async () => {
    let observedThis = 'not-called'
    function brandCheckedFetch() {
      observedThis = this
      if (this !== undefined) throw new TypeError('Illegal invocation')
      return Promise.resolve(new Response('[]', {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }))
    }
    const store = new SupabaseStore(
      { SUPABASE_URL: 'https://supabase.test', SUPABASE_ANON_KEY: 'anon-test' },
      'token-test',
      false,
      brandCheckedFetch,
      'brand-check-request',
    )
    const result = await store.findSubscriptionByEndpoint('https://push.example/sub')
    assert.equal(result, null)
    assert.equal(observedThis, undefined)
  })

  class FakeSupabase {
    constructor() {
      this.users = new Map([['token-a', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'], ['token-b', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb']])
      this.subs = []
      this.nextId = 1
    }
    row(owner, endpoint) {
      return {
        id: `sub-${this.nextId++}`, user_id: owner, endpoint,
        p256dh: 'x', auth: 'y', user_agent: 'test', timezone: 'UTC', enabled: true,
        failure_count: 0, last_sent_at: null, last_error: null, consent_version: 'v1',
        created_at: '2026-12-07T00:00:00Z', last_seen_at: '2026-12-07T00:00:00Z',
      }
    }
    async fetch(input, init = {}) {
      const url = new URL(String(input))
      const token = String(init.headers?.get ? init.headers.get('Authorization') : init.headers?.Authorization || '').replace(/^Bearer\s+/i, '')
      if (url.pathname === '/auth/v1/user') {
        const id = this.users.get(token)
        return id ? new Response(JSON.stringify({ id }), { status: 200 }) : new Response('unauthorized', { status: 401 })
      }
      const uid = this.users.get(token)
      if (!uid) return new Response('unauthorized', { status: 401 })
      if (url.pathname === '/rest/v1/push_subscriptions') {
        if (init.method === 'GET' || !init.method) {
          let rows = this.subs.filter(row => row.user_id === uid)
          const endpoint = url.searchParams.get('endpoint')
          if (endpoint) rows = rows.filter(row => row.endpoint === endpoint.replace(/^eq\./, ''))
          return new Response(JSON.stringify(rows), { status: 200 })
        }
        if (init.method === 'POST') {
          const row = JSON.parse(init.body)[0]
          if (this.subs.some(item => item.endpoint === row.endpoint)) return new Response('duplicate', { status: 409 })
          const created = { ...this.row(uid, row.endpoint), ...row, id: `sub-${this.nextId++}` }
          this.subs.push(created)
          return new Response(JSON.stringify([created]), { status: 201 })
        }
        if (init.method === 'PATCH') {
          const endpoint = url.searchParams.get('endpoint')?.replace(/^eq\./, '')
          const row = this.subs.find(item => item.user_id === uid && item.endpoint === endpoint)
          if (!row) return new Response('not found', { status: 404 })
          Object.assign(row, JSON.parse(init.body))
          return new Response('[]', { status: 200 })
        }
        if (init.method === 'DELETE') {
          const endpoint = url.searchParams.get('endpoint')?.replace(/^eq\./, '')
          this.subs = this.subs.filter(item => !(item.user_id === uid && item.endpoint === endpoint))
          return new Response(null, { status: 204 })
        }
      }
      return new Response('not found', { status: 404 })
    }
  }

  test('status endpoint lookup is scoped to the current user and endpoint', async () => {
    const backend = new FakeSupabase()
    const endpoint = 'https://push.example/status-scope'
    const subscription = {
      endpoint,
      expirationTime: null,
      keys: { p256dh: PUSH_P256, auth: PUSH_AUTH },
    }
    const subscribe = token => new Request('https://planflow.test/api/push/subscriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ subscription, vapidPublicKey: vapidPublic, userAgent: 'Android', timezone: 'Asia/Shanghai', consentVersion: 'v1' }),
    })
    const status = token => new Request(
      `https://planflow.test/api/push/status?endpoint=${encodeURIComponent(endpoint)}`,
      { headers: { Authorization: `Bearer ${token}` } },
    )
    assert.equal((await handleSubscriptions({ request: subscribe('token-a'), env }, backend.fetch.bind(backend))).status, 201)

    const own = await handleStatus({ request: status('token-a'), env }, backend.fetch.bind(backend))
    assert.equal(own.status, 200)
    const ownBody = await own.json()
    assert.equal(ownBody.current.present, true)
    assert.equal(ownBody.current.enabled, true)
    assert.equal(JSON.stringify(ownBody).includes(endpoint), false)
    assert.equal(ownBody.current.grouped, undefined)
    const withReceipts = token => new Request(status(token).url + '&receipts=1', { headers: status(token).headers })
    let reads = 0
    const fetchReceipts = async (url, init) => {
      if (!String(url).includes('/push_deliveries?')) return backend.fetch(url, init)
      reads++
      const params = new URL(url).searchParams
      assert.equal(params.get('user_id'), 'eq.' + backend.users.get('token-a'))
      assert.equal(params.get('subscription_id'), 'eq.' + backend.subs[0].id)
      assert.equal(params.get('select'), 'task_id,kind,local_date,status')
      return Response.json([])
    }
    const scoped = await handleStatus({ request: withReceipts('token-a'), env }, fetchReceipts)
    assert.deepEqual((await scoped.json()).receipts, [])
    await handleStatus({ request: withReceipts('token-b'), env }, fetchReceipts)
    assert.equal(reads, 1)
    backend.subs.push({ ...backend.subs[0], id: 'later', endpoint: 'https://push.example/later', last_seen_at: '2099-01-01T00:00:00Z' })
    const grouped = await handleStatus({ request: status('token-a'), env }, backend.fetch.bind(backend))
    assert.equal((await grouped.json()).current.grouped, true)
    backend.subs.pop()

    const otherUser = await handleStatus({ request: status('token-b'), env }, backend.fetch.bind(backend))
    assert.equal(otherUser.status, 200)
    assert.deepEqual(await otherUser.json(), { configured: true, current: { present: false, enabled: false } })

    backend.subs[0].enabled = false
    const disabled = await handleStatus({ request: status('token-a'), env }, backend.fetch.bind(backend))
    assert.deepEqual(await disabled.json(), { configured: true, current: { present: true, enabled: false } })

    backend.subs = []
    const missing = await handleStatus({ request: status('token-a'), env }, backend.fetch.bind(backend))
    assert.deepEqual(await missing.json(), { configured: true, current: { present: false, enabled: false } })

    const failingFetch = async (input, init) => {
      const url = new URL(String(input))
      if (url.pathname === '/auth/v1/user') return backend.fetch(input, init)
      return new Response('database down', { status: 503 })
    }
    const failed = assert.rejects(
      () => handleStatus({ request: status('token-a'), env }, failingFetch),
      error => error instanceof HttpError && error.status === 503,
    )
    await failed
  })

  test('single-device push test is authenticated, user-scoped and does not delete on failure', async () => {
    const backend = new FakeSupabase()
    const endpoint = 'https://push.example/test-device'
    const subscription = {
      endpoint,
      expirationTime: null,
      keys: { p256dh: PUSH_P256, auth: PUSH_AUTH },
    }
    const subscribe = token => new Request('https://planflow.test/api/push/subscriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ subscription, vapidPublicKey: vapidPublic, userAgent: 'Desktop', timezone: 'Asia/Shanghai', consentVersion: 'v1' }),
    })
    const testRequest = (token, target = endpoint) => new Request('https://planflow.test/api/push/test', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: target }),
    })
    const callTest = async (request, fetcher = backend.fetch.bind(backend)) => {
      try {
        return await handleTestPush({ request, env }, fetcher)
      } catch (error) {
        return errorResponse(error)
      }
    }
    assert.equal((await callTest(testRequest(''))).status, 401)
    assert.equal((await handleSubscriptions({ request: subscribe('token-a'), env }, backend.fetch.bind(backend))).status, 201)

    const pushCalls = []
    const pushFetcher = async (input, init) => {
      const url = String(input)
      if (url.startsWith('https://push.example/')) {
        pushCalls.push({ url, init })
        return new Response(null, { status: 201 })
      }
      return backend.fetch(input, init)
    }
    const sent = await callTest(testRequest('token-a'), pushFetcher)
    assert.equal(sent.status, 200)
    const sentBody = await sent.json()
    assert.equal(sentBody.ok, true)
    assert.equal(sentBody.status, 201)
    assert.equal(JSON.stringify(sentBody).includes(endpoint), false)
    assert.equal(pushCalls.length, 1)

    assert.equal((await callTest(testRequest('token-b'), pushFetcher)).status, 404)
    backend.subs[0].enabled = false
    assert.equal((await callTest(testRequest('token-a'), pushFetcher)).status, 409)
    backend.subs[0].enabled = true

    const invalidFetcher = async (input, init) => {
      const url = String(input)
      if (url.startsWith('https://push.example/')) return new Response(null, { status: 410 })
      return backend.fetch(input, init)
    }
    const expired = await callTest(testRequest('token-a'), invalidFetcher)
    assert.equal(expired.status, 200)
    const expiredBody = await expired.json()
    assert.equal(expiredBody.ok, false)
    assert.equal(expiredBody.invalid, true)
    assert.equal(backend.subs.length, 1, 'test endpoint must not delete subscriptions')
  })

  test('subscription routes isolate accounts, prevent endpoint transfer and list devices', async () => {
    const backend = new FakeSupabase()
    const subscription = {
      endpoint: 'https://push.example/sub-a',
      expirationTime: null,
      keys: { p256dh: PUSH_P256, auth: PUSH_AUTH },
    }
    const post = token => new Request('https://planflow.test/api/push/subscriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ subscription, vapidPublicKey: vapidPublic, userAgent: 'Android', timezone: 'Asia/Shanghai', consentVersion: 'v1' }),
    })
    const missing = await subscriptionsOnRequest({ request: new Request('https://planflow.test/api/push/subscriptions', { method: 'POST' }), env })
    assert.equal(missing.status, 401)
    const created = await handleSubscriptions({ request: post('token-a'), env }, backend.fetch.bind(backend))
    assert.equal(created.status, 201)
    backend.subs[0].failure_count = 4
    backend.subs[0].last_error = 'HTTP 401'
    const repeated = await handleSubscriptions({ request: post('token-a'), env }, backend.fetch.bind(backend))
    assert.equal(repeated.status, 200)
    assert.equal(backend.subs[0].failure_count, 0)
    assert.equal(backend.subs[0].last_error, null)
    const transferred = await subscriptionsOnRequest({ request: post('token-b'), env }, backend.fetch.bind(backend))
    assert.equal(transferred.status, 409)
    const mismatched = await subscriptionsOnRequest({
      request: new Request('https://planflow.test/api/push/subscriptions', {
        method: 'POST',
        headers: { Authorization: 'Bearer token-a', 'Content-Type': 'application/json' },
        body: JSON.stringify({ subscription, vapidPublicKey: 'wrong-public-key', userAgent: 'Android', timezone: 'Asia/Shanghai', consentVersion: 'v1' }),
      }),
      env,
    }, backend.fetch.bind(backend))
    assert.equal(mismatched.status, 400)
    const statusA = await handleStatus({ request: new Request('https://planflow.test/api/push/status', { headers: { Authorization: 'Bearer token-a' } }), env }, backend.fetch.bind(backend))
    assert.equal(statusA.status, 200)
    const statusBody = await statusA.json()
    assert.equal(statusBody.devices.length, 1)
    const deleteAsB = await handleSubscriptions({
      request: new Request('https://planflow.test/api/push/subscriptions', {
        method: 'DELETE',
        headers: { Authorization: 'Bearer token-b', 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint: subscription.endpoint }),
      }),
      env,
    }, backend.fetch.bind(backend))
    assert.equal(deleteAsB.status, 204)
    assert.equal(backend.subs.length, 1)
    const deleteAsA = await handleSubscriptions({
      request: new Request('https://planflow.test/api/push/subscriptions', {
        method: 'DELETE',
        headers: { Authorization: 'Bearer token-a', 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint: subscription.endpoint }),
      }),
      env,
    }, backend.fetch.bind(backend))
    assert.equal(deleteAsA.status, 204)
    assert.equal(backend.subs.length, 0)
  })

  class MemoryStore {
    constructor() {
      this.subs = [{
        id: 'sub-a', user_id: 'u-a', endpoint: 'https://push.example/a', p256dh: 'p', auth: 'a',
        user_agent: 'test', timezone: 'UTC', enabled: true, failure_count: 0, last_sent_at: null,
        last_error: null, consent_version: 'v1', created_at: '2026-12-07T00:00:00Z', last_seen_at: '2026-12-07T00:00:00Z',
      }]
      this.projects = new Map([['u-a', [{
        id: 'p1', title: '项目', description: '', category: '', color: '#000', priority: 'medium',
        status: 'active', startDate: '', endDate: '', stages: [{
          id: 's1', title: '阶段', description: '', startDate: '', endDate: '', tasks: [
            { id: 't-overdue', title: '逾期', description: '', status: 'todo', priority: 'medium', startDate: '', dueDate: '2026-12-06', estimatedHours: 1, completionCriteria: '', steps: [], cautions: [], subtasks: [], notes: [], resources: [] },
            { id: 't-today', title: '今天', description: '', status: 'todo', priority: 'medium', startDate: '', dueDate: '2026-12-07', estimatedHours: 1, completionCriteria: '', steps: [], cautions: [], subtasks: [], notes: [], resources: [] },
            { id: 't-important', title: '重要', description: '', status: 'todo', priority: 'high', startDate: '', dueDate: '', estimatedHours: 1, completionCriteria: '', steps: [], cautions: [], subtasks: [], notes: [], resources: [] },
          ],
        }],
      }]]])
      this.deliveries = new Map()
    }
    async findSubscriptionByEndpoint(endpoint) { return this.subs.find(row => row.endpoint === endpoint) || null }
    async insertSubscription(row) { const created = { ...row, id: `sub-${this.subs.length + 1}`, enabled: true, failure_count: 0, last_sent_at: null, last_error: null, created_at: '2026-12-07T00:00:00Z', last_seen_at: '2026-12-07T00:00:00Z' }; this.subs.push(created); return created }
    async updateSubscriptionByEndpoint(endpoint, userId, patch) { const row = this.subs.find(item => item.endpoint === endpoint && item.user_id === userId); if (row) Object.assign(row, patch) }
    async deleteSubscriptionByEndpoint(endpoint, userId) { this.subs = this.subs.filter(item => !(item.endpoint === endpoint && item.user_id === userId)) }
    async listUserSubscriptions(userId) { return this.subs.filter(row => row.user_id === userId) }
    async listEnabledSubscriptions(limit) { return this.subs.filter(row => row.enabled).slice(0, limit) }
    async getProjects(userId) { return this.projects.get(userId) || null }
    async recentDeliveries(userId, subId, since) {
      return [...this.deliveries.values()].filter(row=>row.user_id===userId && row.subscription_id===subId && row.local_date>=since)
    }
    async getDelivery(subscriptionId, taskId, kind, localDate) { return this.deliveries.get(`${subscriptionId}:${taskId}:${kind}:${localDate}`) || null }
    async insertDelivery(row) { const key = `${row.subscription_id}:${row.task_id}:${row.kind}:${row.local_date}`; if (this.deliveries.has(key)) return null; const created = { ...row, id: `d-${this.deliveries.size + 1}`, status: 'pending', attempts: 0, last_attempt_at: row.last_attempt_at ?? new Date().toISOString(), next_attempt_at: null, sent_at: null, error: null, created_at: new Date().toISOString() }; this.deliveries.set(key, created); return created }
    async claimRetry(snapshot, at) {
      const row = [...this.deliveries.values()].find(item => item.id === snapshot.id)
      if (!row || row.status !== 'failed' || row.attempts !== snapshot.attempts || row.sent_at) return null
      Object.assign(row, { status: 'pending', attempts: row.attempts + 1, last_attempt_at: at, next_attempt_at: null })
      return { ...row }
    }
    async updateDelivery(id, patch) { const row = [...this.deliveries.values()].find(item => item.id === id); if (row) Object.assign(row, patch) }
    async deleteSubscriptionById(id) { this.subs = this.subs.filter(row => row.id !== id) }
    async incrementFailure(id, error) { const row = this.subs.find(item => item.id === id); if (row) { row.failure_count += 1; row.last_error = error } }
  }

  test('Cron dispatch sends one notification per reminder and deduplicates a rerun', async () => {
    const store = new MemoryStore()
    let sends = 0
    const result = await dispatchPush({
      store, env, now: new Date('2026-12-07T09:00:00Z'),
      send: async () => { sends += 1; return { status: 201, ok: true, invalidSubscription: false, retryable: false } },
    })
    assert.equal(result.subscriptions, 1)
    assert.equal(result.candidates, 3)
    assert.equal(result.sent, 3)
    assert.equal(sends, 3)
    const rerun = await dispatchPush({
      store, env, now: new Date('2026-12-07T09:05:00Z'),
      send: async () => { sends += 1; return { status: 201, ok: true, invalidSubscription: false, retryable: false } },
    })
    assert.equal(rerun.sent, 0)
    assert.equal(rerun.skipped, 3)
    assert.equal(sends, 3)
  })

  test('multi-device subscriptions list and remove one device without touching the other', async () => {
    const backend = new FakeSupabase()
    const makeBody = endpoint => ({
      subscription: { endpoint, expirationTime: null, keys: { p256dh: PUSH_P256, auth: PUSH_AUTH } },
      userAgent: 'Android', timezone: 'Asia/Shanghai', consentVersion: 'v1',
    })
    for (const endpoint of ['https://push.example/one', 'https://push.example/two']) {
      const response = await subscriptionsOnRequest({
        request: new Request('https://planflow.test/api/push/subscriptions', {
          method: 'POST',
          headers: { Authorization: 'Bearer token-a', 'Content-Type': 'application/json' },
          body: JSON.stringify(makeBody(endpoint)),
        }),
        env,
      }, backend.fetch.bind(backend))
      assert.equal(response.status, 201)
    }
    const status = await handleStatus({ request: new Request('https://planflow.test/api/push/status', { headers: { Authorization: 'Bearer token-a' } }), env }, backend.fetch.bind(backend))
    assert.equal((await status.json()).devices.length, 2)
    const deleted = await subscriptionsOnRequest({
      request: new Request('https://planflow.test/api/push/subscriptions', {
        method: 'DELETE',
        headers: { Authorization: 'Bearer token-a', 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint: 'https://push.example/one' }),
      }),
      env,
    }, backend.fetch.bind(backend))
    assert.equal(deleted.status, 204)
    const after = await handleStatus({ request: new Request('https://planflow.test/api/push/status', { headers: { Authorization: 'Bearer token-a' } }), env }, backend.fetch.bind(backend))
    assert.equal((await after.json()).devices.length, 1)
    assert.equal(backend.subs[0].endpoint, 'https://push.example/two')
  })

  test('five same-browser subscriptions select one healthy recipient across all reminder kinds', async () => {
    const store = new MemoryStore()
    const projects = store.projects.get('u-a')
    const tasks = projects[0].stages[0].tasks
    tasks[1].plannedStart = '2026-12-07T09:00'
    tasks[1].plannedEnd = '2026-12-07T10:00'
    tasks.push({ ...tasks[1], id: 'future', dueDate: '2026-12-08' })
    projects.push({ ...projects[0], stages: [], id: '__planflow_meta__', isSystem: true, planflowMeta: {
      reminderSettings: { dailyPlanEnabled: true, taskAdvanceDays: 1 },
      checkinTasks: [{ id: 'habit', title: 'read', reminderEnabled: true }],
    } })
    const original = store.subs[0]
    store.subs = Array.from({ length: 5 }, (_, i) => ({ ...original, id: 's'+i, endpoint: original.endpoint+i,
      failure_count: i === 4 ? 2 : 0, last_seen_at: `2026-12-07T0${i}:00:00Z` }))
    const sent = []
    const run = () => dispatchPush({ store, env, now: new Date('2026-12-07T10:00:00Z'), send: async (sub, item) => {
      sent.push([sub.id, item.kind])
      return { status: 201, ok: true }
    } })
    await run()
    store.subs.reverse()
    await run()
    assert.deepEqual(sent.map(x=>x[1]).sort(), ['checkin','daily-plan','due-soon','due-today','important','overdue'])
    assert.ok(sent.every(x=>x[0] === 's3'))
    store.subs.find(s=>s.id === 's1').consent_version = '2026-12-17-separate'
    await run()
    assert.equal(sent.filter(x=>x[0] === 's1').length, 6)
    assert.equal(sent.length, 12)
  })

  test('accepted pushes do not retry when receipt or subscription writes fail', async () => {
    for (const method of ['updateDelivery', 'updateSubscriptionByEndpoint']) {
      const store = new MemoryStore()
      store[method] = async () => { throw new Error('write failed') }
      let sent = 0
      for (const hour of ['09','11']) await dispatchPush({ store, env, now: new Date(`2026-12-07T${hour}:00:00Z`),
        send: async () => { sent++; return { status: 201, ok: true } } })
      assert.equal(sent, 3)
    }
  })

  test('concurrent retry runs only send each failed reminder once', async () => {
    const store = new MemoryStore()
    await dispatchPush({ store, env, now: new Date('2026-12-07T09:00:00Z'), send: async () => ({ status: 503, retryable: true }) })
    let sends = 0
    const run = () => dispatchPush({ store, env, now: new Date('2026-12-07T10:00:00Z'), send: async () => { sends++; return { status: 201, ok: true } } })
    await Promise.all([run(),run()])
    assert.equal(sends, 3)
  })

  test('concurrent Cron runs claim each reminder once', async () => {
    const store = new MemoryStore()
    let sends = 0
    const sender = async () => { sends += 1; return { status: 201, ok: true, invalidSubscription: false, retryable: false } }
    const results = await Promise.all([
      dispatchPush({ store, env, now: new Date('2026-12-07T09:00:00Z'), send: sender }),
      dispatchPush({ store, env, now: new Date('2026-12-07T09:00:00Z'), send: sender }),
    ])
    assert.equal(sends, 3)
    assert.equal(results.reduce((sum, item) => sum + item.sent, 0), 3)
    assert.equal(results.reduce((sum, item) => sum + item.skipped, 0), 3)
  })

  test('transient failures retry after backoff and then succeed', async () => {
    const store = new MemoryStore()
    const failed = await dispatchPush({
      store, env, now: new Date('2026-12-07T09:00:00Z'),
      send: async () => ({ status: 503, ok: false, invalidSubscription: false, retryable: true }),
    })
    assert.equal(failed.failed, 3)
    const sent = await dispatchPush({
      store, env, now: new Date('2026-12-07T09:06:00Z'),
      send: async () => ({ status: 201, ok: true, invalidSubscription: false, retryable: false }),
    })
    assert.equal(sent.sent, 3)
    assert.ok([...store.deliveries.values()].every(item => item.status === 'sent' && item.attempts === 2))
  })

  test('Cron dispatch cleans a 410 subscription and retries a transient failure', async () => {
    const store = new MemoryStore()
    const invalid = await dispatchPush({
      store, env, now: new Date('2026-12-07T09:00:00Z'),
      send: async () => ({ status: 410, ok: false, invalidSubscription: true, retryable: false }),
    })
    assert.equal(invalid.invalid, 1)
    assert.equal(store.subs.length, 0)
    const retryStore = new MemoryStore()
    const failed = await dispatchPush({
      store: retryStore, env, now: new Date('2026-12-07T09:00:00Z'),
      send: async () => ({ status: 503, ok: false, invalidSubscription: false, retryable: true }),
    })
    assert.equal(failed.failed, 3)
    assert.ok([...retryStore.deliveries.values()].every(item => item.status === 'failed' && item.next_attempt_at))
    assert.equal(retryStore.subs[0].failure_count, 3)
  })

  test('personal reminders round down, respect opt-outs and deduplicate per device and day', async () => {
    const store = new MemoryStore()
    const projects = store.projects.get('u-a')
    const tasks = projects[0].stages[0].tasks
    tasks[1].plannedSlots = [{ start: '2026-12-07T09:00', end: '2026-12-07T10:00' }]
    tasks[2].reminderEnabled = false
    tasks.push({ ...tasks[1], id: 'next', dueDate: '2026-12-14' })
    const meta = {
      reminderSettings: { taskAdvanceDays: 7, taskReminderTime: '08:35', dailyPlanEnabled: true, dailyPlanTime: '07:09', overdueEnabled: false },
      checkinTasks: ['morning','done','disabled','expired'].map(id => ({
        id, title: id, reminderTime: '00:09', reminderEnabled: id !== 'disabled', endDate: id === 'expired' ? '2026-12-06' : '',
      })),
      checkinRecords: [{ id: 'r', taskId: 'done', date: '2026-12-07', checkedAt: '2026-12-07T00:00:00Z' }],
    }
    projects.push({ ...projects[0], stages: [], id: '__planflow_meta__', isSystem: true, planflowMeta: meta })
    const sent = []
    const run = time => dispatchPush({ store, env, now: new Date(`2026-12-07T${time}:00Z`),
      send: async (_, item) => {
        sent.push(item.kind + '/' + item.taskId)
        return { status: 201, ok: true, invalidSubscription: false, retryable: false }
      } })
    await run('00:00')
    assert.deepEqual(sent, ['checkin/morning'])
    await run('07:00')
    await run('08:29')
    assert.deepEqual(sent, ['checkin/morning','daily-plan/daily-plan'])
    await run('08:30')
    await run('23:59')
    assert.deepEqual(sent.slice(2), ['due-today/t-today','due-soon/next'])
  })

  test('a late-created task gets one advance notice and a separate deadline notice', async () => {
    const store = new MemoryStore()
    const projects = store.projects.get('u-a')
    const stage = projects[0].stages[0]
    stage.tasks = [{ ...stage.tasks[1], dueDate:'2026-12-09' }]
    projects.push({ ...projects[0], stages: [], id: '__planflow_meta__', isSystem: true, planflowMeta: {
      reminderSettings: { taskAdvanceDays: 3, dailyPlanEnabled: true },
    } })
    const kinds = []
    for (const date of ['07','07','08','09']) {
      await dispatchPush({store,env,now:new Date(`2026-12-${date}T10:00:00Z`),send:async (_,item)=>{
        kinds.push(item.kind)
        return {status:201,ok:true}
      }})
    }
    assert.deepEqual(kinds,['due-soon','due-today'])
  })

  test('rescheduling a habit allows one new future slot but never overrides completion', async () => {
    const store = new MemoryStore()
    const projects = store.projects.get('u-a')
    const habit = { id:'h', title:'habit', reminderEnabled:true, reminderTime:'06:00' }
    const meta = {checkinTasks:[habit], checkinRecords:[]}
    projects.splice(0,1,{ ...projects[0], stages: [], id: '__planflow_meta__', isSystem:true,planflowMeta:meta })
    let count = 0
    const run = time => dispatchPush({store,env,now:new Date(`2026-12-07T${time}:00Z`),send:async ()=>{
      count++
      return {status:201,ok:true}
    }})
    await run('06:00')
    habit.reminderTime = '06:09'
    await run('06:10')
    habit.reminderTime = '07:35'
    habit.reminderRescheduledAt = '2026-12-07T07:30'
    await run('07:29')
    assert.equal(count,1)
    await run('07:30')
    await run('07:40')
    assert.equal(count,2)
    meta.checkinRecords.push({id:'r',taskId:'h',date:'2026-12-07',checkedAt:'2026-12-07T07:41:00Z'})
    habit.reminderTime = '08:00'
    habit.reminderRescheduledAt = '2026-12-07T08:00'
    await run('08:00')
    assert.equal(count,2)
  })

  test('Cron dispatch respects the subscriber timezone boundary', async () => {
    const store = new MemoryStore()
    store.subs[0].timezone = 'Asia/Shanghai'
    const before = await dispatchPush({
      store, env, now: new Date('2026-12-07T00:30:00Z'),
      send: async () => ({ status: 201, ok: true, invalidSubscription: false, retryable: false }),
    })
    assert.equal(before.candidates, 0)
    const atNine = await dispatchPush({
      store, env, now: new Date('2026-12-07T01:00:00Z'),
      send: async () => ({ status: 201, ok: true, invalidSubscription: false, retryable: false }),
    })
    assert.equal(atNine.sent, 3)
    assert.equal(localDateTimeForZone(new Date('2026-12-07T01:00:00Z'), 'Asia/Shanghai').date, '2026-12-07')
  })

  test('subscription requests are rate limited per user bucket', () => {
    const key = `rate-${Date.now()}-${Math.random()}`
    assert.doesNotThrow(() => checkRateLimit(key, 2, 60_000))
    assert.doesNotThrow(() => checkRateLimit(key, 2, 60_000))
    assert.throws(() => checkRateLimit(key, 2, 60_000), error => error instanceof HttpError && error.status === 429)
  })

  test('Cron Worker calls the guarded dispatch endpoint and validates JSON success', async () => {
    let captured = null
    const fakeFetch = async (url, init) => {
      captured = { url, init }
      return new Response(JSON.stringify({ ok: true, subscriptions: 0 }), {
        status: 200,
        headers: { 'content-type': 'application/json; charset=utf-8' },
      })
    }
    const result = await runScheduled({ PUSH_DISPATCH_URL: 'https://preview.pages.dev/api/push/dispatch', PUSH_CRON_SECRET: 'cron-secret' }, fakeFetch)
    assert.equal(result.status, 200)
    assert.equal(captured.init.method, 'POST')
    assert.equal(captured.init.headers['x-planflow-cron-secret'], 'cron-secret')
    await assert.rejects(() => runScheduled({ PUSH_DISPATCH_URL: 'http://insecure.example/dispatch', PUSH_CRON_SECRET: 'x' }, fakeFetch), /HTTPS/)
    await assert.rejects(() => runScheduled({ PUSH_DISPATCH_URL: 'https://preview.pages.dev/api/push/dispatch' }, fakeFetch), /PUSH_CRON_SECRET/)
    await assert.rejects(() => runScheduled({ PUSH_DISPATCH_URL: 'https://preview.pages.dev/api/push/dispatch', PUSH_CRON_SECRET: 'cron-secret' }, async () => new Response(null, { status: 503 })), /HTTP 503/)
    await assert.rejects(() => runScheduled(
      { PUSH_DISPATCH_URL: 'https://preview.pages.dev/api/push/dispatch', PUSH_CRON_SECRET: 'cron-secret' },
      async () => new Response(JSON.stringify({ code: 'invalid_cron_secret' }), { status: 503, headers: { 'content-type': 'application/json' } }),
    ), /HTTP 503 \(invalid_cron_secret\)/)
    await assert.rejects(() => runScheduled(
      { PUSH_DISPATCH_URL: 'https://preview.pages.dev/api/push/dispatch', PUSH_CRON_SECRET: 'cron-secret' },
      async () => new Response('<!doctype html><html></html>', { status: 200, headers: { 'content-type': 'text/html' } }),
    ), /non-JSON/)
    await assert.rejects(() => runScheduled(
      { PUSH_DISPATCH_URL: 'https://preview.pages.dev/api/push/dispatch', PUSH_CRON_SECRET: 'cron-secret' },
      async () => new Response('not-json', { status: 200, headers: { 'content-type': 'application/json' } }),
    ), /invalid JSON/)
    await assert.rejects(() => runScheduled(
      { PUSH_DISPATCH_URL: 'https://preview.pages.dev/api/push/dispatch', PUSH_CRON_SECRET: 'cron-secret' },
      async () => new Response(JSON.stringify({ ok: false }), { status: 200, headers: { 'content-type': 'application/json' } }),
    ), /ok=true/)
  })

  test('Cron secret is required and compared exactly', () => {
    const good = new Request('https://planflow.test/api/push/dispatch', { method: 'POST', headers: { 'x-planflow-cron-secret': 'cron-secret' } })
    assert.doesNotThrow(() => requireCronSecret(good, env))
    const bad = new Request('https://planflow.test/api/push/dispatch', { method: 'POST', headers: { 'x-planflow-cron-secret': 'wrong' } })
    assert.throws(() => requireCronSecret(bad, env), error => error instanceof HttpError && error.status === 401)
  })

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
    console.error(`${failed} server test(s) failed`)
    process.exitCode = 1
  } else {
    console.log(`ALL ${tests.length} SERVER TESTS PASSED`)
  }
} finally {
  rmSync(outDir, { recursive: true, force: true })
}
