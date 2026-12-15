import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { type Component, defineComponent, h, nextTick } from 'vue'
import {
  ProtectedRoute,
  SignedIn,
  SignedOut,
  SignInButton,
  SignOutButton,
} from '../src/components.js'
import { SSOJetVueError } from '../src/errors.js'
import { AUTO_LOGIN_KEY } from '../src/loop.js'
import {
  deferred,
  flush,
  jsonResponse,
  mockFetch,
  mountWithSSOJet,
  SIGNED_IN,
  SIGNED_OUT,
} from './helpers.js'

function setup(body: unknown, ui: Component, opts: { status?: number } = {}) {
  const fetch = mockFetch(body instanceof Error ? body : jsonResponse(body, opts.status ?? 200))
  return { ...mountWithSSOJet(ui, { fetch }), fetch }
}

/** Mounts `ui` and waits for the first session check and the re-render after it. */
async function ready(body: unknown, ui: Component, opts: { status?: number } = {}) {
  const ctx = setup(body, ui, opts)
  await ctx.ssojet.whenReady()
  await flush()
  return ctx
}

beforeEach(() => {
  window.sessionStorage.clear()
  window.history.replaceState(null, '', '/private?x=1')
})

const both = defineComponent({
  render: () => [
    h(SignedIn, null, { default: () => h('span', 'in') }),
    h(SignedOut, null, { default: () => h('span', 'out') }),
  ],
})

describe('SignedIn / SignedOut', () => {
  it('render nothing while loading (no flicker)', () => {
    const pending = deferred<Response>()
    const { wrapper } = mountWithSSOJet(both, { fetch: mockFetch(() => pending.promise) })
    expect(wrapper.text()).toBe('')
  })

  it('signed in: only SignedIn renders', async () => {
    const { wrapper } = await ready(SIGNED_IN, both)
    expect(wrapper.text()).toBe('in')
  })

  it('signed out: only SignedOut renders', async () => {
    const { wrapper } = await ready(SIGNED_OUT, both)
    expect(wrapper.text()).toBe('out')
  })

  it('after a failed check: SignedOut renders', async () => {
    const { wrapper } = await ready(new TypeError('offline'), both)
    expect(wrapper.text()).toBe('out')
  })

  it('switch when the session changes', async () => {
    const fetch = mockFetch(jsonResponse(SIGNED_OUT), jsonResponse(SIGNED_IN))
    const { wrapper, ssojet } = mountWithSSOJet(both, { fetch })
    await ssojet.whenReady()
    await nextTick()
    expect(wrapper.text()).toBe('out')
    await ssojet.refresh()
    await nextTick()
    expect(wrapper.text()).toBe('in')
  })

  it('render nothing when given no slot', async () => {
    const empty = defineComponent({ render: () => [h(SignedIn), h(SignedOut)] })
    const { wrapper } = await ready(SIGNED_OUT, empty)
    expect(wrapper.text()).toBe('')
  })

  it('throw missing_provider without the plugin', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      mount(SignedIn)
      expect.unreachable()
    } catch (e) {
      expect(e).toBeInstanceOf(SSOJetVueError)
      expect((e as SSOJetVueError).code).toBe('missing_provider')
    }
  })
})

function page(props: Record<string, unknown> = {}, slots: { unauthenticated?: string } = {}) {
  return defineComponent({
    render: () =>
      h(ProtectedRoute, props, {
        default: () => h('span', 'secret'),
        fallback: () => h('span', 'loading'),
        ...(slots.unauthenticated
          ? { unauthenticated: () => h('span', slots.unauthenticated) }
          : {}),
      }),
  })
}

