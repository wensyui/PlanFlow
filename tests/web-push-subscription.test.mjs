import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = mkdtempSync(path.join(root, 'node_modules', '.tmp', 'planflow-web-push-'))

const PUSH_P256 = 'BEK85iMwdQhc1Irph4rf83uVxeoIWcIaBM0YglNKdm3RxuED4QxlD3fdGeKvGdNPkx69A5gJKdcU2ZDDz6LnZjk'
const PUSH_AUTH = 'BwcHBwcHBwcHBwcHBwcHBw'
const VAPID_KEY = PUSH_P256

const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
const originalNotification = Object.getOwnPropertyDescriptor(globalThis, 'Notification')

function restoreGlobal(name, descriptor) {
  if (descriptor) Object.defineProperty(globalThis, name, descriptor)
  else delete globalThis[name]
}

function installBrowser(existing, subscribeImpl) {
  const calls = { unsubscribe: 0, subscribe: 0 }
  const registration = {
    pushManager: {
      getSubscription: async () => existing?.subscription ?? null,
      subscribe: async options => {
        calls.subscribe += 1
        return subscribeImpl(options)
      },
    },
  }
  Object.defineProperty(globalThis, 'navigator', {
    value: { serviceWorker: { ready: Promise.resolve(registration) } },
    configurable: true,
    writable: true,
  })
  globalThis.window = { PushManager: function PushManager() {}, Notification: function Notification() {} }
  globalThis.Notification = { permission: 'granted' }
  return calls
}

function cleanBrowser() {
  restoreGlobal('window', originalWindow)
  restoreGlobal('navigator', originalNavigator)
  restoreGlobal('Notification', originalNotification)
}

function payload(endpoint) {
  return {
    endpoint,
    expirationTime: null,
    keys: { p256dh: PUSH_P256, auth: PUSH_AUTH },
  }
}

function fakeSubscription(key, endpoint, calls) {
  const value = {
    options: { applicationServerKey: key },
    endpoint,
    toJSON: () => payload(endpoint),
    unsubscribe: async () => {
      calls.unsubscribe += 1
      return true
    },
  }
  return value
}

