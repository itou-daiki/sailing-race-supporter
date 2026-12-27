// No access to browser storage in some managed or private windows.
const transient = new Map<string, string | null>()

export const deviceStorage = {
  getItem(key: string) {
    if (transient.has(key)) return transient.get(key) ?? null
    try { return window.localStorage.getItem(key) } catch { return null }
  },
  setItem(key: string, value: string) {
    try { window.localStorage.setItem(key, value); transient.delete(key) }
    catch { transient.set(key, value) }
  },
  removeItem(key: string) {
    try { window.localStorage.removeItem(key); transient.delete(key) }
    catch { transient.set(key, null) }
  },
}
