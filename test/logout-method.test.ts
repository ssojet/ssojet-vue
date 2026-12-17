import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSSRApp, defineComponent, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { createSSOJet, useAuth } from '../src/auth.js'
import { SignOutButton } from '../src/components.js'
import { SSOJetVueError } from '../src/errors.js'
import type { SSOJetOptions } from '../src/types.js'
import { flush, jsonResponse, mockFetch, SIGNED_IN, withSetup } from './helpers.js'

let submit: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  // jsdom does not navigate; record the submission instead.
  submit = vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => {})
})
afterEach(() => {
  for (const f of Array.from(document.querySelectorAll('body > form'))) f.remove()
})

const signedIn = () => mockFetch(jsonResponse(SIGNED_IN))

/** The one submitted form, as plain data. */
function submitted() {
  expect(submit).toHaveBeenCalledTimes(1)
  const form = submit.mock.contexts[0] as HTMLFormElement
  expect(form.isConnected).toBe(true)
  return {
    method: form.getAttribute('method'),
    action: form.getAttribute('action'),
    target: form.getAttribute('target'),
    hidden: form.hidden,
    fields: Array.from(form.elements).map((e) => {
      const i = e as HTMLInputElement
      return [i.type, i.name, i.value]
    }),
  }
}

/** Server-rendered HTML of `render` in an app with createSSOJet(options). */
function ssr(render: () => ReturnType<typeof h>, options: SSOJetOptions = {}) {
  const app = createSSRApp(defineComponent({ render })).use(createSSOJet(options))
  return renderToString(app)
}

/** Client-rendered HTML of `render`, with an onRedirect spy. */
async function client(render: () => ReturnType<typeof h>, options: SSOJetOptions = {}) {
  const onRedirect = vi.fn()
  const ssojet = createSSOJet({ fetch: signedIn(), onRedirect, ...options })
  const wrapper = mount(defineComponent({ render }), { global: { plugins: [ssojet] } })
  await flush()
  return { wrapper, onRedirect }
}

describe('backward compatibility: the default is the GET logout of earlier releases', () => {
  it('logout() navigates with window.location.assign to the exact same URLs', async () => {
    const assign = vi.fn()
    const original = window.location
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...original, assign, pathname: '/p', search: '', hash: '' },
    })
    try {
      const ssojet = createSSOJet({ fetch: signedIn(), baseUrl: 'https://api.example.com/v1' })
      ssojet.logout()
      ssojet.logout({ returnTo: '/bye?x=1#h' })
      ssojet.logout({ returnTo: 'https://evil.example' })
      expect(assign.mock.calls).toEqual([
        ['https://api.example.com/v1/auth/logout?returnTo=%2F'],
        ['https://api.example.com/v1/auth/logout?returnTo=%2Fbye%3Fx%3D1%23h'],
        ['https://api.example.com/v1/auth/logout?returnTo=%2F'],
      ])
      expect(submit).not.toHaveBeenCalled()
      expect(document.querySelectorAll('form')).toHaveLength(0)
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: original })
    }
  })

  it('<SignOutButton> server-renders the same HTML as before', async () => {
    expect(await ssr(() => h(SignOutButton))).toBe('<button type="button">Log out</button>')
    expect(
      await ssr(
        () =>
          h(
            SignOutButton,
            {
              returnTo: '/bye',
              class: 'btn',
              style: { color: 'red' },
              id: 'out',
              disabled: true,
              'aria-label': 'Sign out',
              'data-x': '1',
            },
            { default: () => h('span', 'Bye') },
          ),
        { baseUrl: '/api' },
      ),
    ).toBe(
      '<button type="button" class="btn" style="color:red;" id="out" disabled aria-label="Sign out" data-x="1"><span>Bye</span></button>',
    )
    expect(await ssr(() => h(SignOutButton, { type: 'submit' }))).toBe(
      '<button type="submit">Log out</button>',
    )
    expect(await ssr(() => h(SignOutButton), { logoutMethod: 'get' })).toBe(
      '<button type="button">Log out</button>',
    )
  })

  it('<SignOutButton> client-renders the same HTML and navigates to the same URL', async () => {
    const onClick = vi.fn()
    const { wrapper, onRedirect } = await client(() =>
      h(SignOutButton, { returnTo: '/bye', class: 'btn', disabled: false, onClick }),
    )
    expect(wrapper.html()).toBe('<button type="button" class="btn">Log out</button>')
    await wrapper.get('button').trigger('click')
    expect(onRedirect.mock.calls).toEqual([['/auth/logout?returnTo=%2Fbye']])
    expect(onClick).toHaveBeenCalledTimes(1)
    expect(submit).not.toHaveBeenCalled()
  })
})

describe('backward compatibility: scoped styles', () => {
  it("a parent's scoped-style attribute still lands on the button", async () => {
    const ssojet = createSSOJet({ fetch: signedIn(), onRedirect: vi.fn() })
    const Parent = defineComponent({ __scopeId: 'data-v-abc', render: () => h(SignOutButton) })
    const wrapper = mount(Parent, { global: { plugins: [ssojet] } })
    expect(wrapper.html()).toBe('<button data-v-abc="" type="button">Log out</button>')
  })
})

