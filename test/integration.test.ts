// End to end against a real backend: the published @ssojet/hono adapter over
// HTTP (see test/integration/backend.ts), a mock OIDC identity provider, and a
// mounted Vue app using this package.
import { flushPromises, mount } from '@vue/test-utils'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { defineComponent, h } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import {
  createAuthGuard,
  createSSOJet,
  SignedIn,
  SignedOut,
  SignInButton,
  SignOutButton,
  useUser,
} from '../src/index.js'
import { type Backend, CLIENT_ID, ORIGIN, startBackend } from './integration/backend.js'
import { createBrowser } from './integration/browser.js'

let backend: Backend
beforeAll(async () => {
  backend = await startBackend()
})
afterAll(async () => {
  await backend?.close()
})

beforeEach(() => {
  // The app is on another origin than the backend, as in a real cross-origin setup.
  window.history.replaceState(null, '', '/app')
})

function app() {
  const browser = createBrowser(backend.realFetch, backend.idp)
  const redirects: string[] = []
  const ssojet = createSSOJet({
    baseUrl: ORIGIN,
    fetch: browser.fetch,
    onRedirect: (url) => redirects.push(url),
    refetchOnWindowFocus: false,
  })
  const Name = defineComponent({
    setup() {
      const user = useUser()
      return () => h('span', { class: 'name' }, user.value?.name ?? '')
    },
  })
  const App = defineComponent({
    render: () => [
      h(SignedOut, null, {
        default: () =>
          h(SignInButton, {
            returnTo: '/dashboard?tab=2',
            connectionId: 'conn_acme',
            loginHint: 'ada@acme.com',
            params: { prompt: 'login' },
          }),
      }),
      h(SignedIn, null, { default: () => [h(Name), h(SignOutButton, { returnTo: '/' })] }),
    ],
  })
  const wrapper = mount(App, { global: { plugins: [ssojet] } })
  return { browser, redirects, ssojet, wrapper }
}

