import type { Ref } from 'vue'
import type { SSOJetVueError } from './errors.js'
import type { LogoutMethod } from './url.js'

/** The signed-in user, as returned by `GET /auth/session`. */
export interface SSOJetUser {
  /** Stable user identifier (the ID token's `sub`). */
  sub: string
  email?: string
  name?: string
  /** Every other claim about the user from the ID token. Never a token. */
  claims: Record<string, unknown>
}

/** Body of `GET /auth/session`. The same in every SSOJet backend adapter. */
export type SessionResponse =
  | { isAuthenticated: true; user: SSOJetUser; expiresAt?: number }
  | { isAuthenticated: false; user: null }

/** Options for `login()`. */
export interface LoginOptions {
  /** Same-origin path to land on after login, e.g. `/dashboard`. Defaults to the current page. */
  returnTo?: string
  /** Send the user straight to one customer's identity provider. */
  connectionId?: string
  /** Route by email domain to the right customer's identity provider. */
  loginHint?: string
  /** Extra query parameters for `/auth/login`. The backend decides which it forwards. */
  params?: Record<string, string>
}

/** Options for `logout()`. */
export interface LogoutOptions {
  /** Same-origin path to land on after logout. Defaults to `/`. */
  returnTo?: string
  /** Overrides the `logoutMethod` option for this call. */
  method?: LogoutMethod
}

/** Options for `createSSOJet()` and `provideSSOJet()`. */
export interface SSOJetOptions {
  /**
   * Where the backend running an SSOJet adapter (e.g. `@ssojet/hono`) lives.
   * `""` (default) for the same origin, a path prefix such as `/api`, or an
   * absolute URL such as `https://api.example.com`.
   */
  baseUrl?: string
  /** Re-check the session when the window regains focus. Default `true`. */
  refetchOnWindowFocus?: boolean
  /**
   * How to send the browser to login/logout. Defaults to
   * `window.location.assign`. Override for tests or a custom navigation.
   * Not used by a `'post'` logout, which submits a form instead.
   */
  onRedirect?: (url: string) => void
  /**
   * How `logout()` and `<SignOutButton>` reach `/auth/logout`. Default
   * `'get'`, which works with every backend adapter. `'post'` is safe against
   * cross-site logout and needs a backend adapter that accepts
   * `POST /auth/logout`. The default becomes `'post'` in the next major version.
   */
  logoutMethod?: LogoutMethod
  /** The `fetch` to use. Defaults to the global `fetch`. */
  fetch?: typeof fetch
}

/** What `useAuth()` returns, and what `createSSOJet()` creates. */
export interface SSOJetAuth {
  /** The signed-in user, or null. */
  readonly user: Readonly<Ref<SSOJetUser | null>>
  /** True once the backend confirms a session. */
  readonly isAuthenticated: Readonly<Ref<boolean>>
  /** True only until the first session check finishes. */
  readonly isLoading: Readonly<Ref<boolean>>
  /** The last session-check error, or null. */
  readonly error: Readonly<Ref<SSOJetVueError | null>>
  /** Navigate the browser to the backend's login route. */
  login: (options?: LoginOptions) => void
  /**
   * Send the browser to the backend's logout route: a navigation, or with
   * `logoutMethod: 'post'` a form submission.
   */
  logout: (options?: LogoutOptions) => void
  /** Ask the backend again who is signed in. Concurrent calls share one request. */
  refresh: () => Promise<void>
  /**
   * Resolves once the first session check is done. Resolves at once where no
   * check runs (server-side rendering). Route guards wait on this.
   */
  whenReady: () => Promise<void>
  /** The validated backend base URL. */
  readonly baseUrl: string
  /** The `logoutMethod` option. Absent means `'get'`. */
  readonly logoutMethod?: LogoutMethod
}
