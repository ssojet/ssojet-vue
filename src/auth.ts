import {
  type App,
  computed,
  getCurrentInstance,
  hasInjectionContext,
  type InjectionKey,
  inject,
  onBeforeUnmount,
  onMounted,
  provide,
  type Ref,
  readonly,
  type ShallowRef,
  shallowRef,
} from 'vue'
import { SSOJetVueError } from './errors.js'
import { fetchSession, isAbort } from './session.js'
import type {
  LoginOptions,
  LogoutOptions,
  SessionResponse,
  SSOJetAuth,
  SSOJetOptions,
  SSOJetUser,
} from './types.js'
import {
  buildUrl,
  checkLogoutMethod,
  currentPath,
  normalizeBaseUrl,
  pickLogoutMethod,
  postLogout,
  safeReturnTo,
} from './url.js'

const FOCUS_THROTTLE_MS = 5_000
/** setTimeout overflows past ~24.8 days; re-check at least daily anyway. */
const MAX_TIMER_MS = 24 * 60 * 60 * 1000

/** The injection key the plugin provides. Use `useAuth()` rather than this. */
export const SSOJET_KEY: InjectionKey<SSOJetAuth> = Symbol('ssojet')

/** What `createSSOJet()` returns: the auth state, installable with `app.use()`. */
export interface SSOJetPlugin extends SSOJetAuth {
  install: (app: App) => void
}

interface Controller {
  auth: SSOJetAuth
  /** First check and listeners. Browser only, idempotent. */
  start: () => void
  /** Removes listeners and timers; late answers are ignored. */
  stop: () => void
}

const inBrowser = () => typeof window !== 'undefined' && typeof document !== 'undefined'

function createController(options: SSOJetOptions): Controller {
  // A bad baseUrl is a programming error: fail loudly at setup rather than
  // navigate the window somewhere unexpected later.
  const baseUrl = normalizeBaseUrl(options.baseUrl)
  const logoutMethod = checkLogoutMethod(options.logoutMethod ?? 'get')

  const session: ShallowRef<SessionResponse | null> = shallowRef(null)
  const loading = shallowRef(true)
  const lastError: ShallowRef<SSOJetVueError | null> = shallowRef(null)

  let started = false
  let stopped = false
  let inflight: Promise<void> | null = null
  let firstCheck: Promise<void> | null = null
  let lastCheckAt = 0
  let expiryTimer: ReturnType<typeof setTimeout> | undefined

  const user = computed<SSOJetUser | null>(() => {
    const s = session.value
    return s?.isAuthenticated ? s.user : null
  })
  const isAuthenticated = computed(() => session.value?.isAuthenticated === true)

  function refresh(): Promise<void> {
    // During server-side rendering there is no browser cookie: do not ask.
    if (!inBrowser()) return Promise.resolve()
    if (inflight) return inflight
    lastCheckAt = Date.now()
    const impl = options.fetch ?? globalThis.fetch.bind(globalThis)
    const p = fetchSession(baseUrl, impl)
      .then((next) => {
        if (stopped) return
        session.value = next
        lastError.value = null
        loading.value = false
        scheduleExpiryCheck(next)
      })
      .catch((err: unknown) => {
        if (stopped || isAbort(err)) return
        const error =
          err instanceof SSOJetVueError
            ? err
            : new SSOJetVueError('network_error', 'Session check failed', { cause: err })
        // Keep what we last knew (no flicker on a transient failure); only the
        // first check falls back to signed out.
        if (session.value === null) session.value = { isAuthenticated: false, user: null }
        lastError.value = error
        loading.value = false
      })
      .finally(() => {
        inflight = null
      })
    inflight = p
    return p
  }

  function scheduleExpiryCheck(s: SessionResponse): void {
    clearTimeout(expiryTimer)
    if (!s.isAuthenticated || s.expiresAt === undefined) return
    const ms = Math.min(Math.max(s.expiresAt * 1000 - Date.now() + 1_000, 1_000), MAX_TIMER_MS)
    expiryTimer = setTimeout(() => void refresh(), ms)
  }

  const onFocus = () => {
    if (Date.now() - lastCheckAt >= FOCUS_THROTTLE_MS) void refresh()
  }
  const onVisibility = () => {
    if (document.visibilityState === 'visible') onFocus()
  }
  const onPageShow = (e: PageTransitionEvent) => {
    if (e.persisted) void refresh()
  }

  function start(): void {
    if (started || stopped || !inBrowser()) return
    started = true
    firstCheck = refresh()
    if (options.refetchOnWindowFocus !== false) {
      window.addEventListener('focus', onFocus)
      document.addEventListener('visibilitychange', onVisibility)
      window.addEventListener('pageshow', onPageShow)
    }
  }

  function stop(): void {
    if (stopped) return
    stopped = true
    clearTimeout(expiryTimer)
    if (inBrowser()) {
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pageshow', onPageShow)
    }
  }

  function navigate(url: string): void {
    if (options.onRedirect) options.onRedirect(url)
    else if (inBrowser()) window.location.assign(url) // nothing to navigate on a server
  }

  const auth: SSOJetAuth = {
    user,
    isAuthenticated,
    isLoading: computed(() => loading.value),
    error: computed(() => lastError.value),
    baseUrl,
    logoutMethod,
    refresh,
    whenReady() {
      start()
      return firstCheck ?? Promise.resolve()
    },
    login(opts: LoginOptions = {}) {
      navigate(
        buildUrl(baseUrl, '/auth/login', {
          ...opts.params,
          ...(opts.connectionId === undefined ? {} : { connection_id: opts.connectionId }),
          ...(opts.loginHint === undefined ? {} : { login_hint: opts.loginHint }),
          returnTo: safeReturnTo(opts.returnTo, currentPath()),
        }),
      )
    },
    logout(opts: LogoutOptions = {}) {
      // State is left as it is: the navigation ends the session and leaves the
      // page. Clearing the user here first would make <ProtectedRoute> or the
      // route guard see "signed out" and start a login that overrides this logout.
      const returnTo = safeReturnTo(opts.returnTo, '/')
      if (pickLogoutMethod(opts.method, logoutMethod) === 'get') {
        navigate(buildUrl(baseUrl, '/auth/logout', { returnTo }))
      } else postLogout(baseUrl, returnTo)
    },
  }
  return { auth, start, stop }
}