describe('integration: @ssojet/hono 0.2.0 backend over HTTP', () => {
  it('signed out: the backend says so, and the SDK exposes it', async () => {
    const { ssojet, wrapper, browser } = app()
    await ssojet.whenReady()
    await flushPromises()
    expect(ssojet.isLoading.value).toBe(false)
    expect(ssojet.isAuthenticated.value).toBe(false)
    expect(ssojet.user.value).toBeNull()
    expect(ssojet.error.value).toBeNull()
    expect(wrapper.text()).toBe('Log in')

    // The request the SDK made, and the backend's raw answer.
    expect(browser.requests[0]).toMatchObject({
      url: `${ORIGIN}/auth/session`,
      init: { method: 'GET', credentials: 'include', cache: 'no-store' },
    })
    const raw = await backend.realFetch(`${ORIGIN}/auth/session`)
    expect(raw.headers.get('cache-control')).toContain('no-store')
    expect(await raw.json()).toEqual({ isAuthenticated: false, user: null })
  })

  it('logs in, exposes the user, and logs out', async () => {
    const { ssojet, wrapper, browser, redirects } = app()
    await ssojet.whenReady()
    await flushPromises()

    // 1. The button sends the browser to the backend's login route.
    await wrapper.get('button').trigger('click')
    expect(redirects).toHaveLength(1)
    const login = new URL(redirects[0]!)
    expect(login.origin + login.pathname).toBe(`${ORIGIN}/auth/login`)
    expect(Object.fromEntries(login.searchParams)).toEqual({
      returnTo: '/dashboard?tab=2',
      connection_id: 'conn_acme',
      login_hint: 'ada@acme.com',
      prompt: 'login',
    })

    // 2. The backend sends it on to the IdP, which sends it back to the callback.
    const nav = await browser.navigate(redirects[0]!)
    const authorize = nav.authorize!
    expect(authorize).toBeDefined()
    expect(authorize.searchParams.get('client_id')).toBe(CLIENT_ID)
    expect(authorize.searchParams.get('redirect_uri')).toBe(`${ORIGIN}/auth/callback`)
    expect(authorize.searchParams.get('response_type')).toBe('code')
    expect(authorize.searchParams.get('code_challenge_method')).toBe('S256')
    expect(authorize.searchParams.get('login_hint')).toBe('ada@acme.com')
    expect(authorize.searchParams.get('prompt')).toBe('login')
    // 0.2.0 does not forward connection_id yet; the adapter's next release does.
    expect(authorize.searchParams.get('connection_id')).toBeNull()
    expect(backend.idp.tokenRequests.at(-1)?.get('code')).toBe('auth-code-1')

    // 3. The backend set its session cookie and returned the browser to returnTo.
    expect(nav.landed.href).toBe(`${ORIGIN}/dashboard?tab=2`)
    expect([...browser.jar.keys()].some((k) => k.startsWith('__ssojet_session'))).toBe(true)

    // 4. The app asks again (as it does on focus) and sees the user.
    await ssojet.refresh()
    await flushPromises()
    expect(ssojet.isAuthenticated.value).toBe(true)
    expect(ssojet.error.value).toBeNull()
    const user = ssojet.user.value!
    expect(user).toMatchObject({ sub: 'user-1', email: 'ada@acme.com', name: 'Ada Lovelace' })
    expect(user.claims).toMatchObject({
      sub: 'user-1',
      tenant_id: 'acme',
      iss: 'https://tenant.idp.test/',
    })
    expect(user.claims).not.toHaveProperty('nonce')
    expect(wrapper.get('.name').text()).toBe('Ada Lovelace')

    // No token reaches the page.
    const page = JSON.stringify({ user, html: wrapper.html() })
    expect(page).not.toContain(backend.idp.accessToken)
    expect(page).not.toContain(backend.idp.refreshToken)
    expect(page).not.toMatch(/eyJ[\w-]+\.[\w-]+\./)

    // 5. Log out: a top-level GET to /auth/logout, which clears the cookie.
    await wrapper.get('button').trigger('click')
    expect(redirects[1]).toBe(`${ORIGIN}/auth/logout?returnTo=%2F`)
    const out = await browser.navigate(redirects[1]!)
    expect(out.landed.href).toBe(`${ORIGIN}/`)
    expect([...browser.jar.keys()].some((k) => k.startsWith('__ssojet_session'))).toBe(false)

    await ssojet.refresh()
    await flushPromises()
    expect(ssojet.isAuthenticated.value).toBe(false)
    expect(ssojet.user.value).toBeNull()
    expect(wrapper.text()).toBe('Log in')
  })

  it('the session cookie only travels with credentials: include', async () => {
    const { ssojet, browser, redirects } = app()
    await ssojet.whenReady()
    ssojet.login({ returnTo: '/' })
    await browser.navigate(redirects[0]!)
    const withCookie = await browser.fetch(`${ORIGIN}/auth/session`, { credentials: 'include' })
    expect((await withCookie.json()).isAuthenticated).toBe(true)
    const without = await browser.fetch(`${ORIGIN}/auth/session`, { credentials: 'same-origin' })
    expect((await without.json()).isAuthenticated).toBe(false)
  })

  it('an off-site returnTo never leaves the app, in the SDK or the backend', async () => {
    const { ssojet, browser, redirects } = app()
    await ssojet.whenReady()
    ssojet.login({ returnTo: 'https://evil.example/steal' })
    expect(new URL(redirects[0]!).searchParams.get('returnTo')).toBe('/app')
    const nav = await browser.navigate(`${ORIGIN}/auth/login?returnTo=//evil.example`)
    expect(nav.landed.href).toBe(`${ORIGIN}/`)
  })

  it('a tampered session cookie is signed out, not an error', async () => {
    const { ssojet, browser, redirects } = app()
    await ssojet.whenReady()
    ssojet.login({ returnTo: '/' })
    await browser.navigate(redirects[0]!)
    for (const k of browser.jar.keys())
      if (k.startsWith('__ssojet_session')) browser.jar.set(k, 'AAAA')
    await ssojet.refresh()
    expect(ssojet.isAuthenticated.value).toBe(false)
    expect(ssojet.error.value).toBeNull()
  })

  it('a backend without /auth/session is an http_error 404, not a signed-in user', async () => {
    const browser = createBrowser(backend.realFetch, backend.idp)
    const ssojet = createSSOJet({ baseUrl: `${ORIGIN}/no-such-prefix`, fetch: browser.fetch })
    mount(defineComponent({ render: () => null }), { global: { plugins: [ssojet] } })
    await ssojet.whenReady()
    expect(ssojet.isAuthenticated.value).toBe(false)
    expect(ssojet.error.value?.code).toBe('http_error')
    expect(ssojet.error.value?.status).toBe(404)
  })

  it('the route guard sends a signed-out user through login and lets them in after', async () => {
    const browser = createBrowser(backend.realFetch, backend.idp)
    const redirects: string[] = []
    const ssojet = createSSOJet({
      baseUrl: ORIGIN,
      fetch: browser.fetch,
      onRedirect: (url) => redirects.push(url),
    })
    const Dashboard = defineComponent({
      setup() {
        const user = useUser()
        return () => h('h1', `Hello ${user.value?.name}`)
      },
    })
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', component: { render: () => h('p', 'home') } },
        { path: '/dashboard', component: Dashboard, beforeEnter: createAuthGuard(ssojet) },
      ],
    })
    const wrapper = mount(defineComponent({ render: () => h(RouterView) }), {
      global: { plugins: [ssojet, router] },
    })
    await router.push('/dashboard')
    expect(router.currentRoute.value.fullPath).not.toBe('/dashboard')
    expect(new URL(redirects[0]!).searchParams.get('returnTo')).toBe('/dashboard')

    const nav = await browser.navigate(redirects[0]!)
    expect(nav.landed.pathname).toBe('/dashboard')
    await ssojet.refresh()
    await router.push('/dashboard')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/dashboard')
    expect(wrapper.text()).toBe('Hello Ada Lovelace')
    expect(redirects).toHaveLength(1)
  })
})
