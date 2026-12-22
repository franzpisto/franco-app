// franco service worker: keeps the app itself on the phone so it opens offline.
// Data is not handled here (the app keeps its own copy of what it last loaded).
const SHELL = 'franco-shell-v4'

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const cache = await caches.open(SHELL)
    const res = await fetch('/', { cache: 'no-store' })
    const html = await res.clone().text()
    await cache.put('/', res)
    // the scripts and styles the page uses right now
    const assets = [...new Set(html.match(/\/assets\/[^"' )]+/g) ?? [])]
    await Promise.all(['/manifest.webmanifest', '/icon-192.png', '/apple-touch-icon.png', ...assets]
      .map(u => cache.add(u).catch(() => {})))
  })())
  self.skipWaiting()
})

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('franco-shell-') && k !== SHELL) await caches.delete(k)
    await self.clients.claim()
  })())
})

const timeout = ms => new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))

self.addEventListener('fetch', e => {
  const req = e.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== location.origin) return

  // the page: the copy on the phone at once, like a native app; the newest is fetched
  // behind it for next time (the app reloads into a new version when it finds one).
  // No copy yet: the network, with the 4 s fallback.
  if (req.mode === 'navigate') {
    e.respondWith((async () => {
      const cache = await caches.open(SHELL)
      const kept = await cache.match('/', { ignoreVary: true })
      const fresh = fetch(req).then(res => { if (res.ok) cache.put('/', res.clone()); return res })
      if (kept) { e.waitUntil(fresh.catch(() => {})); return kept }
      try {
        return await Promise.race([fresh, timeout(4000)])
      } catch {
        return Response.error()
      }
    })())
    return
  }

  // scripts, styles, icons: file names change with every version, so a kept copy is always right
  e.respondWith((async () => {
    const cache = await caches.open(SHELL)
    const hit = await cache.match(url.pathname, { ignoreVary: true, ignoreSearch: true })
    if (hit) return hit
    const res = await fetch(req)
    if (res.ok && (url.pathname.startsWith('/assets/') || /\.(png|svg|webmanifest)$/.test(url.pathname))) cache.put(url.pathname, res.clone())
    return res
  })())
})

// push: the server sends {title, body, url}
self.addEventListener('push', e => {
  let d = {}
  try { d = e.data ? e.data.json() : {} } catch { d = { body: e.data ? e.data.text() : '' } }
  e.waitUntil(self.registration.showNotification(d.title || 'franco', {
    body: d.body || '', icon: '/icon-192.png', badge: '/icon-192.png', data: { url: d.url || '/' },
  }))
})

self.addEventListener('notificationclick', e => {
  e.notification.close()
  const url = (e.notification.data && e.notification.data.url) || '/'
  e.waitUntil((async () => {
    const all = await clients.matchAll({ type: 'window', includeUncontrolled: true })
    for (const c of all) if ('focus' in c) return c.focus()
    return clients.openWindow(url)
  })())
})
