<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://ssojet.com/images/logo-white.png">
    <source media="(prefers-color-scheme: light)" srcset="https://ssojet.com/images/logo-black.png">
    <img alt="SSOJet" src="https://ssojet.com/images/logo-black.png" width="220">
  </picture>

# @ssojet/vue

**Add enterprise SSO login to a Vue app in minutes.**
Composables, components and a router guard for SSOJet. Vue 3.3 and later, any bundler, SSR-safe.

[![npm](https://img.shields.io/npm/v/@ssojet/vue)](https://www.npmjs.com/package/@ssojet/vue)
[![CI](https://github.com/ssojet/ssojet-vue/actions/workflows/ci.yml/badge.svg)](https://github.com/ssojet/ssojet-vue/actions/workflows/ci.yml)
[![MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)

</div>

---

## How it works

Your backend owns the login. It runs an SSOJet adapter such as
[`@ssojet/hono`](https://github.com/ssojet/ssojet-hono), which talks to SSOJet
and keeps the session in an encrypted, `httpOnly` cookie. This package only
asks the backend who is signed in, and sends the browser to its login and
logout routes.

```
Vue app ──── click "Log in" ─────▶ backend /auth/login ──▶ SSOJet (SAML, OIDC, Okta, Entra ID, ...)
         ◀── session cookie ────── backend /auth/callback ◀──
Vue app ──── GET /auth/session ──▶ { isAuthenticated, user }
```

No client secret, API key or token ever reaches the browser.

## Install

```bash
npm install @ssojet/vue
```

`vue-router` is optional: install it only if you use the route guard.

## Quick start

```ts
// main.ts
import { createApp } from 'vue'
import { createSSOJet } from '@ssojet/vue'
import App from './App.vue'

createApp(App).use(createSSOJet()).mount('#app')
```

```vue
<!-- App.vue -->
<script setup lang="ts">
import { SignedIn, SignedOut, SignInButton, SignOutButton, useUser } from '@ssojet/vue'

const user = useUser()
</script>

<template>
  <SignedOut><SignInButton /></SignedOut>
  <SignedIn>Hello {{ user?.name }} <SignOutButton /></SignedIn>
</template>
```

## Backend

Any backend that serves the four SSOJet routes works. With Hono:

```ts
import { Hono } from 'hono'
import { ssojet } from '@ssojet/hono'

const app = new Hono()
app.use('*', ssojet()) // /auth/login, /auth/callback, /auth/logout, /auth/session
```

See the [`@ssojet/hono` README](https://github.com/ssojet/ssojet-hono#readme)
for configuration (`SSOJET_DOMAIN`, client ID and secret, session secret).
[`@ssojet/express`](https://github.com/ssojet/ssojet-express),
[`@ssojet/nestjs`](https://github.com/ssojet/ssojet-nestjs) and
[`@ssojet/fastify`](https://github.com/ssojet/ssojet-fastify) serve the same routes.

## API

### `createSSOJet(options?)`

```ts
const ssojet = createSSOJet({ baseUrl: 'https://api.example.com' })
app.use(ssojet)
```

| Option | Default | |
|---|---|---|
| `baseUrl` | `""` | Where the backend lives: `""` for the same origin, a path prefix (`/api`), or an absolute `http(s)` URL. Anything else (`javascript:`, `//host`) is refused. |
| `refetchOnWindowFocus` | `true` | Re-check the session when the tab regains focus (at most every 5 s). |
| `onRedirect` | `window.location.assign` | How to send the browser to login and logout. Not used by a `'post'` logout. |
| `logoutMethod` | `'get'` | `'post'` to log out with a form POST. See [Logging out with POST](#logging-out-with-post). |
| `fetch` | global `fetch` | The `fetch` used for `/auth/session`. |

The session is checked once when the plugin is installed, when the tab
regains focus, when the page is restored from the back/forward cache, and when
the session's tokens expire. Unmounting the app stops all of it.

`createSSOJet()` returns the same object `useAuth()` does, so code outside
components (a router guard, a store) can use it directly.

#### `provideSSOJet(options?)`

The component-scoped alternative to the plugin. Call it in a root component's
`setup()`: it provides SSOJet to that component's descendants, checks the
session once mounted, and stops when unmounted. Same options.

### `useAuth()`

```ts
const { user, isAuthenticated, isLoading, error, login, logout, refresh } = useAuth()
```

| | |
|---|---|
| `user` | Ref: the signed-in user, or `null`: `{ sub, email?, name?, claims }` |
| `isAuthenticated` | Ref: `true` once the backend confirms a session |
| `isLoading` | Ref: `true` until the first check finishes. Later checks do not set it, so the UI does not flicker. |
| `error` | Ref: the last check's `SSOJetVueError`, or `null` |
| `login(options?)` | Navigates to `/auth/login`. Options: `returnTo`, `connectionId`, `loginHint`, `params` |
| `logout(options?)` | Navigates to `/auth/logout`, or POSTs to it with `logoutMethod: 'post'`. Options: `returnTo`, `method` (`'get'` or `'post'`, for this call) |
| `refresh()` | Checks the session again. Concurrent calls share one request. |
| `whenReady()` | Resolves once the first check is done |

The refs are read-only and work in templates as usual (`{{ user?.name }}`).
`login` and `logout` navigate the browser (a `'post'` logout by submitting a
form); they do not fetch. `returnTo` must
be a same-origin path such as `/dashboard`; anything else becomes the current
page (login) or `/` (logout), so it cannot be used for an open redirect.

### `useUser()`

The signed-in user, or `null`, as a read-only ref.

### Options API

The plugin also adds `$ssojet`, with the refs unwrapped:

```vue
<template>
  <p v-if="$ssojet.isAuthenticated">{{ $ssojet.user?.email }}</p>
  <button @click="$ssojet.login()">Log in</button>
</template>
```

`this.$ssojet` is typed with Vue 3.5 and later. On older versions it works the
same, untyped.

### Components

```vue
<SignedIn>Shown only to a signed-in user.</SignedIn>
<SignedOut>Shown only to a signed-out user.</SignedOut>

<SignInButton return-to="/dashboard" />          <!-- "Log in" -->
<SignOutButton>Sign out</SignOutButton>

<ProtectedRoute>
  <Dashboard />
  <template #fallback><Spinner /></template>
</ProtectedRoute>
```

`SignedIn` and `SignedOut` render nothing until the first check finishes.
The buttons accept every `<button>` attribute (`class`, `disabled`, ...) and
take their label from the default slot.

| Component | Props |
|---|---|
| `SignInButton` | `returnTo`, `connectionId`, `loginHint`, `params` |
| `SignOutButton` | `returnTo`, `method` (`'get'` or `'post'`, overriding `logoutMethod`) |
| `ProtectedRoute` | `redirectToLogin` (default `true`), `loginOptions` |

`<ProtectedRoute>` renders its default slot for a signed-in user and sends a
signed-out user to login, returning them to the same page. It shows the
`fallback` slot meanwhile. It never redirects:

- after a failed session check (an outage must not become a redirect loop);
- twice within 30 seconds (if the browser refuses the session cookie, login
  would never stick).

In those cases, and with `:redirect-to-login="false"`, it shows the
`unauthenticated` slot (default: `fallback`).

### Logging out with POST

By default `logout()` and `<SignOutButton>` navigate to `GET /auth/logout`,
as in every earlier release. Any page on another site can do the same with a
link or an image, and so log your users out. With `logoutMethod: 'post'`,
`logout()` submits a hidden form to `POST /auth/logout` instead, and
`<SignOutButton>` renders a real form, which works even before your
JavaScript has loaded:

```html
<form method="post" action="/auth/logout">
  <input type="hidden" name="returnTo" value="/">
  <button type="submit">Log out</button>
</form>
```

A form POST is a top-level navigation, so the browser still follows the
backend's redirect, and it sends the `Origin` and `Sec-Fetch-Site` headers the
backend uses to refuse cross-site requests. `returnTo` is sent as a form field
and checked the same way.

```ts
const ssojet = createSSOJet({ logoutMethod: 'post' })
ssojet.logout({ returnTo: '/bye' })   // POST
ssojet.logout({ method: 'get' })      // this call only: GET
```

A per-call `method` (or `<SignOutButton method>`) other than `'get'` or `'post'` is ignored, as in earlier
releases, and the `logoutMethod` option applies. A `<SignOutButton method>` with another value is rendered as a plain attribute, as before. Only an invalid `logoutMethod`
option throws `invalid_config`.

Use `'post'` once your backend adapter accepts `POST /auth/logout`
(`@ssojet/express`, `@ssojet/fastify`, `@ssojet/hono`, `@ssojet/nestjs` or
`@ssojet/nextjs`; see its changelog). Against an older adapter a POST fails,
so upgrade the backend first. `'get'` stays the default for now; **the next
major version makes `'post'` the default.**

```vue
<SignOutButton method="get" />          <!-- this button only: GET -->
```

In `'post'` mode `<SignOutButton>` is a `<button>` inside a `<form>`; the
attributes you pass go on the button. A `'post'` `logout()` needs a document:
on the server it does nothing, and it does not call `onRedirect`.

## Protecting routes with vue-router

```ts
import { createRouter, createWebHistory } from 'vue-router'
import { createAuthGuard, createSSOJet } from '@ssojet/vue'

const ssojet = createSSOJet()
const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', component: Home },
    { path: '/dashboard', component: Dashboard, beforeEnter: createAuthGuard(ssojet) },
  ],
})

createApp(App).use(ssojet).use(router).mount('#app')
```

Or guard every route marked in its `meta`:

```ts
router.beforeEach(
  createAuthGuard(ssojet, { requiresAuth: (to) => to.meta.requiresAuth === true }),
)
```

The guard waits for the first session check, lets a signed-in user through,
and sends a signed-out user to login and back to the page they asked for. Like
`<ProtectedRoute>`, it never sends anyone to login after a failed session check
or twice within 30 seconds; it navigates to `fallbackUrl` instead, where the
app can explain using `error` and `isLoginLoopDetected()`. During server-side
rendering it stops the navigation and lets the browser decide.

| Option | Default | |
|---|---|---|
| `requiresAuth` | every route | `(to) => boolean`: which navigations need a signed-in user |
| `fallbackUrl` | `/` | Where to go when login cannot help. Must be a public route. |
| `loginOptions` | | Passed to `login()`. `returnTo` defaults to the requested page. |
| `router` | | Pass the router when it has a base path or uses hash history, so `returnTo` is the full URL (`router.resolve(to).href`). |

`isLoginLoopDetected()` is `true` for 30 seconds after an automatic redirect
to login: show "your browser is blocking the session cookie" rather than a
blank page.

## Sign a user in through one customer's identity provider

```ts
login({ connectionId: 'conn_123' })        // straight to that connection's IdP
login({ loginHint: 'ada@acme.com' })       // routed by email domain
```

```vue
<SignInButton connection-id="conn_123">Log in with Acme SSO</SignInButton>
```

`connectionId` is sent as `connection_id`; find it in the SSOJet dashboard
under the connection. `loginHint` routes to the organization that owns the
email domain.

## The `/auth/session` contract

Every SSOJet adapter serves the same endpoint, so this package works with any
of them. `GET /auth/session` answers `200`, JSON, `Cache-Control: no-store`:

```json
{ "isAuthenticated": true,
  "user": { "sub": "...", "email": "...", "name": "...", "claims": {} },
  "expiresAt": 1730000000 }
```

Signed out: `{ "isAuthenticated": false, "user": null }`. It never returns a
token. The response is validated strictly; a body that does not match is an
`invalid_response` error, never a signed-in user. `401` and `403` are treated
as signed out.

## Front end and backend on different origins

If the app is served from `https://app.example.com` and the backend from
`https://api.example.com`:

1. Pass `baseUrl: 'https://api.example.com'`.
2. Allow that one origin, with credentials, on the backend. Never `*`:

   ```ts
   import { cors } from 'hono/cors'
   app.use('/auth/session', cors({ origin: 'https://app.example.com', credentials: true }))
   ```

3. Keep both on the same registrable domain (`app.example.com` and
   `api.example.com`). The session cookie is `SameSite=Lax`, so a backend on an
   unrelated domain will not receive it from the app.

The simplest setup avoids all three: serve the API under the app's origin
(e.g. a Vite `server.proxy` for `/api`) and leave `baseUrl` empty or set it to `/api`.

## Server-side rendering and Nuxt

Importing the package touches neither `window` nor `document`. On the server
nothing is fetched (there is no browser cookie to send): `isLoading` stays
`true`, so `SignedIn`, `SignedOut` and `ProtectedRoute` render their loading
state, and the browser takes over after hydration.

## Errors

`error` is an `SSOJetVueError` with a `code`:

| `code` | Meaning |
|---|---|
| `network_error` | The request did not reach the backend: offline, CORS, DNS |
| `http_error` | The backend answered an unexpected status (`error.status`) |
| `invalid_response` | The backend answered something other than the session contract |
| `invalid_config` | An option is unusable, e.g. an unsafe `baseUrl` (thrown by `createSSOJet()`) |
| `missing_provider` | A composable or component was used in an app without the plugin (thrown) |

The package never writes to the console.

## Troubleshooting

| Symptom | Cause |
|---|---|
| Always signed out after logging in | The session cookie is not sent: different registrable domains, a missing `credentials: true` in CORS, or `http` vs `https` mismatch. `ProtectedRoute` and the guard stop after one redirect. |
| `network_error` | CORS is blocking `/auth/session`, or `baseUrl` is wrong. Check the browser's network tab. |
| `invalid_response` | `baseUrl` points somewhere that is not the backend (often the front-end dev server returning `index.html`). |
| `http_error` with `404` | The backend does not serve `/auth/session` yet. Update the adapter (`@ssojet/hono` 0.3 or later). |
| `missing_provider` | `app.use(createSSOJet())` is missing, or `useAuth()` was called outside `setup()`. |

## Security

- The browser never sees a token or secret: the session lives in the backend's
  encrypted `httpOnly` cookie, and `/auth/session` returns claims only.
- `returnTo` is confined to same-origin paths, here and again in the backend.
- `baseUrl` must be `http(s)` or a path; `javascript:` and `//host` are refused.
- User data is rendered as text by Vue; the package never writes HTML.

Please report security issues privately, as described in the
[security policy](https://github.com/ssojet/.github/blob/main/SECURITY.md).

## License

[MIT](./LICENSE) © SSOJet
