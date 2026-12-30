import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import 'maplibre-gl/dist/maplibre-gl.css'
import App from './App'
import './dit-foundation.css'
import './styles.css'
import './raceWorkspace.css'
import './workspaceTheme.css'

function updateBrowserColor() {
  const dark = document.documentElement.dataset.theme === 'dark'
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#101b2b' : '#ffffff')
}
updateBrowserColor()
window.addEventListener('dit-theme-change', updateBrowserColor)

window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault()
  const reloadKey = 'srs-preload-recovery-at'
  try {
    const previousReload = Number(sessionStorage.getItem(reloadKey) ?? 0)
    if (Date.now() - previousReload < 15_000) return
    sessionStorage.setItem(reloadKey, String(Date.now()))
  } catch { return } // Don't loop if the reload marker can't be saved.
  window.location.reload()
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register(`/sw.js?v=${encodeURIComponent(import.meta.env.VITE_BUILD_ID)}`, {
      updateViaCache: 'none',
    }).then((registration) => registration?.update()).catch(() => {
      console.warn('このブラウザではオフライン用の更新ができません。')
    })
  })
}
