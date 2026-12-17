import { computed, defineComponent, h, mergeProps, type PropType, shallowRef, watch } from 'vue'
import { useAuth } from './auth.js'
import { clearAutoLogin, isLoginLoopDetected, markAutoLogin } from './loop.js'
import type { LoginOptions } from './types.js'
import { isLogoutMethod, safeReturnTo } from './url.js'

/** Renders its default slot only once the user is known to be signed in. */
export const SignedIn = defineComponent({
  name: 'SignedIn',
  setup(_, { slots }) {
    const { isLoading, isAuthenticated } = useAuth()
    return () => (!isLoading.value && isAuthenticated.value ? slots.default?.() : null)
  },
})

/** Renders its default slot only once the user is known to be signed out. */
export const SignedOut = defineComponent({
  name: 'SignedOut',
  setup(_, { slots }) {
    const { isLoading, isAuthenticated } = useAuth()
    return () => (!isLoading.value && !isAuthenticated.value ? slots.default?.() : null)
  },
})

/**
 * A `<button>` that starts login. The default slot defaults to "Log in".
 * Every other attribute (`class`, `disabled`, ...) goes on the button.
 */
export const SignInButton = defineComponent({
  name: 'SignInButton',
  props: {
    returnTo: { type: String, default: undefined },
    connectionId: { type: String, default: undefined },
    loginHint: { type: String, default: undefined },
    params: { type: Object as PropType<Record<string, string>>, default: undefined },
  },
  setup(props, { slots }) {
    const { login } = useAuth()
    const onClick = () =>
      login({
        ...(props.returnTo !== undefined ? { returnTo: props.returnTo } : {}),
        ...(props.connectionId !== undefined ? { connectionId: props.connectionId } : {}),
        ...(props.loginHint !== undefined ? { loginHint: props.loginHint } : {}),
        ...(props.params !== undefined ? { params: props.params } : {}),
      })
    return () => h('button', { type: 'button', onClick }, slots.default?.() ?? 'Log in')
  },
})

/**
 * A `<button>` that logs out. The default slot defaults to "Log out".
 * Every other attribute (`class`, `disabled`, ...) goes on the button.
 *
 * With `method="post"` (or the `logoutMethod: 'post'` option) it is a submit
 * button inside a `<form method="post">`, so it works before the page's
 * JavaScript has loaded.
 */
export const SignOutButton = defineComponent({
  name: 'SignOutButton',
  // Attributes go on the button, also when it is inside a form.
  inheritAttrs: false,
  props: {
    returnTo: { type: String, default: undefined },
  },
  setup(props, { slots, attrs }) {
    const auth = useAuth()
    // `method` stays an attribute, as in earlier releases, unless it is 'get'
    // or 'post': then it picks how to log out and is not rendered.
    const picked = () => (isLogoutMethod(attrs.method) ? attrs.method : undefined)
    const onClick = () => {
      const method = picked()
      auth.logout({
        ...(props.returnTo !== undefined ? { returnTo: props.returnTo } : {}),
        ...(method !== undefined ? { method } : {}),
      })
    }
    return () => {
      const label = slots.default?.() ?? 'Log out'
      const method = picked()
      let rest = attrs
      if (method !== undefined) {
        const { method: _, ...others } = attrs
        rest = others
      }
      if ((method ?? auth.logoutMethod ?? 'get') === 'get') {
        return h('button', mergeProps({ type: 'button', onClick }, rest), label)
      }
      return h('form', { method: 'post', action: `${auth.baseUrl}/auth/logout` }, [
        h('input', { type: 'hidden', name: 'returnTo', value: safeReturnTo(props.returnTo, '/') }),
        h('button', mergeProps(rest, { type: 'submit' }), label),
      ])
    }
  },
})

/**
 * Renders its default slot only for a signed-in user. A signed-out user is
 * sent to login once, then returned here.
 *
 * Slots: `default` (signed in), `fallback` (while checking and redirecting),
 * `unauthenticated` (signed out and not redirecting; defaults to `fallback`).
 *
 * It never redirects after a failed session check (that would turn an outage
 * into a redirect loop), and never twice within 30 seconds (a session cookie
 * the browser refuses would otherwise loop forever).
 */
export const ProtectedRoute = defineComponent({
  name: 'ProtectedRoute',
  props: {
    /** Send a signed-out user to login automatically. Default `true`. */
    redirectToLogin: { type: Boolean, default: true },
    /** Passed to `login()` on the automatic redirect. `returnTo` defaults to this page. */
    loginOptions: { type: Object as PropType<LoginOptions>, default: undefined },
  },
  setup(props, { slots }) {
    const { isLoading, isAuthenticated, error, login } = useAuth()
    let redirected = false
    const loop = shallowRef(false)

    const shouldRedirect = computed(
      () => !isLoading.value && !isAuthenticated.value && !error.value && props.redirectToLogin,
    )

    watch(
      [isAuthenticated, shouldRedirect],
      ([authenticated, redirect]) => {
        if (typeof window === 'undefined') return
        if (authenticated) {
          clearAutoLogin()
          return
        }
        if (!redirect || redirected) return
        if (isLoginLoopDetected()) {
          loop.value = true
          return
        }
        redirected = true
        markAutoLogin()
        login(props.loginOptions)
      },
      { immediate: true },
    )

    return () => {
      if (isLoading.value) return slots.fallback?.()
      if (isAuthenticated.value) return slots.default?.()
      if (loop.value || error.value || !props.redirectToLogin) {
        return (slots.unauthenticated ?? slots.fallback)?.()
      }
      return slots.fallback?.()
    }
  },
})
