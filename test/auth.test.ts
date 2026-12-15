import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type App, createApp, defineComponent, h, nextTick } from 'vue'
import { createSSOJet, provideSSOJet, SSOJET_KEY, useAuth, useUser } from '../src/auth.js'
import { SSOJetVueError } from '../src/errors.js'
import {
  deferred,
  flush,
  jsonResponse,
  mockFetch,
  SIGNED_IN,
  SIGNED_OUT,
  USER,
  withSetup,
} from './helpers.js'

beforeEach(() => {
  window.history.replaceState(null, '', '/current/page?tab=1#top')
})
afterEach(() => {
  vi.useRealTimers()
})

async function ready(fetch: ReturnType<typeof mockFetch>, options = {}) {
  const ctx = withSetup(() => useAuth(), { fetch, ...options })
  await ctx.result.whenReady()
  await nextTick()
  return ctx
}

describe('createSSOJet: session check', () => {
  it('starts loading, then exposes the signed-in user', async () => {
    const fetch = mockFetch(jsonResponse(SIGNED_IN))
    const { result } = withSetup(() => useAuth(), { fetch })
    expect(result.isLoading.value).toBe(true)
    expect(result.user.value).toBeNull()
    expect(result.isAuthenticated.value).toBe(false)
    await result.whenReady()
    expect(result.isLoading.value).toBe(false)
    expect(result.isAuthenticated.value).toBe(true)
    expect(result.user.value).toEqual(USER)
    expect(result.error.value).toBeNull()
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('does not fetch until installed, and fetches once however often whenReady() is called', async () => {
    const fetch = mockFetch(jsonResponse(SIGNED_IN))
    const ssojet = createSSOJet({ fetch })
    await flush()
    expect(fetch).not.toHaveBeenCalled()
    const a = ssojet.whenReady()
    const b = ssojet.whenReady()
    expect(a).toBe(b)
    const app = createApp({ render: () => null })
    app.use(ssojet)
    await a
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(ssojet.isAuthenticated.value).toBe(true)
  })

  it('exposes signed out', async () => {
    const { result } = await ready(mockFetch(jsonResponse(SIGNED_OUT)))
    expect(result.isAuthenticated.value).toBe(false)
    expect(result.user.value).toBeNull()
    expect(result.error.value).toBeNull()
  })

  it.each([401, 403])('treats %i as signed out, not an error', async (status) => {
    const { result } = await ready(mockFetch(jsonResponse({}, status)))
    expect(result.isAuthenticated.value).toBe(false)
    expect(result.error.value).toBeNull()
  })

  it.each([
    ['network error', () => mockFetch(new TypeError('Failed to fetch')), 'network_error'],
    ['500', () => mockFetch(jsonResponse({}, 500)), 'http_error'],
    ['malformed JSON', () => mockFetch(new Response('not json')), 'invalid_response'],
    ['wrong shape', () => mockFetch(jsonResponse({ ok: true })), 'invalid_response'],
  ])('on %s: signed out with a typed error, no console noise', async (_l, make, code) => {
    const spy = vi.spyOn(console, 'error')
    const warn = vi.spyOn(console, 'warn')
    const { result } = await ready(make())
    expect(result.isLoading.value).toBe(false)
    expect(result.isAuthenticated.value).toBe(false)
    expect(result.error.value).toBeInstanceOf(SSOJetVueError)
    expect(result.error.value?.code).toBe(code)
    expect(spy).not.toHaveBeenCalled()
    expect(warn).not.toHaveBeenCalled()
  })

  it('reports a body that cannot be read as invalid_response', async () => {
    const fetch = vi.fn(async () => ({
      status: 200,
      ok: true,
      json: async () => {
        throw 'boom'
      },
    })) as unknown as ReturnType<typeof mockFetch>
    const { result } = await ready(fetch)
    expect(result.error.value?.code).toBe('invalid_response')
  })

  it('wraps an unexpected failure as network_error, keeping the cause', async () => {
    const odd = new RangeError('odd response object')
    const fetch = vi.fn(async () => ({
      get status(): number {
        throw odd
      },
    })) as unknown as ReturnType<typeof mockFetch>
    const { result } = await ready(fetch)
    expect(result.error.value?.code).toBe('network_error')
    expect(result.error.value?.cause).toBe(odd)
  })

  it('ignores an aborted request', async () => {
    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' })
    const { result } = await ready(mockFetch(abort))
    expect(result.isLoading.value).toBe(true)
    expect(result.error.value).toBeNull()
  })

  it('uses the baseUrl', async () => {
    const fetch = mockFetch(jsonResponse(SIGNED_OUT))
    const { result } = await ready(fetch, { baseUrl: 'https://api.example.com/' })
    expect(fetch.mock.calls[0]![0]).toBe('https://api.example.com/auth/session')
    expect(fetch.mock.calls[0]![1]).toMatchObject({ credentials: 'include', cache: 'no-store' })
    expect(result.baseUrl).toBe('https://api.example.com')
  })

  it('uses the global fetch when none is given', async () => {
    const global = vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse(SIGNED_IN))
    const { result } = withSetup(() => useAuth())
    await result.whenReady()
    expect(global).toHaveBeenCalledWith(
      '/auth/session',
      expect.objectContaining({ credentials: 'include' }),
    )
    expect(result.isAuthenticated.value).toBe(true)
  })

  it('refuses an unsafe baseUrl when created', () => {
    expect(() => createSSOJet({ baseUrl: 'javascript:alert(1)' })).toThrow(/http: or https:/)
    try {
      createSSOJet({ baseUrl: '//evil.example' })
      expect.unreachable()
    } catch (e) {
      expect((e as SSOJetVueError).code).toBe('invalid_config')
    }
  })

  it('error and user are plain values, not reactive proxies', async () => {
    const { result } = await ready(mockFetch(jsonResponse({}, 500)))
    const err = result.error.value!
    expect(err).toBeInstanceOf(SSOJetVueError)
    expect(err.status).toBe(500)
    expect(Object.isFrozen(err)).toBe(false)
    expect((err as unknown as { __v_isReadonly?: boolean }).__v_isReadonly).toBeUndefined()
  })
})

describe('refresh', () => {
  it('refresh() re-checks and updates the user', async () => {
    const fetch = mockFetch(jsonResponse(SIGNED_OUT), jsonResponse(SIGNED_IN))
    const { result } = await ready(fetch)
    expect(result.isAuthenticated.value).toBe(false)
    await result.refresh()
    expect(result.isAuthenticated.value).toBe(true)
    expect(result.user.value).toEqual(USER)
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('a later success clears the previous error', async () => {
    const fetch = mockFetch(jsonResponse({}, 500), jsonResponse(SIGNED_IN))
    const { result } = await ready(fetch)
    expect(result.error.value?.code).toBe('http_error')
    await result.refresh()
    expect(result.error.value).toBeNull()
    expect(result.isAuthenticated.value).toBe(true)
  })

  it('keeps the user (no flicker) when a later check fails', async () => {
    const fetch = mockFetch(jsonResponse(SIGNED_IN), new TypeError('offline'))
    const { result } = await ready(fetch)
    await result.refresh()
    expect(result.isAuthenticated.value).toBe(true)
    expect(result.user.value).toEqual(USER)
    expect(result.error.value?.code).toBe('network_error')
  })

  it('does not show a loading state during a refresh', async () => {
    const slow = deferred<Response>()
    const fetch = mockFetch(jsonResponse(SIGNED_IN), () => slow.promise)
    const { result } = await ready(fetch)
    const p = result.refresh()
    expect(result.isLoading.value).toBe(false)
    expect(result.isAuthenticated.value).toBe(true)
    slow.resolve(jsonResponse(SIGNED_IN))
    await p
  })

  it('shares one request between concurrent refresh() calls', async () => {
    const slow = deferred<Response>()
    const fetch = mockFetch(jsonResponse(SIGNED_IN), () => slow.promise)
    const { result } = await ready(fetch)
    const a = result.refresh()
    const b = result.refresh()
    expect(a).toBe(b)
    slow.resolve(jsonResponse(SIGNED_IN))
    await Promise.all([a, b])
    expect(fetch).toHaveBeenCalledTimes(2)
    // A new call after it settled is a new request.
    await result.refresh()
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it('re-checks on window focus, throttled', async () => {
    const fetch = mockFetch(jsonResponse(SIGNED_IN))
    await ready(fetch)
    window.dispatchEvent(new Event('focus'))
    expect(fetch).toHaveBeenCalledTimes(1) // within the throttle window

    const now = Date.now()
    vi.spyOn(Date, 'now').mockReturnValue(now + 6_000)
    window.dispatchEvent(new Event('focus'))
    await flush()
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('re-checks when the tab becomes visible, throttled, and not when hidden', async () => {
    const fetch = mockFetch(jsonResponse(SIGNED_IN))
    await ready(fetch)
    const state = vi.spyOn(document, 'visibilityState', 'get')
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 6_000)
    state.mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    await flush()
    expect(fetch).toHaveBeenCalledTimes(1)
    state.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    await flush()
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('does not re-check on focus when refetchOnWindowFocus is false', async () => {
    const fetch = mockFetch(jsonResponse(SIGNED_IN))
    await ready(fetch, { refetchOnWindowFocus: false })
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000)
    window.dispatchEvent(new Event('focus'))
    document.dispatchEvent(new Event('visibilitychange'))
    const ev = new Event('pageshow') as PageTransitionEvent
    Object.defineProperty(ev, 'persisted', { value: true })
    window.dispatchEvent(ev)
    await flush()
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('re-checks when restored from the back/forward cache, not on a normal pageshow', async () => {
    const fetch = mockFetch(jsonResponse(SIGNED_IN))
    await ready(fetch)
    window.dispatchEvent(new Event('pageshow'))
    await flush()
    expect(fetch).toHaveBeenCalledTimes(1)
    const ev = new Event('pageshow') as PageTransitionEvent
    Object.defineProperty(ev, 'persisted', { value: true })
    window.dispatchEvent(ev)
    await flush()
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('re-checks when the session expires', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    const expiresAt = Math.floor(Date.now() / 1000) + 60
    const fetch = mockFetch(jsonResponse({ ...SIGNED_IN, expiresAt }), jsonResponse(SIGNED_OUT))
    const { result } = withSetup(() => useAuth(), { fetch, refetchOnWindowFocus: false })
    await result.whenReady()
    expect(result.isAuthenticated.value).toBe(true)
    await vi.advanceTimersByTimeAsync(59_000)
    expect(fetch).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(2_500)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(result.isAuthenticated.value).toBe(false)
  })

  it('re-checks an already-expired session after one second, and caps the timer at a day', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    const past = Math.floor(Date.now() / 1000) - 100
    const fetch = mockFetch(
      jsonResponse({ ...SIGNED_IN, expiresAt: past }),
      jsonResponse(SIGNED_IN), // expiresAt in 2100
    )
    const { result } = withSetup(() => useAuth(), { fetch, refetchOnWindowFocus: false })
    await result.whenReady()
    await vi.advanceTimersByTimeAsync(999)
    expect(fetch).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(2)
    expect(fetch).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000 + 1)
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it('sets no timer for a signed-in session without expiresAt', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    const fetch = mockFetch(jsonResponse({ isAuthenticated: true, user: USER }))
    const { result } = withSetup(() => useAuth(), { fetch, refetchOnWindowFocus: false })
    await result.whenReady()
    await vi.advanceTimersByTimeAsync(3 * 24 * 60 * 60 * 1000)
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})

describe('app lifecycle', () => {
  it('does not update state after the app unmounts', async () => {
    const slow = deferred<Response>()
    const spy = vi.spyOn(console, 'error')
    const warn = vi.spyOn(console, 'warn')
    const { result, wrapper } = withSetup(() => useAuth(), { fetch: mockFetch(() => slow.promise) })
    wrapper.unmount()
    slow.resolve(jsonResponse(SIGNED_IN))
    await flush()
    expect(result.isLoading.value).toBe(true)
    expect(result.isAuthenticated.value).toBe(false)
    expect(spy).not.toHaveBeenCalled()
    expect(warn).not.toHaveBeenCalled()
  })

  it('removes its listeners and timer when the app unmounts', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    const expiresAt = Math.floor(Date.now() / 1000) + 60
    const fetch = mockFetch(jsonResponse({ ...SIGNED_IN, expiresAt }))
    const { result, wrapper } = withSetup(() => useAuth(), { fetch })
    await result.whenReady()
    wrapper.unmount()
    vi.setSystemTime(Date.now() + 120_000)
    window.dispatchEvent(new Event('focus'))
    await vi.advanceTimersByTimeAsync(120_000)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('stops on app.unmount() under Vue versions without app.onUnmount', async () => {
    const fetch = mockFetch(jsonResponse(SIGNED_IN))
    const ssojet = createSSOJet({ fetch })
    const unmount = vi.fn()
    const app = {
      provide: vi.fn(),
      config: { globalProperties: {} as Record<string, unknown> },
      unmount,
    } as unknown as App
    ssojet.install(app)
    await ssojet.whenReady()
    expect(app.config.globalProperties.$ssojet).toBeDefined()
    expect(app.provide).toHaveBeenCalledWith(SSOJET_KEY, expect.anything())
    app.unmount()
    expect(unmount).toHaveBeenCalledTimes(1)
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000)
    window.dispatchEvent(new Event('focus'))
    await flush()
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('checks once when one instance is installed in two apps', async () => {
    const fetch = mockFetch(jsonResponse(SIGNED_IN))
    const ssojet = createSSOJet({ fetch })
    createApp({ render: () => null }).use(ssojet)
    createApp({ render: () => null }).use(ssojet)
    await ssojet.whenReady()
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})

describe('login and logout', () => {
  async function signedIn(options = {}) {
    const fetch = vi.fn(async () => jsonResponse(SIGNED_IN))
    const ctx = withSetup(() => useAuth(), { fetch, ...options })
    await ctx.result.whenReady()
    return { ...ctx, fetch }
  }

  it('login() navigates to /auth/login and returns to the current page by default', async () => {
    const { result, onRedirect, fetch } = await signedIn()
    result.login()
    expect(onRedirect).toHaveBeenCalledWith(
      `/auth/login?returnTo=${encodeURIComponent('/current/page?tab=1#top')}`,
    )
    expect(fetch).toHaveBeenCalledTimes(1) // navigation, not a fetch
  })

  it('login() encodes returnTo, connectionId, loginHint and params', async () => {
    const { result, onRedirect } = await signedIn({ baseUrl: 'https://api.example.com' })
    result.login({
      returnTo: '/a b?x=1&y=2',
      connectionId: 'conn_1',
      loginHint: 'ada@acme.com',
      params: { prompt: 'login' },
    })
    const url = new URL(onRedirect.mock.calls[0]![0])
    expect(url.origin + url.pathname).toBe('https://api.example.com/auth/login')
    expect(url.searchParams.get('returnTo')).toBe('/a b?x=1&y=2')
    expect(url.searchParams.get('connection_id')).toBe('conn_1')
    expect(url.searchParams.get('login_hint')).toBe('ada@acme.com')
    expect(url.searchParams.get('prompt')).toBe('login')
  })

  it('keeps connection_id and login_hint from params when the options are not set', async () => {
    const { result, onRedirect } = await signedIn()
    result.login({ params: { connection_id: 'p_conn', login_hint: 'p@acme.com' } })
    const url = new URL(onRedirect.mock.calls[0]![0], 'https://app.example')
    expect(url.searchParams.get('connection_id')).toBe('p_conn')
    expect(url.searchParams.get('login_hint')).toBe('p@acme.com')
  })

  it('params cannot override returnTo, connection_id or login_hint', async () => {
    const { result, onRedirect } = await signedIn()
    result.login({
      returnTo: '/safe',
      params: { returnTo: 'https://evil.example', connection_id: 'x', login_hint: 'x@evil' },
      connectionId: 'real',
      loginHint: 'ada@acme.com',
    })
    const url = new URL(onRedirect.mock.calls[0]![0], 'https://app.example')
    expect(url.searchParams.get('returnTo')).toBe('/safe')
    expect(url.searchParams.get('connection_id')).toBe('real')
    expect(url.searchParams.get('login_hint')).toBe('ada@acme.com')
  })

  it.each(['https://evil.example', '//evil.example', '/\\evil.example', 'javascript:alert(1)'])(
    'login() never puts an off-site returnTo (%s) in the URL',
    async (bad) => {
      const { result, onRedirect } = await signedIn()
      result.login({ returnTo: bad })
      const url = new URL(onRedirect.mock.calls[0]![0], 'https://app.example')
      expect(url.searchParams.get('returnTo')).toBe('/current/page?tab=1#top')
    },
  )

  it('logout() navigates to /auth/logout without first clearing state', async () => {
    const { result, onRedirect } = await signedIn()
    result.logout({ returnTo: '/bye' })
    expect(onRedirect).toHaveBeenCalledWith('/auth/logout?returnTo=%2Fbye')
    expect(onRedirect).toHaveBeenCalledTimes(1)
    expect(result.isAuthenticated.value).toBe(true)
  })

  it('logout() defaults returnTo to / and rejects off-site targets', async () => {
    const { result, onRedirect } = await signedIn({ baseUrl: '/api' })
    result.logout()
    result.logout({ returnTo: 'https://evil.example' })
    expect(onRedirect.mock.calls).toEqual([
      ['/api/auth/logout?returnTo=%2F'],
      ['/api/auth/logout?returnTo=%2F'],
    ])
  })

  it('uses window.location.assign when no onRedirect is given', async () => {
    const assign = vi.fn()
    const original = window.location
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...original, assign, pathname: '/p', search: '', hash: '' },
    })
    try {
      const fetch = mockFetch(jsonResponse(SIGNED_OUT))
      const ssojet = createSSOJet({ fetch })
      ssojet.login()
      ssojet.logout()
      expect(assign.mock.calls).toEqual([
        ['/auth/login?returnTo=%2Fp'],
        ['/auth/logout?returnTo=%2F'],
      ])
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: original })
    }
  })
})

describe('useAuth / useUser', () => {
  it('useAuth() in a component without the plugin throws missing_provider, without a Vue warning', () => {
    const warn = vi.spyOn(console, 'warn')
    let caught: unknown
    const Probe = defineComponent({
      setup() {
        try {
          useAuth()
        } catch (e) {
          caught = e
        }
        return () => null
      },
    })
    mount(Probe)
    expect((caught as SSOJetVueError).code).toBe('missing_provider')
    expect(warn).not.toHaveBeenCalled()
  })

  it('useAuth() outside setup() throws missing_provider, without a Vue warning', () => {
    const warn = vi.spyOn(console, 'warn')
    expect(() => useAuth()).toThrow(SSOJetVueError)
    expect(warn).not.toHaveBeenCalled()
  })

  it('useUser() returns the user as a ref', async () => {
    const { result } = withSetup(() => useUser(), { fetch: mockFetch(jsonResponse(SIGNED_IN)) })
    expect(result.value).toBeNull()
    await flush()
    expect(result.value).toEqual(USER)
  })

  it('templates re-render when the session changes', async () => {
    const fetch = mockFetch(jsonResponse(SIGNED_OUT), jsonResponse(SIGNED_IN))
    const Name = defineComponent({
      setup() {
        const user = useUser()
        return () => h('p', user.value?.name ?? 'nobody')
      },
    })
    const { wrapper, ssojet } = withSetupComponent(Name, fetch)
    await ssojet.whenReady()
    await nextTick()
    expect(wrapper.text()).toBe('nobody')
    await ssojet.refresh()
    await nextTick()
    expect(wrapper.text()).toBe('Ada Lovelace')
  })

  it('exposes $ssojet, refs unwrapped, to the Options API and templates', async () => {
    const onRedirect = vi.fn()
    const Options = defineComponent({
      template:
        '<p v-if="$ssojet.isAuthenticated">{{ $ssojet.user?.email }} {{ loading }}</p>' +
        '<button @click="$ssojet.logout()">out</button>',
      computed: {
        loading(): string {
          return this.$ssojet.isLoading ? 'loading' : 'ready'
        },
      },
    })
    const ssojet = createSSOJet({ fetch: mockFetch(jsonResponse(SIGNED_IN)), onRedirect })
    const wrapper = mount(Options, { global: { plugins: [ssojet] } })
    expect(wrapper.find('p').exists()).toBe(false)
    await ssojet.whenReady()
    await nextTick()
    expect(wrapper.get('p').text()).toBe('ada@example.com ready')
    await wrapper.get('button').trigger('click')
    expect(onRedirect).toHaveBeenCalledWith('/auth/logout?returnTo=%2F')
  })

  it('$ssojet is read-only', async () => {
    const ssojet = createSSOJet({ fetch: mockFetch(jsonResponse(SIGNED_IN)) })
    const app = createApp({ render: () => null }).use(ssojet)
    await ssojet.whenReady()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const global = app.config.globalProperties.$ssojet as unknown as Record<string, unknown>
    global.isAuthenticated = false
    expect(app.config.globalProperties.$ssojet.isAuthenticated).toBe(true)
    expect(warn).toHaveBeenCalled()
  })
})

function withSetupComponent(component: ReturnType<typeof defineComponent>, fetch: unknown) {
  const ssojet = createSSOJet({ fetch: fetch as typeof globalThis.fetch, onRedirect: vi.fn() })
  const wrapper = mount(component, { global: { plugins: [ssojet] } })
  return { wrapper, ssojet }
}

describe('provideSSOJet', () => {
  it('provides SSOJet to descendants, checks on mount and stops on unmount', async () => {
    const fetch = mockFetch(jsonResponse(SIGNED_IN))
    const Child = defineComponent({
      setup() {
        const { user } = useAuth()
        return () => h('span', user.value?.name ?? '')
      },
    })
    const Root = defineComponent({
      setup() {
        provideSSOJet({ fetch, onRedirect: vi.fn() })
        return () => h(Child)
      },
    })
    const wrapper = mount(Root)
    await flush()
    expect(wrapper.text()).toBe('Ada Lovelace')
    expect(fetch).toHaveBeenCalledTimes(1)
    wrapper.unmount()
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000)
    window.dispatchEvent(new Event('focus'))
    await flush()
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('throws missing_provider outside setup()', () => {
    try {
      provideSSOJet()
      expect.unreachable()
    } catch (e) {
      expect((e as SSOJetVueError).code).toBe('missing_provider')
    }
  })

  it('refuses an unsafe baseUrl', () => {
    const Root = defineComponent({
      setup() {
        provideSSOJet({ baseUrl: 'data:text/html,x' })
        return () => null
      },
    })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(() => mount(Root)).toThrow(/http: or https:/)
  })
})

describe('rendering user data', () => {
  it('renders hostile claim values as text, never HTML', async () => {
    const evil = '<img src=x onerror="window.__pwned=1"><script>window.__pwned=1</script>'
    const fetch = mockFetch(
      jsonResponse({ isAuthenticated: true, user: { sub: 'u', name: evil, claims: {} } }),
    )
    const Name = defineComponent({
      template: '<p data-testid="name">{{ user?.name }}</p><p data-testid="h">x</p>',
      setup() {
        return { user: useUser() }
      },
    })
    const { wrapper, ssojet } = withSetupComponent(Name, fetch)
    await ssojet.whenReady()
    await nextTick()
    expect(wrapper.get('[data-testid="name"]').text()).toBe(evil)
    expect(wrapper.find('img').exists()).toBe(false)
    expect(document.querySelector('img')).toBeNull()
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined()
  })
})
