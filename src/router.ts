// vue-router is an optional peer: this file only uses its shapes, never imports
// it, so the package works in apps without a router.
import { SSOJetVueError } from './errors.js'
import { clearAutoLogin, isLoginLoopDetected, markAutoLogin } from './loop.js'
import type { LoginOptions, SSOJetAuth } from './types.js'
import { safeReturnTo } from './url.js'

/** The parts of a vue-router route location the guard reads. */
export interface GuardRoute {
  fullPath: string
  meta: Record<PropertyKey, unknown>
}

export interface AuthGuardOptions {
  /**
   * Which navigations need a signed-in user. Default: every navigation the
   * guard sees, which suits `beforeEnter`. With `router.beforeEach`, pass e.g.
   * `(to) => to.meta.requiresAuth === true`.
   */
  requiresAuth?: (to: GuardRoute) => boolean
  /**
   * Where to send the user when the guard cannot send them to login: the
   * session check failed, or login is not sticking. Must be a route anyone
   * can open. Default `/`.
   */
  fallbackUrl?: string
  /** Passed to `login()`. `returnTo` defaults to the page the user asked for. */
  loginOptions?: LoginOptions
  /**
   * The router, to build `returnTo` from the full URL (`router.resolve(to).href`).
   * Pass it when the router has a base path (`createWebHistory('/app/')`) or uses
   * hash history; without it `returnTo` is `to.fullPath`.
   */
  router?: { resolve: (to: string) => { href: string } }
}

/** A vue-router navigation guard: `true` to continue, `false` or a path to stop. */
export type AuthGuard = (to: GuardRoute) => Promise<boolean | string>

/**
 * A vue-router navigation guard: lets signed-in users through and sends
 * everyone else to login, then back to the page they asked for. It waits for
 * the first session check.
 *
 * It never sends the user to login after a failed session check (the backend
 * is down or misconfigured: it would not help), nor twice within 30 seconds
 * (the session cookie is being refused: it would loop). In both cases the
 * navigation goes to `fallbackUrl`, where the app can explain using `error`
 * and `isLoginLoopDetected()`. During server-side rendering it stops the
 * navigation; the browser decides.
 *
 * ```ts
 * { path: '/dashboard', component: Dashboard, beforeEnter: createAuthGuard(ssojet) }
 * router.beforeEach(createAuthGuard(ssojet, { requiresAuth: (to) => to.meta.requiresAuth === true }))
 * ```
 */
export function createAuthGuard(auth: SSOJetAuth, options: AuthGuardOptions = {}): AuthGuard {
  if (!auth || typeof auth.whenReady !== 'function') {
    throw new SSOJetVueError(
      'missing_provider',
      'createAuthGuard() needs the object createSSOJet() returned',
    )
  }
  const fallback = safeReturnTo(options.fallbackUrl, '/')

  return async (to) => {
    if (options.requiresAuth && !options.requiresAuth(to)) return true
    if (typeof window === 'undefined') return false

    await auth.whenReady()
    if (auth.isAuthenticated.value) {
      clearAutoLogin()
      return true
    }

    // Never send a page to itself: a guarded fallback would loop.
    const toFallback = () => (pathOf(to.fullPath) === pathOf(fallback) ? false : fallback)
    if (auth.error.value) return toFallback()
    if (isLoginLoopDetected()) return toFallback()

    markAutoLogin()
    const target = options.router
      ? pathFromHref(options.router.resolve(to.fullPath).href, to.fullPath)
      : to.fullPath
    auth.login({ ...options.loginOptions, returnTo: options.loginOptions?.returnTo ?? target })
    return false
  }
}

/**
 * A router href as a same-origin absolute path. Hash history gives `#/page`,
 * which is resolved against the current URL; anything off-origin is refused.
 */
function pathFromHref(href: string, otherwise: string): string {
  try {
    const url = new URL(href, window.location.href)
    if (url.origin === window.location.origin) return `${url.pathname}${url.search}${url.hash}`
  } catch {
    // Not a URL: fall through.
  }
  return otherwise
}

function pathOf(url: string): string {
  return url.split(/[?#]/)[0] || '/'
}
