// A real backend for the integration test: the published @ssojet/hono adapter
// served over HTTP by @hono/node-server, talking to a mock OIDC identity
// provider. Nothing here runs in the browser bundle.
import { type ServerType, serve } from '@hono/node-server'
import { ssojet } from '@ssojet/hono'
import { Hono } from 'hono'

export const PORT = 4411
export const ORIGIN = `http://127.0.0.1:${PORT}`
const IDP_DOMAIN = 'tenant.idp.test'
const ISSUER = `https://${IDP_DOMAIN}/`
const CLIENT_ID = 'client-vue-it'
const CLIENT_SECRET = 'secret-vue-it'
const SESSION_KEY = 'vue-integration-session-key-at-least-32-chars'

/** What the mock IdP has seen and will issue. */
export interface MockIdp {
  /** The nonce the next ID token carries (taken from the authorize URL). */
  nonce: string
  /** Bodies posted to the token endpoint. */
  tokenRequests: URLSearchParams[]
  accessToken: string
  refreshToken: string
}

// ---- a minimal RS256 OIDC provider, built on WebCrypto ----------------------

function b64url(data: ArrayBuffer | string): string {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data)
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

async function createIdp() {
  const keys = (await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair
  const jwk = {
    ...(await crypto.subtle.exportKey('jwk', keys.publicKey)),
    kid: 'k1',
    alg: 'RS256',
    use: 'sig',
  }

  const state: MockIdp = {
    nonce: '',
    tokenRequests: [],
    accessToken: 'at-integration-secret',
    refreshToken: 'rt-integration-secret',
  }

  async function idToken(): Promise<string> {
    const now = Math.floor(Date.now() / 1000)
    const header = b64url(JSON.stringify({ alg: 'RS256', kid: 'k1', typ: 'JWT' }))
    const payload = b64url(
      JSON.stringify({
        iss: ISSUER,
        aud: CLIENT_ID,
        sub: 'user-1',
        iat: now,
        exp: now + 3600,
        nonce: state.nonce,
        email: 'ada@acme.com',
        name: 'Ada Lovelace',
        tenant_id: 'acme',
      }),
    )
    const sig = await crypto.subtle.sign(
      'RSASSA-PKCS1-v1_5',
      keys.privateKey,
      new TextEncoder().encode(`${header}.${payload}`),
    )
    return `${header}.${payload}.${b64url(sig)}`
  }

  const json = (d: unknown, s = 200) =>
    new Response(JSON.stringify(d), { status: s, headers: { 'content-type': 'application/json' } })

  /** Answers the adapter's server-side calls to the IdP. */
  async function handle(url: string, init?: RequestInit): Promise<Response> {
    if (url === `${ISSUER}.well-known/openid-configuration`) {
      return json({
        issuer: ISSUER,
        authorization_endpoint: `${ISSUER}authorize`,
        token_endpoint: `${ISSUER}oauth2/token`,
        jwks_uri: `${ISSUER}.well-known/jwks.json`,
        code_challenge_methods_supported: ['S256'],
        id_token_signing_alg_values_supported: ['RS256'],
      })
    }
    if (url === `${ISSUER}.well-known/jwks.json`) return json({ keys: [jwk] })
    if (url === `${ISSUER}oauth2/token`) {
      state.tokenRequests.push(new URLSearchParams(String(init?.body ?? '')))
      return json({
        access_token: state.accessToken,
        refresh_token: state.refreshToken,
        token_type: 'Bearer',
        expires_in: 3600,
        id_token: await idToken(),
      })
    }
    return json({ error: 'not_found' }, 404)
  }

  return { state, handle }
}

// ---- GET /auth/session ------------------------------------------------------
//
// @ssojet/hono 0.2.0 (the latest on npm) does not serve /auth/session yet; it
// arrives with the adapter's next release (branch feat/auth-session, commit
// 6363f73). Until then this route reproduces that handler exactly, reading the
// session the real middleware decrypted from the real cookie.

const PROTOCOL_CLAIMS = new Set(['nonce', 'at_hash', 'c_hash', 'auth_time', 'azp', 'sid'])

function sessionRoute(app: Hono) {
  app.all('/auth/session', (c) => {
    c.header('Cache-Control', 'no-store, max-age=0')
    c.header('Pragma', 'no-cache')
    c.header('Vary', 'Cookie')
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
      c.header('Allow', 'GET, HEAD')
      return c.json({ error: 'method_not_allowed' }, 405)
    }
    const { session } = c.get('ssojet')
    if (!session) return c.json({ isAuthenticated: false, user: null })
    const user = session.user as Record<string, unknown> & { sub: string }
    const claims: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(user)) if (!PROTOCOL_CLAIMS.has(k)) claims[k] = v
    return c.json({
      isAuthenticated: true,
      user: {
        sub: user.sub,
        ...(typeof user.email === 'string' ? { email: user.email } : {}),
        ...(typeof user.name === 'string' ? { name: user.name } : {}),
        claims,
      },
      expiresAt: session.expiresAt,
    })
  })
}

export interface Backend {
  idp: MockIdp
  /** The real Node fetch, untouched by the IdP interception. */
  realFetch: typeof fetch
  close: () => Promise<void>
}

export async function startBackend(): Promise<Backend> {
  const { state, handle } = await createIdp()

  // The adapter calls the IdP with the global fetch; answer those calls here
  // and pass everything else through to the real fetch.
  const realFetch = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (url.startsWith(ISSUER)) return handle(url, init)
    return realFetch(input, init)
  }) as typeof fetch

  const app = new Hono()
  app.use(
    '*',
    ssojet({
      domain: IDP_DOMAIN,
      clientId: CLIENT_ID,
      clientSecret: CLIENT_SECRET,
      appBaseUrl: ORIGIN,
      sessionSecrets: [SESSION_KEY],
    }),
  )
  sessionRoute(app)
  app.get('/', (c) => c.text('home'))
  app.get('/dashboard', (c) => c.text('dashboard'))

  const server: ServerType = await new Promise((resolve) => {
    const s = serve({ fetch: app.fetch, port: PORT, hostname: '127.0.0.1' }, () => resolve(s))
  })

  return {
    idp: state,
    realFetch,
    close: () =>
      new Promise<void>((resolve, reject) => {
        globalThis.fetch = realFetch
        server.close((err?: Error) => (err ? reject(err) : resolve()))
      }),
  }
}

export { CLIENT_ID, ISSUER }
