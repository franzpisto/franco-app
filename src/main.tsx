import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './styles.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// keep a copy of the app on the phone so it opens without a connection
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => {}) })
}

// a new version online: when you come back to the app, it reloads into it
// (an open tab or a PWA left in the background otherwise keeps the old one)
if (import.meta.env.PROD) {
  const mine = (document.querySelector('script[type="module"][src*="/assets/"]') as HTMLScriptElement | null)?.src
  let last = 0
  const check = async () => {
    if (document.visibilityState !== 'visible' || !navigator.onLine || !mine || Date.now() - last < 60_000) return
    last = Date.now()
    try {
      const html = await (await fetch('/index.html', { cache: 'no-store' })).text()  // not '/': the service worker keeps that one
      const src = html.match(/<script[^>]+type="module"[^>]+src="([^"]+)"/)?.[1]
      // don't interrupt typing in a sheet
      if (src && !mine.endsWith(src) && !document.querySelector('dialog[open]')) {
        // the service worker opens the app from its copy: give it the new page first
        // (whatever version of the cache sw.js uses, so the names can't drift apart)
        try {
          for (const k of await caches.keys()) {
            if (k.startsWith('franco-shell-')) await (await caches.open(k)).put('/', new Response(html, { headers: { 'content-type': 'text/html' } }))
          }
        } catch { /* no Cache Storage */ }
        location.reload()
      }
    } catch { /* offline or slow: next time */ }
  }
  document.addEventListener('visibilitychange', check)
  addEventListener('focus', check)
  // also a few seconds after opening, once the screen is up
  setTimeout(check, 4000)
}
