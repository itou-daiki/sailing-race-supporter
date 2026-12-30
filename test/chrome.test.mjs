/* global document, DOMParser */
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'

// Run the actual pre-paint script in a fresh document, before React mounts a button.
function mountTheme(stored, denied = false) {
  const frame = document.createElement('iframe')
  document.body.append(frame)
  const win = frame.contentWindow
  const media = Object.assign(new win.EventTarget(), { matches: true })
  win.matchMedia = () => media
  const save = vi.fn()
  Object.defineProperty(win, 'localStorage', { get() {
    if (denied) throw new win.DOMException('blocked', 'SecurityError')
    return { getItem: () => stored, setItem: save }
  } })
  win.eval(readFileSync('public/dit-theme.js', 'utf8'))
  const button = win.document.createElement('button')
  button.dataset.ditThemeToggle = ''
  win.document.body.append(button)
  return { win, button, save, media, root: win.document.documentElement }
}

describe('Dit-Lab appearance', () => {
  it('respects saved light, toggles once and follows another tab', async () => {
    const { win, button, save, root } = mountTheme('light')
    await Promise.resolve()
    expect(root.dataset.theme).toBe('light')
    expect(button.getAttribute('aria-pressed')).toBe('false')
    button.click()
    expect(save).toHaveBeenCalledExactlyOnceWith('dit-lab-theme', 'dark')
    expect(button.getAttribute('aria-pressed')).toBe('true')
    win.dispatchEvent(new win.StorageEvent('storage', { key: 'dit-lab-theme', newValue: 'light' }))
    expect(root.dataset.theme).toBe('light')
    expect(button.getAttribute('aria-pressed')).toBe('false')
    win.frameElement.remove()
  })

  it('follows the OS until a manual choice even when storage is blocked', async () => {
    const { win, button, media, root } = mountTheme(null, true)
    await Promise.resolve()
    expect(button.getAttribute('aria-pressed')).toBe('true')
    media.matches = false
    media.dispatchEvent(new win.Event('change'))
    expect(root.dataset.theme).toBe('light')
    button.click()
    media.dispatchEvent(new win.Event('change'))
    expect(root.dataset.theme).toBe('dark')
    win.frameElement.remove()
  })
})

it('loads the theme before styles and includes shared controls in the offline shell', async () => {
  const html = readFileSync('index.html', 'utf8')
  const head = new DOMParser().parseFromString(html, 'text/html').head
  expect(head.querySelector('script,link[rel="stylesheet"]').getAttribute('src')).toBe('/dit-theme.js')
  expect(head.querySelector('link[rel="stylesheet"]').getAttribute('href')).toBe('/dit-chrome.css')

  const handlers = new Map()
  const cache = { put: vi.fn(), addAll: vi.fn() }
  const worker = {
    location: new URL('https://fixture.invalid/sw.js?v=test'),
    addEventListener: (type, listener) => handlers.set(type, listener),
    skipWaiting: vi.fn(),
  }
  const load = new Function('self', 'caches', 'fetch', readFileSync('public/sw.js', 'utf8'))
  load(worker, { open: () => cache }, async () => new Response(html))
  const waitUntil = vi.fn()
  handlers.get('install')({ waitUntil })
  await waitUntil.mock.calls[0][0]
  expect(cache.addAll).toHaveBeenCalledWith(expect.arrayContaining(['/dit-theme.js', '/dit-chrome.css', '/dit-lab.svg']))
})