describe('ProtectedRoute', () => {
  it('shows the fallback while loading', () => {
    const pending = deferred<Response>()
    const { wrapper, onRedirect } = mountWithSSOJet(page(), {
      fetch: mockFetch(() => pending.promise),
    })
    expect(wrapper.text()).toBe('loading')
    expect(onRedirect).not.toHaveBeenCalled()
  })

  it('renders children for a signed-in user, without redirecting', async () => {
    const { wrapper, onRedirect } = await ready(SIGNED_IN, page())
    expect(wrapper.text()).toBe('secret')
    expect(onRedirect).not.toHaveBeenCalled()
  })

  it('sends a signed-out user to login once, returning to this page', async () => {
    const { wrapper, onRedirect, ssojet } = await ready(SIGNED_OUT, page())
    expect(onRedirect).toHaveBeenCalledTimes(1)
    expect(onRedirect).toHaveBeenCalledWith(
      `/auth/login?returnTo=${encodeURIComponent('/private?x=1')}`,
    )
    expect(wrapper.text()).toBe('loading')
    expect(window.sessionStorage.getItem(AUTO_LOGIN_KEY)).not.toBeNull()
    // Later checks that still say "signed out" do not redirect again.
    await ssojet.refresh()
    await flush()
    expect(onRedirect).toHaveBeenCalledTimes(1)
  })

  it('redirects once and fetches once with two ProtectedRoutes on the page', async () => {
    const two = defineComponent({ render: () => [h(page()), h(page())] })
    const { onRedirect, fetch } = await ready(SIGNED_OUT, two)
    // The second one sees the loop marker the first one just set.
    expect(onRedirect).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('passes loginOptions to login', async () => {
    const { onRedirect } = await ready(
      SIGNED_OUT,
      page({ loginOptions: { connectionId: 'c1', returnTo: '/after' } }),
    )
    const url = new URL(onRedirect.mock.calls[0]![0], 'https://app.example')
    expect(url.searchParams.get('connection_id')).toBe('c1')
    expect(url.searchParams.get('returnTo')).toBe('/after')
  })

  it('never redirects after a failed session check (no outage loop)', async () => {
    const { wrapper, onRedirect } = await ready(
      new TypeError('offline'),
      page({}, { unauthenticated: 'unavailable' }),
    )
    expect(wrapper.text()).toBe('unavailable')
    expect(onRedirect).not.toHaveBeenCalled()
  })

  it.each([500, 404])('never redirects after an HTTP %i', async (status) => {
    const { onRedirect } = await ready({}, page(), { status })
    expect(onRedirect).not.toHaveBeenCalled()
  })

  it('does not redirect when redirectToLogin is false', async () => {
    const { wrapper, onRedirect } = await ready(
      SIGNED_OUT,
      page({ redirectToLogin: false }, { unauthenticated: 'please log in' }),
    )
    expect(wrapper.text()).toBe('please log in')
    expect(onRedirect).not.toHaveBeenCalled()
  })

  it('shows the fallback when signed out and there is no unauthenticated slot', async () => {
    const { wrapper } = await ready(SIGNED_OUT, page({ redirectToLogin: false }))
    expect(wrapper.text()).toBe('loading')
  })

  it('renders nothing without slots', async () => {
    const bare = defineComponent({ render: () => h(ProtectedRoute, { redirectToLogin: false }) })
    const { wrapper } = await ready(SIGNED_OUT, bare)
    expect(wrapper.text()).toBe('')
  })

  it('stops a login loop: no second automatic redirect within 30 seconds', async () => {
    window.sessionStorage.setItem(AUTO_LOGIN_KEY, String(Date.now() - 2_000))
    const { wrapper, onRedirect } = await ready(
      SIGNED_OUT,
      page({}, { unauthenticated: 'cookie blocked' }),
    )
    expect(wrapper.text()).toBe('cookie blocked')
    expect(onRedirect).not.toHaveBeenCalled()
  })

  it('redirects again once the loop window has passed', async () => {
    window.sessionStorage.setItem(AUTO_LOGIN_KEY, String(Date.now() - 60_000))
    const { onRedirect } = await ready(SIGNED_OUT, page())
    expect(onRedirect).toHaveBeenCalledTimes(1)
  })

  it('still redirects only once when sessionStorage is unavailable', async () => {
    const original = Object.getOwnPropertyDescriptor(window, 'sessionStorage')!
    Object.defineProperty(window, 'sessionStorage', {
      configurable: true,
      get() {
        throw new DOMException('denied', 'SecurityError')
      },
    })
    try {
      const fetch = mockFetch(jsonResponse(SIGNED_OUT))
      const { onRedirect, ssojet } = mountWithSSOJet(page(), { fetch })
      await ssojet.whenReady()
      await flush()
      await ssojet.refresh()
      await flush()
      expect(onRedirect).toHaveBeenCalledTimes(1)
    } finally {
      Object.defineProperty(window, 'sessionStorage', original)
    }
  })

  it('clears the loop marker once signed in', async () => {
    window.sessionStorage.setItem(AUTO_LOGIN_KEY, String(Date.now()))
    const { wrapper } = await ready(SIGNED_IN, page())
    expect(wrapper.text()).toBe('secret')
    expect(window.sessionStorage.getItem(AUTO_LOGIN_KEY)).toBeNull()
  })

  it('shows the content after a refresh finds a session', async () => {
    const fetch = mockFetch(jsonResponse({}, 500), jsonResponse(SIGNED_IN))
    const { wrapper, ssojet, onRedirect } = mountWithSSOJet(page({}, { unauthenticated: 'down' }), {
      fetch,
    })
    await ssojet.whenReady()
    await flush()
    expect(wrapper.text()).toBe('down')
    await ssojet.refresh()
    await flush()
    expect(wrapper.text()).toBe('secret')
    expect(onRedirect).not.toHaveBeenCalled()
  })
})

describe('logout from a protected page', () => {
  it('only logs out: ProtectedRoute does not start a new login', async () => {
    const ui = defineComponent({
      render: () =>
        h(ProtectedRoute, null, {
          default: () => h(SignOutButton),
          fallback: () => h('span', 'loading'),
        }),
    })
    const { wrapper, onRedirect } = await ready(SIGNED_IN, ui)
    await wrapper.get('button').trigger('click')
    await flush()
    expect(onRedirect).toHaveBeenCalledTimes(1)
    expect(onRedirect).toHaveBeenCalledWith('/auth/logout?returnTo=%2F')
  })
})

describe('buttons', () => {
  it('SignInButton starts login with its props, attributes go on the button', async () => {
    const ui = defineComponent({
      render: () =>
        h(SignInButton, {
          returnTo: '/dashboard',
          connectionId: 'c1',
          loginHint: 'ada@acme.com',
          params: { prompt: 'login' },
          class: 'btn',
          'aria-label': 'Log in with SSO',
        }),
    })
    const { wrapper, onRedirect } = await ready(SIGNED_OUT, ui)
    const btn = wrapper.get('button')
    expect(btn.text()).toBe('Log in')
    expect(btn.attributes('type')).toBe('button')
    expect(btn.classes()).toEqual(['btn'])
    expect(btn.attributes('aria-label')).toBe('Log in with SSO')
    await btn.trigger('click')
    const url = new URL(onRedirect.mock.calls[0]![0], 'https://app.example')
    expect(url.pathname).toBe('/auth/login')
    expect(url.searchParams.get('returnTo')).toBe('/dashboard')
    expect(url.searchParams.get('connection_id')).toBe('c1')
    expect(url.searchParams.get('login_hint')).toBe('ada@acme.com')
    expect(url.searchParams.get('prompt')).toBe('login')
  })

  it('SignInButton without props returns to the current page', async () => {
    const { wrapper, onRedirect } = await ready(SIGNED_OUT, SignInButton)
    await wrapper.get('button').trigger('click')
    expect(onRedirect).toHaveBeenCalledWith(
      `/auth/login?returnTo=${encodeURIComponent('/private?x=1')}`,
    )
  })

  it('SignInButton refuses an off-site returnTo', async () => {
    const ui = defineComponent({ render: () => h(SignInButton, { returnTo: '//evil.example' }) })
    const { wrapper, onRedirect } = await ready(SIGNED_OUT, ui)
    await wrapper.get('button').trigger('click')
    const url = new URL(onRedirect.mock.calls[0]![0], 'https://app.example')
    expect(url.searchParams.get('returnTo')).toBe('/private?x=1')
  })

  it('a disabled SignInButton does not start login', async () => {
    const ui = defineComponent({ render: () => h(SignInButton, { disabled: true }) })
    const { wrapper, onRedirect } = await ready(SIGNED_OUT, ui)
    await wrapper.get('button').trigger('click')
    expect(onRedirect).not.toHaveBeenCalled()
  })

  it('SignOutButton logs out, with custom slot content', async () => {
    const ui = defineComponent({
      render: () => h(SignOutButton, { returnTo: '/bye' }, { default: () => 'Sign out' }),
    })
    const { wrapper, onRedirect } = await ready(SIGNED_IN, ui)
    const btn = wrapper.get('button')
    expect(btn.text()).toBe('Sign out')
    expect(btn.attributes('type')).toBe('button')
    await btn.trigger('click')
    expect(onRedirect).toHaveBeenCalledWith('/auth/logout?returnTo=%2Fbye')
  })

  it('SignOutButton defaults to "Log out" and returnTo /', async () => {
    const { wrapper, onRedirect } = await ready(SIGNED_IN, SignOutButton)
    expect(wrapper.text()).toBe('Log out')
    await wrapper.get('button').trigger('click')
    expect(onRedirect).toHaveBeenCalledWith('/auth/logout?returnTo=%2F')
  })

  it('a click handler passed by the app runs as well', async () => {
    const onClick = vi.fn()
    const ui = defineComponent({ render: () => h(SignOutButton, { onClick }) })
    const { wrapper, onRedirect } = await ready(SIGNED_IN, ui)
    await wrapper.get('button').trigger('click')
    expect(onClick).toHaveBeenCalledTimes(1)
    expect(onRedirect).toHaveBeenCalledTimes(1)
  })

  it('work in templates compiled at runtime', async () => {
    const ui = defineComponent({
      components: { SignedIn, SignedOut, SignInButton, SignOutButton },
      template: `
        <SignedOut><SignInButton connection-id="c9" class="in">Sign in with Acme</SignInButton></SignedOut>
        <SignedIn><SignOutButton return-to="/bye" /></SignedIn>`,
    })
    const { wrapper, onRedirect } = await ready(SIGNED_OUT, ui)
    const btn = wrapper.get('button.in')
    expect(btn.text()).toBe('Sign in with Acme')
    await btn.trigger('click')
    expect(onRedirect.mock.calls[0]![0]).toContain('connection_id=c9')
  })
})
