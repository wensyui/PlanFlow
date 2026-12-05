const CACHE = 'planflow-static-v2'
const CORE = ['/', '/manifest.webmanifest', '/icon.svg', '/icon-192.png', '/icon-512.png', '/apple-touch-icon.png']

async function cacheBuildAssets(cache) {
  try {
    const response = await fetch('/')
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

  event.respondWith(fetch(event.request).then(response => {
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
