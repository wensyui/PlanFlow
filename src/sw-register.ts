const UPDATE_EVENT = 'planflow:sw-update'

function announceUpdate() {
  window.dispatchEvent(new Event(UPDATE_EVENT))
}

export function registerServiceWorker() {
  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    window.addEventListener('load', () => {
      void navigator.serviceWorker.register('/sw.js').then(registration => {
        if (registration.waiting) announceUpdate()
        // A standalone window can stay open across multiple releases.
        let lastCheck = Date.now()
        const checkRelease = () => {
          if (document.hidden || !navigator.onLine || Date.now() - lastCheck < 60_000) return
          lastCheck = Date.now()
          if (registration.waiting) announceUpdate()
          else void registration.update().catch(() => undefined)
        }
        document.addEventListener('visibilitychange', checkRelease)
        window.addEventListener('online', checkRelease)
        window.setInterval(checkRelease, 15 * 60_000)
        registration.addEventListener('updatefound', () => {
          const installing = registration.installing
          if (!installing) return
          installing.addEventListener('statechange', () => {
            if (installing.state === 'installed' && navigator.serviceWorker.controller) announceUpdate()
          })
        })
      }).catch(() => undefined)
    })
  }
}

export async function applyServiceWorkerUpdate() {
  if (!('serviceWorker' in navigator)) return
  const registration = await navigator.serviceWorker.getRegistration()
  if (!registration?.waiting) {
    window.location.reload()
    return
  }
  navigator.serviceWorker.addEventListener('controllerchange', () => window.location.reload(), { once: true })
  registration.waiting.postMessage({ type: 'SKIP_WAITING' })
}