describe("logoutMethod: 'post'", () => {
  it('logout() submits one hidden POST form to /auth/logout with returnTo', async () => {
    const onRedirect = vi.fn()
    const ssojet = createSSOJet({
      fetch: signedIn(),
      onRedirect,
      baseUrl: 'https://api.example.com',
      logoutMethod: 'post',
    })
    ssojet.logout({ returnTo: '/bye?x=1' })
    expect(submitted()).toEqual({
      method: 'post',
      action: 'https://api.example.com/auth/logout',
      target: '_self',
      hidden: true,
      fields: [['hidden', 'returnTo', '/bye?x=1']],
    })
    expect(onRedirect).not.toHaveBeenCalled()
  })

  it('defaults returnTo to / and refuses an off-site one, like the GET', () => {
    createSSOJet({ logoutMethod: 'post' }).logout({ returnTo: '//evil.example' })
    expect(submitted().fields).toEqual([['hidden', 'returnTo', '/']])
  })

  it('leaves the state as it is', async () => {
    const { result } = withSetup(() => useAuth(), { fetch: signedIn(), logoutMethod: 'post' })
    await flush()
    result.logout()
    expect(submit).toHaveBeenCalledTimes(1)
    expect(result.isAuthenticated.value).toBe(true)
  })

  it('<SignOutButton> renders a real form with a submit button, attributes on the button', async () => {
    expect(
      await ssr(() => h(SignOutButton, { returnTo: '/bye', class: 'btn' }), {
        baseUrl: '/api',
        logoutMethod: 'post',
      }),
    ).toBe(
      '<form method="post" action="/api/auth/logout">' +
        '<input type="hidden" name="returnTo" value="/bye">' +
        '<button class="btn" type="submit">Log out</button></form>',
    )
    const { wrapper } = await client(() => h(SignOutButton, { returnTo: 'https://evil.example' }), {
      logoutMethod: 'post',
    })
    expect(wrapper.html()).toBe(
      '<form method="post" action="/auth/logout">' +
        '<input type="hidden" name="returnTo" value="/"><button type="submit">Log out</button></form>',
    )
  })
})

describe('per-call method', () => {
  it("logout({ method: 'post' }) overrides a 'get' client", () => {
    const onRedirect = vi.fn()
    createSSOJet({ onRedirect }).logout({ method: 'post', returnTo: '/x' })
    expect(submitted().fields).toEqual([['hidden', 'returnTo', '/x']])
    expect(onRedirect).not.toHaveBeenCalled()
  })

  it("logout({ method: 'get' }) overrides a 'post' client", () => {
    const onRedirect = vi.fn()
    createSSOJet({ onRedirect, logoutMethod: 'post' }).logout({ method: 'get' })
    expect(onRedirect).toHaveBeenCalledWith('/auth/logout?returnTo=%2F')
    expect(submit).not.toHaveBeenCalled()
  })

  it('<SignOutButton method> overrides the option either way', async () => {
    expect(await ssr(() => h(SignOutButton, { method: 'post' }))).toContain('<form method="post"')
    expect(await ssr(() => h(SignOutButton, { method: 'get' }), { logoutMethod: 'post' })).toBe(
      '<button type="button">Log out</button>',
    )
    const { wrapper, onRedirect } = await client(() => h(SignOutButton, { method: 'get' }), {
      logoutMethod: 'post',
    })
    await wrapper.get('button').trigger('click')
    expect(onRedirect).toHaveBeenCalledWith('/auth/logout?returnTo=%2F')
    expect(submit).not.toHaveBeenCalled()
  })
})

describe('an invalid logoutMethod option fails loudly', () => {
  it('in the options', () => {
    expect(() => createSSOJet({ logoutMethod: 'POST' as never })).toThrow(SSOJetVueError)
  })
})

describe('backward compatibility: unknown per-call methods are ignored, as before', () => {
  it('logout({ method }) with another value navigates like a plain logout()', () => {
    const onRedirect = vi.fn()
    const ssojet = createSSOJet({ onRedirect })
    for (const method of ['POST', 'delete', '', null, 1]) {
      ssojet.logout({ method: method as never, returnTo: '/bye' })
    }
    expect(onRedirect.mock.calls).toEqual(Array(5).fill(['/auth/logout?returnTo=%2Fbye']))
    expect(submit).not.toHaveBeenCalled()
  })

  it('<SignOutButton method> with another value is still a <button> attribute', async () => {
    expect(await ssr(() => h(SignOutButton, { method: 'POST', class: 'btn' } as never))).toBe(
      '<button type="button" method="POST" class="btn">Log out</button>',
    )
    const { wrapper, onRedirect } = await client(() =>
      h(SignOutButton, { returnTo: '/bye', method: 'dialog' } as never),
    )
    expect(wrapper.html()).toBe('<button type="button" method="dialog">Log out</button>')
    await wrapper.get('button').trigger('click')
    expect(onRedirect.mock.calls).toEqual([['/auth/logout?returnTo=%2Fbye']])
    expect(submit).not.toHaveBeenCalled()
  })
})

describe('unknown per-call methods with a post client', () => {
  it('fall back to post', async () => {
    createSSOJet({ logoutMethod: 'post' }).logout({ method: 'GET' as never })
    expect(submit).toHaveBeenCalledTimes(1)
    expect(
      await ssr(() => h(SignOutButton, { method: 'x' } as never), { logoutMethod: 'post' }),
    ).toBe(
      '<form method="post" action="/auth/logout"><input type="hidden" name="returnTo" value="/"><button method="x" type="submit">Log out</button></form>',
    )
  })
})
