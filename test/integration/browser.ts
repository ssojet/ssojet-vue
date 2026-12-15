// Just enough of a browser for the integration test: a cookie jar, fetch()
// that sends cookies only when asked to (the app is on another origin than the
// backend, so a real browser would only send them with credentials: 'include'),
// and top-level navigation that follows redirects through the backend and the
// identity provider.
import { ISSUER, ORIGIN } from './backend.js'

export interface Navigation {
  /** Every URL the browser loaded, in order. */
  hops: string[]
  /** The IdP authorize URL, if the navigation went through the IdP. */
  authorize?: URL
  /** Where the browser came to rest. */
  landed: URL
}

export function createBrowser(realFetch: typeof fetch, idp: { nonce: string }) {
  const jar = new Map<string, string>()
  const requests: Array<{ url: string; init: RequestInit | undefined }> = []

  function cookieHeader(): string {
    return [...jar].map(([k, v]) => `${k}=${v}`).join('; ')
  }

  function store(res: Response): void {
    for (const line of res.headers.getSetCookie()) {
      const [pair = '', ...attrs] = line.split(';').map((s) => s.trim())
      const eq = pair.indexOf('=')
      const name = pair.slice(0, eq)
      const value = pair.slice(eq + 1)
      const expired =
        value === '' ||
        attrs.some((a) => /^max-age=0$/i.test(a)) ||
        attrs.some((a) => /^expires=/i.test(a) && Date.parse(a.slice(8)) < Date.now())
      if (expired) jar.delete(name)
      else jar.set(name, value)
    }
  }

  /** The `fetch` the SDK is given. */
  const fetchFromPage: typeof fetch = async (input, init) => {
    const url = String(input)
    requests.push({ url, init })
    const headers = new Headers(init?.headers)
    if (init?.credentials === 'include' && jar.size) headers.set('cookie', cookieHeader())
    const res = await realFetch(url, { ...init, headers })
    if (init?.credentials === 'include') store(res)
    return res
  }

  /** A top-level navigation (window.location.assign). Cookies always go along. */
  async function navigate(start: string): Promise<Navigation> {
    const hops: string[] = []
    let authorize: URL | undefined
    let url = new URL(start, ORIGIN)
    for (let i = 0; i < 10; i++) {
      hops.push(url.href)
      if (url.href.startsWith(ISSUER)) {
        // The identity provider: the user signs in, and it redirects back.
        authorize = url
        idp.nonce = url.searchParams.get('nonce') ?? ''
        const back = new URL(url.searchParams.get('redirect_uri') ?? '')
        back.searchParams.set('code', 'auth-code-1')
        back.searchParams.set('state', url.searchParams.get('state') ?? '')
        url = back
        continue
      }
      const res = await realFetch(url, {
        method: 'GET',
        redirect: 'manual',
        headers: jar.size ? { cookie: cookieHeader() } : {},
      })
      store(res)
      const location = res.headers.get('location')
      if (res.status < 300 || res.status >= 400 || !location) {
        return { hops, landed: url, ...(authorize ? { authorize } : {}) }
      }
      url = new URL(location, url)
    }
    throw new Error(`Too many redirects: ${hops.join(' -> ')}`)
  }

  return { jar, requests, fetch: fetchFromPage, navigate }
}
