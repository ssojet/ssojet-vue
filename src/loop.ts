/** sessionStorage key: when `<ProtectedRoute>` or the route guard last sent the browser to login. */
export const AUTO_LOGIN_KEY = 'ssojet:auto-login-at'
/** A second automatic redirect within this window means login is not sticking. */
export const LOOP_WINDOW_MS = 30_000

function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null
  } catch {
    // Storage can throw (privacy modes, sandboxed iframes). Callers then fall
    // back to their own per-instance flag, which still stops a render loop.
    return null
  }
}

/**
 * True when an automatic login redirect happened less than 30 seconds ago:
 * the browser came back signed out, so login is not sticking (the session
 * cookie is refused). Show a message rather than a blank page.
 */
export function isLoginLoopDetected(): boolean {
  const last = Number(storage()?.getItem(AUTO_LOGIN_KEY) ?? 0)
  return last > 0 && Date.now() - last < LOOP_WINDOW_MS
}

/** Records an automatic login redirect, starting the loop window. */
export function markAutoLogin(): void {
  storage()?.setItem(AUTO_LOGIN_KEY, String(Date.now()))
}

/** Login stuck: forget the last automatic redirect. */
export function clearAutoLogin(): void {
  storage()?.removeItem(AUTO_LOGIN_KEY)
}
