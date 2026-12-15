import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import {
  createMemoryHistory,
  createRouter,
  createWebHashHistory,
  createWebHistory,
  type RouteRecordRaw,
  RouterView,
} from 'vue-router'
import { createSSOJet, useUser } from '../src/auth.js'
import { SSOJetVueError } from '../src/errors.js'
import { AUTO_LOGIN_KEY, isLoginLoopDetected } from '../src/loop.js'
import { type AuthGuardOptions, createAuthGuard } from '../src/router.js'
import type { SSOJetAuth } from '../src/types.js'
import { deferred, jsonResponse, mockFetch, SIGNED_IN, SIGNED_OUT } from './helpers.js'

const Home = defineComponent({ render: () => h('p', 'home') })
const Help = defineComponent({ render: () => h('p', 'help') })
const Dashboard = defineComponent({
  setup() {
    const user = useUser()
    return () => h('h1', `Hello ${user.value?.name}`)
  },
})

beforeEach(() => {
  window.sessionStorage.clear()
  window.history.replaceState(null, '', '/')
})

function routesFor(ssojet: SSOJetAuth, options: AuthGuardOptions = {}): RouteRecordRaw[] {
  return [
    { path: '/', component: Home },
    { path: '/help', component: Help },
    { path: '/dashboard', component: Dashboard, beforeEnter: createAuthGuard(ssojet, options) },
  ]
}

/** Mounts a real app (router + SSOJet) and navigates to `url`. */
async function open(
  url: string,
  answer: Response | Error | (() => Promise<Response>),
  options: AuthGuardOptions = {},
) {
  const onRedirect = vi.fn()
  const fetch = mockFetch(answer)
  const ssojet = createSSOJet({ fetch, onRedirect })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: routesFor(ssojet, options),
  })
  const App = defineComponent({ render: () => h(RouterView) })
  const wrapper = mount(App, { global: { plugins: [ssojet, router] } })
  const nav = router.push(url)
  await nav
  await flushPromises()
  return { wrapper, router, onRedirect, fetch, ssojet }
}