/**
 * Creates the SSOJet session state for an app. Install it with `app.use()`:
 *
 * ```ts
 * const ssojet = createSSOJet({ baseUrl: '/api' })
 * createApp(App).use(ssojet).mount('#app')
 * ```
 *
 * The session is checked once when installed in a browser, when the tab
 * regains focus, when the page is restored from the back/forward cache, and
 * when the session's tokens expire. Nothing runs during server-side rendering.
 */
export function createSSOJet(options: SSOJetOptions = {}): SSOJetPlugin {
  const { auth, start, stop } = createController(options)
  let installed = false
  return {
    ...auth,
    install(app: App) {
      app.provide(SSOJET_KEY, auth)
      app.config.globalProperties.$ssojet = readonly(auth) as unknown as SSOJetGlobal
      if (installed) return
      installed = true
      start()
      const unmountable = app as App & { onUnmount?: (fn: () => void) => void }
      if (typeof unmountable.onUnmount === 'function') {
        unmountable.onUnmount(stop) // Vue 3.5+
      } else {
        const unmount = app.unmount
        app.unmount = () => {
          stop()
          unmount.call(app)
        }
      }
    },
  }
}

/**
 * The component-scoped alternative to the plugin: provides SSOJet to this
 * component's descendants, checks the session once it is mounted, and stops
 * when it unmounts. Call it from a root component's `setup()`.
 */
export function provideSSOJet(options: SSOJetOptions = {}): SSOJetAuth {
  if (!getCurrentInstance()) {
    throw new SSOJetVueError(
      'missing_provider',
      'provideSSOJet() must be called inside a component setup()',
    )
  }
  const { auth, start, stop } = createController(options)
  provide(SSOJET_KEY, auth)
  onMounted(start)
  onBeforeUnmount(stop)
  return auth
}

/** Everything about the current session, as refs, plus `login`, `logout` and `refresh`. */
export function useAuth(): SSOJetAuth {
  const auth = hasInjectionContext() ? inject(SSOJET_KEY, null) : null
  if (!auth) {
    throw new SSOJetVueError(
      'missing_provider',
      'useAuth() must be used inside setup() of an app that installed createSSOJet()',
    )
  }
  return auth
}

/** The signed-in user, or null, as a ref. */
export function useUser(): Readonly<Ref<SSOJetUser | null>> {
  return useAuth().user
}

/**
 * `this.$ssojet` in the Options API and `$ssojet` in templates: the same state
 * as `useAuth()`, with the refs unwrapped (`$ssojet.user?.name`).
 */
export interface SSOJetGlobal {
  readonly user: SSOJetUser | null
  readonly isAuthenticated: boolean
  readonly isLoading: boolean
  readonly error: SSOJetVueError | null
  readonly login: SSOJetAuth['login']
  readonly logout: SSOJetAuth['logout']
  readonly refresh: SSOJetAuth['refresh']
  readonly whenReady: SSOJetAuth['whenReady']
  readonly baseUrl: string
}

declare module 'vue' {
  interface ComponentCustomProperties {
    $ssojet: SSOJetGlobal
  }
}
