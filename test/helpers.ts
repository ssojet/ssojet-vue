import { mount } from '@vue/test-utils'
import { vi } from 'vitest'
import { type Component, defineComponent, h } from 'vue'
import { createSSOJet } from '../src/auth.js'
import type { SSOJetAuth, SSOJetOptions } from '../src/types.js'

export const USER = {
  sub: 'user-1',
  email: 'ada@example.com',
  name: 'Ada Lovelace',
  claims: { sub: 'user-1', email: 'ada@example.com', tenant_id: 't-1' },
}

export const SIGNED_IN = { isAuthenticated: true, user: USER, expiresAt: 4_102_444_800 }
export const SIGNED_OUT = { isAuthenticated: false, user: null }

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

/** A fetch mock that answers each call with the next response (the last one repeats). */
export function mockFetch(
  ...responses: Array<Response | Error | (() => Response | Promise<Response>)>
) {
  let i = 0
  return vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => {
    const r = responses[Math.min(i, responses.length - 1)]
    i++
    if (r instanceof Error) throw r
    if (typeof r === 'function') return r()
    return (r as Response).clone()
  })
}

/** A promise you resolve by hand, to hold a request in flight. */
export function deferred<T>() {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

/** Lets pending promises (fetch, json) and Vue's scheduler settle. */
export async function flush(times = 5): Promise<void> {
  for (let i = 0; i < times; i++) await new Promise((r) => setTimeout(r, 0))
}

/** Mounts `component` in an app that installed createSSOJet(options). */
export function mountWithSSOJet(
  component: Component,
  options: SSOJetOptions = {},
  mountOptions: { props?: Record<string, unknown>; slots?: Record<string, unknown> } = {},
) {
  const onRedirect = options.onRedirect ?? vi.fn()
  const ssojet = createSSOJet({ ...options, onRedirect })
  const wrapper = mount(component, {
    ...(mountOptions.props ? { props: mountOptions.props } : {}),
    ...(mountOptions.slots ? { slots: mountOptions.slots as never } : {}),
    global: { plugins: [ssojet] },
  })
  return { wrapper, ssojet, onRedirect: onRedirect as ReturnType<typeof vi.fn> }
}

/** Runs a composable inside a component's setup() and returns its result. */
export function withSetup<T>(composable: () => T, options: SSOJetOptions = {}) {
  let result!: T
  const Probe = defineComponent({
    setup() {
      result = composable()
      return () => h('div')
    },
  })
  const mounted = mountWithSSOJet(Probe, options)
  return { ...mounted, result }
}

export type { SSOJetAuth }