describe('createAuthGuard', () => {
  it('lets a signed-in user in and the page shows the user', async () => {
    const { wrapper, router, onRedirect } = await open('/dashboard', jsonResponse(SIGNED_IN))
    expect(router.currentRoute.value.fullPath).toBe('/dashboard')
    expect(wrapper.text()).toBe('Hello Ada Lovelace')
    expect(onRedirect).not.toHaveBeenCalled()
  })

  it('sends a signed-out user to login and back to the same page', async () => {
    const { router, onRedirect, wrapper } = await open(
      '/dashboard?tab=2#x',
      jsonResponse(SIGNED_OUT),
    )
    expect(router.currentRoute.value.fullPath).not.toContain('dashboard')
    expect(wrapper.text()).not.toContain('Hello')
    expect(onRedirect.mock.calls).toEqual([
      [`/auth/login?returnTo=${encodeURIComponent('/dashboard?tab=2#x')}`],
    ])
    expect(window.sessionStorage.getItem(AUTO_LOGIN_KEY)).not.toBeNull()
  })

  it('waits for the first session check before deciding', async () => {
    const pending = deferred<Response>()
    const onRedirect = vi.fn()
    const ssojet = createSSOJet({ fetch: mockFetch(() => pending.promise), onRedirect })
    const router = createRouter({ history: createMemoryHistory(), routes: routesFor(ssojet) })
    mount(defineComponent({ render: () => h(RouterView) }), {
      global: { plugins: [ssojet, router] },
    })
    let settled = false
    const nav = router.push('/dashboard').then(() => {
      settled = true
    })
    await flushPromises()
    expect(settled).toBe(false)
    expect(ssojet.isLoading.value).toBe(true)
    expect(onRedirect).not.toHaveBeenCalled()
    pending.resolve(jsonResponse(SIGNED_IN))
    await nav
    expect(router.currentRoute.value.fullPath).toBe('/dashboard')
  })

  it('starts the session check itself when it runs before the plugin is installed', async () => {
    const fetch = mockFetch(jsonResponse(SIGNED_IN))
    const ssojet = createSSOJet({ fetch, onRedirect: vi.fn() })
    const guard = createAuthGuard(ssojet)
    expect(await guard({ fullPath: '/dashboard', meta: {} })).toBe(true)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('stops after one redirect when login is not sticking, landing on the fallback', async () => {
    window.sessionStorage.setItem(AUTO_LOGIN_KEY, String(Date.now()))
    const { router, onRedirect, wrapper } = await open('/dashboard', jsonResponse(SIGNED_OUT))
    expect(onRedirect).not.toHaveBeenCalled()
    expect(isLoginLoopDetected()).toBe(true)
    expect(router.currentRoute.value.fullPath).toBe('/')
    expect(wrapper.text()).toBe('home')
  })

  it('redirects again once the loop window has passed', async () => {
    window.sessionStorage.setItem(AUTO_LOGIN_KEY, String(Date.now() - 31_000))
    const { onRedirect } = await open('/dashboard', jsonResponse(SIGNED_OUT))
    expect(onRedirect).toHaveBeenCalledTimes(1)
  })

  it('clears the loop marker once a signed-in user gets in', async () => {
    window.sessionStorage.setItem(AUTO_LOGIN_KEY, String(Date.now()))
    await open('/dashboard', jsonResponse(SIGNED_IN))
    expect(window.sessionStorage.getItem(AUTO_LOGIN_KEY)).toBeNull()
    expect(isLoginLoopDetected()).toBe(false)
  })

  it.each([
    ['an HTTP 500', () => jsonResponse({}, 500)],
    ['a network error', () => new TypeError('offline')],
    ['an invalid response', () => jsonResponse({ nope: 1 })],
  ])('does not redirect to login after %s: goes to the fallback', async (_l, make) => {
    const { onRedirect, router, ssojet } = await open('/dashboard', make())
    expect(onRedirect).not.toHaveBeenCalled()
    expect(router.currentRoute.value.fullPath).toBe('/')
    expect(ssojet.error.value).toBeInstanceOf(SSOJetVueError)
  })

  it('uses a configured fallbackUrl', async () => {
    const { router } = await open('/dashboard', jsonResponse({}, 500), { fallbackUrl: '/help' })
    expect(router.currentRoute.value.fullPath).toBe('/help')
  })

  it('refuses an off-site fallbackUrl, using / instead', async () => {
    const { router } = await open('/dashboard', jsonResponse({}, 500), {
      fallbackUrl: 'https://evil.example',
    })
    expect(router.currentRoute.value.fullPath).toBe('/')
  })

  it('never sends a guarded fallback to itself', async () => {
    const onRedirect = vi.fn()
    const ssojet = createSSOJet({ fetch: mockFetch(jsonResponse({}, 500)), onRedirect })
    const guard = createAuthGuard(ssojet, { fallbackUrl: '/dashboard' })
    expect(await guard({ fullPath: '/dashboard?x=1', meta: {} })).toBe(false)
    expect(onRedirect).not.toHaveBeenCalled()
  })

  it('passes loginOptions, and a returnTo in them wins', async () => {
    const { onRedirect } = await open('/dashboard', jsonResponse(SIGNED_OUT), {
      loginOptions: { connectionId: 'conn_1', loginHint: 'ada@acme.com', returnTo: '/welcome' },
    })
    const url = new URL(onRedirect.mock.calls[0]![0], 'https://app.example')
    expect(url.searchParams.get('connection_id')).toBe('conn_1')
    expect(url.searchParams.get('login_hint')).toBe('ada@acme.com')
    expect(url.searchParams.get('returnTo')).toBe('/welcome')
  })

  it('works as a global beforeEach with requiresAuth from route meta', async () => {
    const onRedirect = vi.fn()
    const fetch = mockFetch(jsonResponse(SIGNED_OUT))
    const ssojet = createSSOJet({ fetch, onRedirect })
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', component: Home },
        { path: '/dashboard', component: Dashboard, meta: { requiresAuth: true } },
      ],
    })
    router.beforeEach(
      createAuthGuard(ssojet, { requiresAuth: (to) => to.meta.requiresAuth === true }),
    )
    mount(defineComponent({ render: () => h(RouterView) }), {
      global: { plugins: [ssojet, router] },
    })
    await router.push('/')
    expect(router.currentRoute.value.fullPath).toBe('/')
    expect(onRedirect).not.toHaveBeenCalled()
    await router.push('/dashboard')
    expect(router.currentRoute.value.fullPath).toBe('/')
    expect(onRedirect).toHaveBeenCalledWith(
      `/auth/login?returnTo=${encodeURIComponent('/dashboard')}`,
    )
  })

  it('a public route never waits for the session check', async () => {
    const pending = deferred<Response>()
    const ssojet = createSSOJet({ fetch: mockFetch(() => pending.promise) })
    const guard = createAuthGuard(ssojet, { requiresAuth: () => false })
    expect(await guard({ fullPath: '/', meta: {} })).toBe(true)
  })

  it('builds returnTo with the router base when given the router (web history)', async () => {
    window.history.replaceState(null, '', '/app/')
    const onRedirect = vi.fn()
    const ssojet = createSSOJet({ fetch: mockFetch(jsonResponse(SIGNED_OUT)), onRedirect })
    const router = createRouter({ history: createWebHistory('/app/'), routes: [] })
    for (const r of routesFor(ssojet)) if (r.path !== '/dashboard') router.addRoute(r)
    router.addRoute({
      path: '/dashboard',
      component: Dashboard,
      beforeEnter: createAuthGuard(ssojet, { router }),
    })
    mount(defineComponent({ render: () => h(RouterView) }), {
      global: { plugins: [ssojet, router] },
    })
    await router.push('/dashboard?tab=2')
    expect(onRedirect).toHaveBeenCalledWith(
      `/auth/login?returnTo=${encodeURIComponent('/app/dashboard?tab=2')}`,
    )
  })

  it('builds returnTo with the router base when given the router (hash history)', async () => {
    window.history.replaceState(null, '', '/spa')
    const onRedirect = vi.fn()
    const ssojet = createSSOJet({ fetch: mockFetch(jsonResponse(SIGNED_OUT)), onRedirect })
    const router = createRouter({
      history: createWebHashHistory(),
      routes: [{ path: '/', component: Home }],
    })
    router.addRoute({
      path: '/dashboard',
      component: Dashboard,
      beforeEnter: createAuthGuard(ssojet, { router }),
    })
    mount(defineComponent({ render: () => h(RouterView) }), {
      global: { plugins: [ssojet, router] },
    })
    await router.push('/dashboard')
    const url = new URL(onRedirect.mock.calls[0]![0], 'https://app.example')
    expect(url.searchParams.get('returnTo')).toBe('/spa#/dashboard')
  })

  it('falls back to to.fullPath when the router resolves off-origin', async () => {
    const onRedirect = vi.fn()
    const ssojet = createSSOJet({ fetch: mockFetch(jsonResponse(SIGNED_OUT)), onRedirect })
    const router = { resolve: () => ({ href: 'https://evil.example/x' }) }
    const guard = createAuthGuard(ssojet, { router })
    expect(await guard({ fullPath: '/dashboard', meta: {} })).toBe(false)
    expect(onRedirect).toHaveBeenCalledWith(
      `/auth/login?returnTo=${encodeURIComponent('/dashboard')}`,
    )
  })

  it('needs the object createSSOJet() returned', () => {
    try {
      createAuthGuard(undefined as unknown as SSOJetAuth)
      expect.unreachable()
    } catch (e) {
      expect((e as SSOJetVueError).code).toBe('missing_provider')
    }
  })
})

describe('isLoginLoopDetected', () => {
  it('is false with no marker, true within 30 s, false after', () => {
    expect(isLoginLoopDetected()).toBe(false)
    window.sessionStorage.setItem(AUTO_LOGIN_KEY, String(Date.now() - 29_000))
    expect(isLoginLoopDetected()).toBe(true)
    window.sessionStorage.setItem(AUTO_LOGIN_KEY, String(Date.now() - 30_001))
    expect(isLoginLoopDetected()).toBe(false)
    window.sessionStorage.setItem(AUTO_LOGIN_KEY, 'garbage')
    expect(isLoginLoopDetected()).toBe(false)
  })
})