try {
  const tsc = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc')
  execFileSync(process.execPath, [
    tsc,
    path.join(root, 'src', 'lib', 'webPush.ts'),
    path.join(root, 'src', 'lib', 'pushApi.ts'),
    '--outDir', outDir,
    '--rootDir', root,
    '--module', 'commonjs',
    '--target', 'es2020',
    '--skipLibCheck',
    '--esModuleInterop',
  ], { cwd: root, stdio: 'inherit' })

  const require = createRequire(import.meta.url)
  const webPush = require(path.join(outDir, 'src', 'lib', 'webPush.js'))
  const pushApi = require(path.join(outDir, 'src', 'lib', 'pushApi.js'))
  const key = webPush.urlBase64ToUint8Array(VAPID_KEY)
  const matchingKey = key.buffer.slice(0)
  const oldKey = new Uint8Array(65).fill(7).buffer
  const invalidKey = Buffer.from(new Uint8Array(65).fill(7)).toString('base64url')

  assert.equal(webPush.isValidVapidPublicKey(invalidKey), false)
  assert.equal(
    webPush.pushSubscriptionMatchesVapidPublicKey({ options: { applicationServerKey: matchingKey } }, invalidKey),
    false,
  )
  {
    const calls = installBrowser({ subscription: null }, () => {
      throw new Error('should not subscribe with an invalid VAPID key')
    })
    try {
      await assert.rejects(() => webPush.subscribeBrowserPush(invalidKey), /VAPID 公钥格式无效/)
      assert.equal(calls.subscribe, 0)
    } finally {
      cleanBrowser()
    }
  }

  // Existing subscription with the current key is reused without touching it.
  {
    const calls = { unsubscribe: 0, subscribe: 0 }
    const existing = fakeSubscription(matchingKey, 'https://push.example/current', calls)
    const subscribeCalls = installBrowser({ subscription: existing }, () => {
      throw new Error('should not resubscribe')
    })
    try {
      const result = await webPush.subscribeBrowserPush(VAPID_KEY)
      assert.equal(result.endpoint, existing.endpoint)
      assert.equal(subscribeCalls.subscribe, 0)
      assert.equal(calls.unsubscribe, 0)
      const state = await webPush.getBrowserPushSubscriptionState(VAPID_KEY)
      assert.equal(state.matchesVapidKey, true)
      assert.equal(state.subscription.endpoint, existing.endpoint)
    } finally {
      cleanBrowser()
    }
  }

  // A subscription made with an old VAPID key is removed before re-subscribing.
  {
    const calls = { unsubscribe: 0, subscribe: 0 }
    const oldSubscription = fakeSubscription(oldKey, 'https://push.example/old', calls)
    const subscribeCalls = installBrowser({ subscription: oldSubscription }, () => {
      const next = fakeSubscription(matchingKey, 'https://push.example/new', calls)
      return next
    })
    try {
      const result = await webPush.subscribeBrowserPush(VAPID_KEY)
      assert.equal(result.endpoint, 'https://push.example/new')
      assert.equal(calls.unsubscribe, 1)
      assert.equal(subscribeCalls.subscribe, 1)
      const state = await webPush.getBrowserPushSubscriptionState(VAPID_KEY)
      assert.equal(state.matchesVapidKey, false)
    } finally {
      cleanBrowser()
    }
  }

  // A subscription without an applicationServerKey is treated as incompatible.
  {
    const calls = { unsubscribe: 0, subscribe: 0 }
    const missingKeySubscription = fakeSubscription(null, 'https://push.example/missing', calls)
    const subscribeCalls = installBrowser({ subscription: missingKeySubscription }, () => {
      return fakeSubscription(matchingKey, 'https://push.example/replaced', calls)
    })
    try {
      const result = await webPush.subscribeBrowserPush(VAPID_KEY)
      assert.equal(result.endpoint, 'https://push.example/replaced')
      assert.equal(calls.unsubscribe, 1)
      assert.equal(subscribeCalls.subscribe, 1)
    } finally {
      cleanBrowser()
    }
  }

  // If unsubscribe resolves false, it is not safe to create a new subscription.
  {
    const calls = { unsubscribe: 0, subscribe: 0 }
    const notRemoved = {
      options: { applicationServerKey: oldKey },
      endpoint: 'https://push.example/not-removed',
      toJSON: () => payload('https://push.example/not-removed'),
      unsubscribe: async () => {
        calls.unsubscribe += 1
        return false
      },
    }
    const subscribeCalls = installBrowser({ subscription: notRemoved }, () => {
      calls.subscribe += 1
      return fakeSubscription(matchingKey, 'https://push.example/new', calls)
    })
    try {
      await assert.rejects(
        () => webPush.subscribeBrowserPush(VAPID_KEY),
        /旧 Push 订阅无法取消/,
      )
      assert.equal(calls.unsubscribe, 1)
      assert.equal(subscribeCalls.subscribe, 0)
    } finally {
      cleanBrowser()
    }
  }

  // If the old browser subscription cannot be removed, fail without creating a new one.
  {
    const calls = { unsubscribe: 0, subscribe: 0 }
    const broken = {
      options: { applicationServerKey: oldKey },
      endpoint: 'https://push.example/old',
      toJSON: () => payload('https://push.example/old'),
      unsubscribe: async () => {
        calls.unsubscribe += 1
        throw new Error('unsubscribe denied')
      },
    }
    const subscribeCalls = installBrowser({ subscription: broken }, () => {
      calls.subscribe += 1
      return fakeSubscription(matchingKey, 'https://push.example/new', calls)
    })
    try {
      await assert.rejects(
        () => webPush.subscribeBrowserPush(VAPID_KEY),
        /旧 Push 订阅无法取消/,
      )
      assert.equal(calls.unsubscribe, 1)
      assert.equal(subscribeCalls.subscribe, 0)
    } finally {
      cleanBrowser()
    }
  }

  // If subscribe fails, the old subscription was already removed and no enabled state is returned.
  {
    const calls = { unsubscribe: 0, subscribe: 0 }
    const oldSubscription = fakeSubscription(oldKey, 'https://push.example/old', calls)
    installBrowser({ subscription: oldSubscription }, async () => {
      calls.subscribe += 1
      throw new Error('permission denied')
    })
    try {
      await assert.rejects(() => webPush.subscribeBrowserPush(VAPID_KEY), /permission denied/)
      assert.equal(calls.unsubscribe, 1)
      assert.equal(calls.subscribe, 1)
    } finally {
      cleanBrowser()
    }
  }

  // If the browser returns a subscription with the wrong key, remove it and fail.
  {
    const calls = { unsubscribe: 0, subscribe: 0 }
    const oldSubscription = fakeSubscription(oldKey, 'https://push.example/old', calls)
    const wrongNew = fakeSubscription(oldKey, 'https://push.example/wrong-new', calls)
    installBrowser({ subscription: oldSubscription }, async () => {
      calls.subscribe += 1
      return wrongNew
    })
    try {
      await assert.rejects(() => webPush.subscribeBrowserPush(VAPID_KEY), /公钥无效/)
      assert.equal(calls.unsubscribe, 2)
      assert.equal(calls.subscribe, 1)
    } finally {
      cleanBrowser()
    }
  }

  // Server synchronization failure is surfaced and must not be treated as enabled by callers.
  {
    const subscription = payload('https://push.example/sync-failure')
    const failingFetcher = async () => ({
      ok: false,
      status: 500,
      text: async () => '{"error":"sync failed","code":"database_error"}',
    })
    await assert.rejects(
      () => pushApi.submitPushSubscription({ subscription, consentVersion: 'v1' }, 'access-token', { fetcher: failingFetcher }),
      error => error instanceof pushApi.PushApiError && error.status === 500,
    )
  }

  // The status client targets the current endpoint and surfaces server failures.
  {
    const calls = []
    const statusFetcher = async (url, init) => {
      calls.push({ url, init })
      return {
        ok: true,
        status: 200,
        json: async () => ({ configured: true, current: { present: true, enabled: true } }),
      }
    }
    const status = await pushApi.getPushSubscriptionStatus(
      'https://push.example/current',
      'access-token',
      { fetcher: statusFetcher },
    )
    assert.equal(status.current.present, true)
    assert.equal(status.current.enabled, true)
    assert.match(calls[0].url, /\/api\/push\/status\?endpoint=/)
    assert.equal(calls[0].init.headers.get('Authorization'), 'Bearer access-token')

    const failingStatus = async () => ({
      ok: false,
      status: 503,
      text: async () => '{"error":"database down","code":"database_error"}',
    })
    await assert.rejects(
      () => pushApi.getPushSubscriptionStatus('https://push.example/current', 'access-token', { fetcher: failingStatus }),
      error => error instanceof pushApi.PushApiError && error.status === 503,
    )
  }

  // The single-device test client sends only the current endpoint with auth.
  {
    const calls = []
    const testFetcher = async (url, init) => {
      calls.push({ url, init })
      return {
        ok: true,
        status: 201,
        json: async () => ({ ok: true, status: 201, invalid: false, retryable: false }),
      }
    }
    const result = await pushApi.sendTestPush(
      'https://push.example/current',
      'access-token',
      { fetcher: testFetcher },
    )
    assert.equal(result.ok, true)
    assert.equal(result.status, 201)
    assert.match(calls[0].url, /\/api\/push\/test$/)
    assert.equal(JSON.parse(calls[0].init.body).endpoint, 'https://push.example/current')
    assert.equal(calls[0].init.headers.get('Authorization'), 'Bearer access-token')

    const failed = async () => ({
      ok: false,
      status: 410,
      text: async () => '{"error":"expired","code":"expired"}',
    })
    await assert.rejects(
      () => pushApi.sendTestPush('https://push.example/current', 'access-token', { fetcher: failed }),
      error => error instanceof pushApi.PushApiError && error.status === 410,
    )
  }

  console.log('PASS Web Push resubscribes when the VAPID key changes and rejects failed resubscribe')
  console.log('ALL WEB PUSH SUBSCRIPTION TESTS PASSED')
} finally {
  cleanBrowser()
  rmSync(outDir, { recursive: true, force: true })
}
