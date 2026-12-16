// @vitest-environment node

import { describe, expect, it, vi } from 'vitest'
import { createSSRApp, defineComponent, h } from 'vue'
import { renderToString } from 'vue/server-renderer'

// The package must work in an app without vue-router: make importing it fail.
vi.mock('vue-router', () => {
  throw new Error('vue-router is not installed')
})

describe('server-side rendering (no window, no document)', () => {
  it('runs in a plain Node environment', () => {
    expect(typeof window).toBe('undefined')
    expect(typeof document).toBe('undefined')
  })

  it('importing the package touches no browser global and does not need vue-router', async () => {
    const m = await import('../src/index.js')
    expect(typeof m.createSSOJet).toBe('function')
    expect(typeof m.createAuthGuard).toBe('function')
    await expect(import('vue-router')).rejects.toThrow()
  })

  it('never checks the session on the server, and renders the loading state', async () => {
    const { createSSOJet, ProtectedRoute, SignedIn, SignedOut, SignInButton, useAuth } =
      await import('../src/index.js')
    const fetch = vi.fn()
    const onRedirect = vi.fn()
    const ssojet = createSSOJet({ fetch, onRedirect })
    const Status = defineComponent({
      setup() {
        const { isLoading } = useAuth()
        return () => h('i', isLoading.value ? 'checking' : 'done')
      },
    })
    const App = defineComponent({
      render: () => [
        h(Status),
        h(SignedIn, null, { default: () => h('b', 'in') }),
        h(SignedOut, null, { default: () => h(SignInButton) }),
        h(ProtectedRoute, null, {
          default: () => h('p', 'secret'),
          fallback: () => h('p', 'loading'),
        }),
      ],
    })
    const app = createSSRApp(App).use(ssojet)
    const html = await renderToString(app)
    expect(html).toContain('<i>checking</i>')
    expect(html).toContain('<p>loading</p>')
    expect(html).not.toContain('secret')
    expect(html).not.toContain('<b>in</b>')
    expect(html).not.toContain('Log in')
    expect(fetch).not.toHaveBeenCalled()
    expect(onRedirect).not.toHaveBeenCalled()
    expect(ssojet.isLoading.value).toBe(true)
    await ssojet.whenReady()
    await ssojet.refresh()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('provideSSOJet renders on the server without checking', async () => {
    const { provideSSOJet, SignedOut } = await import('../src/index.js')
    const fetch = vi.fn()
    const Root = defineComponent({
      setup() {
        provideSSOJet({ fetch })
        return () => h('div', [h(SignedOut, null, { default: () => 'out' }), 'root'])
      },
    })
    const html = await renderToString(createSSRApp(Root))
    expect(html).toBe('<div><!---->root</div>')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('the route guard stops navigation on the server: the browser decides', async () => {
    const { createSSOJet, createAuthGuard } = await import('../src/index.js')
    const fetch = vi.fn()
    const onRedirect = vi.fn()
    const guard = createAuthGuard(createSSOJet({ fetch, onRedirect }))
    expect(await guard({ fullPath: '/dashboard', meta: {} })).toBe(false)
    const open = createAuthGuard(createSSOJet({ fetch }), { requiresAuth: () => false })
    expect(await open({ fullPath: '/', meta: {} })).toBe(true)
    expect(fetch).not.toHaveBeenCalled()
    expect(onRedirect).not.toHaveBeenCalled()
  })

  it('login() and logout() without onRedirect do nothing on the server', async () => {
    const { createSSOJet, isLoginLoopDetected } = await import('../src/index.js')
    const ssojet = createSSOJet()
    expect(() => ssojet.login({ returnTo: '/x' })).not.toThrow()
    expect(() => ssojet.logout()).not.toThrow()
    expect(isLoginLoopDetected()).toBe(false)
  })

  it("a 'post' logout() does nothing on the server, and does not navigate instead", async () => {
    const { createSSOJet } = await import('../src/index.js')
    const onRedirect = vi.fn()
    const ssojet = createSSOJet({ onRedirect, logoutMethod: 'post' })
    expect(() => ssojet.logout()).not.toThrow()
    expect(() => createSSOJet({ onRedirect }).logout({ method: 'post' })).not.toThrow()
    expect(onRedirect).not.toHaveBeenCalled()
  })

  it('<SignOutButton> server-renders in both modes', async () => {
    const { createSSOJet, SignOutButton } = await import('../src/index.js')
    const render = (logoutMethod: 'get' | 'post') =>
      renderToString(
        createSSRApp(defineComponent({ render: () => h(SignOutButton, { returnTo: '/bye' }) })).use(
          createSSOJet({ logoutMethod }),
        ),
      )
    expect(await render('get')).toBe('<button type="button">Log out</button>')
    expect(await render('post')).toBe(
      '<form method="post" action="/auth/logout"><input type="hidden" name="returnTo" value="/bye"><button type="submit">Log out</button></form>',
    )
  })

  it('login() with onRedirect falls back to / for the current page on the server', async () => {
    const { createSSOJet } = await import('../src/index.js')
    const onRedirect = vi.fn()
    createSSOJet({ onRedirect }).login()
    expect(onRedirect).toHaveBeenCalledWith('/auth/login?returnTo=%2F')
  })
})
