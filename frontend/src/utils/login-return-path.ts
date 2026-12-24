const storageKey = 'workflow:request-login-return'
let pendingPath: string | null = null

export function safeRequestReturnPath(path: string, origin: string): string | null {
  if (!path.startsWith('/') || path.startsWith('//')) return null
  try {
    const url = new URL(path, origin)
    if (url.origin !== origin) return null
    const match = /^\/(?:requests|my-requests)\/([^/]+)\/?$/.exec(url.pathname)
    if (!match || match[1] === 'new') return null
    return `${url.pathname}${url.search}`
  } catch { return null }
}

export function rememberRequestReturnPath(): void {
  const path = safeRequestReturnPath(`${window.location.pathname}${window.location.search}`, window.location.origin)
  if (!path) return
  pendingPath = path
  try { window.sessionStorage.setItem(storageKey, path) } catch { /* Storage can be disabled. */ }
}

export function clearRequestReturnPath(): void {
  pendingPath = null
  try { window.sessionStorage.removeItem(storageKey) } catch { /* Storage can be disabled. */ }
}

export function consumeRequestReturnPath(): string | null {
  let path = pendingPath
  try { path = window.sessionStorage.getItem(storageKey) ?? path } catch { /* Use the in-memory fallback. */ }
  clearRequestReturnPath()
  return path ? safeRequestReturnPath(path, window.location.origin) : null
}
