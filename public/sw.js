const CACHE = 'planflow-static-v2'
const CORE = ['/', '/manifest.webmanifest', '/icon.svg', '/icon-192.png', '/icon-512.png', '/apple-touch-icon.png', '/sketch-cat.webp', '/sketch-icons.webp', '/sketch-paper.svg', '/sketch-edge.svg', '/sketch-rule.svg', '/sketch-date.svg', '/sketch-days.webp', '/sketch-avatar.webp', '/sketch-plant.webp']

async function cacheBuildAssets(cache) {
  try {
    const response = await fetch('/', { cache: 'no-cache' })
    if (!response.ok) return
    const html = await response.text()
    const urls = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(match => match[1])
    await Promise.all(urls.map(url => cache.add(url).catch(() => undefined)))
  } catch {
    // The first offline load still works for the shell; assets are cached on
    // the next successful online load if this fails.
  }
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE)
    await Promise.all(CORE.map(url => cache.add(url).catch(() => undefined)))
    await cacheBuildAssets(cache)
  })())
})

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key)))))
  self.clients.claim()
})

self.addEventListener('message', event => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting()
})

function pushTargetFromData(data) {
  if (!data || typeof data !== 'object') return null
  if (data.page === 'schedule' || data.page === 'today' || data.page === 'checkin' || data.page === 'important-days') return { page: data.page }
  if (typeof data.projectId !== 'string' || typeof data.stageId !== 'string' || typeof data.taskId !== 'string') return null
  return { projectId: data.projectId, stageId: data.stageId, taskId: data.taskId }
}

function pushTargetUrl(target) {
  const url = new URL('/?push=1', self.location.origin)
  if (target?.page) return new URL('/#' + target.page, self.location.origin).toString()
  if (target) {
    url.searchParams.set('pushProject', target.projectId)
    url.searchParams.set('pushStage', target.stageId)
    url.searchParams.set('pushTask', target.taskId)
    url.hash = 'projects'
  }
  return url.toString()
}

self.addEventListener('push', event => {
  let payload = {}
  try {
    payload = event.data ? event.data.json() : {}
  } catch {
    payload = { body: event.data ? event.data.text() : '' }
  }
  const target = pushTargetFromData(payload.data)
  const title = typeof payload.title === 'string' && payload.title.trim() ? payload.title : 'PlanFlow 提醒'
  const body = typeof payload.body === 'string' && payload.body.trim() ? payload.body : '你有一条任务提醒'
  const tag = typeof payload.tag === 'string' && payload.tag.trim() ? payload.tag : 'planflow-task'
  event.waitUntil(self.registration.showNotification(title, {
    body,
    tag,
    data: { ...(target || {}), reminderKey: payload.reminderKey || '' },
    icon: '/icon-192.png',
    badge: '/icon-192.png',
  }))
})

self.addEventListener('notificationclick', event => {
  event.notification.close()
  const target = pushTargetFromData(event.notification.data)
  const url = pushTargetUrl(target)
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    for (const client of clients) {
      if (new URL(client.url).origin !== self.location.origin) continue
      await client.focus()
      if (target?.page) client.postMessage({ type: 'PLANFLOW_OPEN_PAGE', page: target.page })
      else if (target) client.postMessage({ type: 'PLANFLOW_OPEN_TASK', ...target })
      return
    }
    if (self.clients.openWindow) await self.clients.openWindow(url)
  })())
})

self.addEventListener('pushsubscriptionchange', event => {
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    for (const client of clients) client.postMessage({ type: 'PLANFLOW_PUSH_RESUBSCRIBE' })
  })())
})

async function matchCached(request) {
  const cache = await caches.open(CACHE)
  return (await cache.match(request, { ignoreVary: true, ignoreSearch: true }))
    || (await cache.match(new URL(request.url).pathname, { ignoreVary: true, ignoreSearch: true }))
}

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return
  const url = new URL(event.request.url)
  if (url.origin !== self.location.origin) return
  const isNavigation = event.request.mode === 'navigate'
  const isAsset = url.pathname.startsWith('/assets/')

  if (isAsset) {
    event.respondWith(matchCached(event.request).then(cached => cached || fetch(event.request).then(response => {
      if (response.ok) {
        const copy = response.clone()
        void caches.open(CACHE).then(cache => cache.put(event.request, copy))
      }
      return response
    }).catch(() => new Response('Asset unavailable offline', { status: 504, headers: { 'content-type': 'text/plain' } }))))
    return
  }

  event.respondWith(fetch(event.request, isNavigation ? { cache: 'no-cache' } : undefined).then(response => {
    if (response.ok) {
      const copy = response.clone()
      void caches.open(CACHE).then(cache => cache.put(event.request, copy))
    }
    return response
  }).catch(async () => {
    const cached = await matchCached(event.request)
    if (cached) return cached
    if (isNavigation) {
      const shell = await matchCached(new Request('/'))
      if (shell) return shell
    }
    return new Response('', { status: 504 })
  }))
})
