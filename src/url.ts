import { SSOJetVueError } from './errors.js'

/**
 * Validates and normalises the backend base URL.
 *
 * Accepted: `""` (same origin), a path prefix such as `/api`, or an absolute
 * `http:`/`https:` URL. Anything else (`javascript:`, `data:`, a
 * protocol-relative `//host`, a relative `api`) is refused, because login and
 * logout navigate the whole window to this address.
 */
export function normalizeBaseUrl(baseUrl: string | undefined): string {
  const raw = (baseUrl ?? '').trim()
  if (raw === '') return ''
  if (raw.startsWith('/') && !raw.startsWith('//') && !raw.includes('\\')) {
    return raw.replace(/\/+$/, '')
  }
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new SSOJetVueError('invalid_config', `baseUrl "${raw}" is not a valid URL`)
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new SSOJetVueError('invalid_config', 'baseUrl must use http: or https:')
  }
  if (url.username || url.password) {
    throw new SSOJetVueError('invalid_config', 'baseUrl must not contain credentials')
  }
  if (url.search || url.hash) {
    throw new SSOJetVueError('invalid_config', 'baseUrl must not contain a query or fragment')
  }
  return `${url.origin}${url.pathname}`.replace(/\/+$/, '')
}

/**
 * Confines a return target to a same-origin absolute path, as the backend
 * does. Unsafe values become `/` rather than throwing: the backend sanitises
 * again, so this only keeps an obviously wrong value out of the URL.
 */
export function safeReturnTo(returnTo: string | undefined, fallback = '/'): string {
  if (typeof returnTo !== 'string' || returnTo === '') return fallback
  if (returnTo === '/') return '/'
  // A single leading slash followed by something that is not another slash or a backslash.
  if (!/^\/[^/\\]/.test(returnTo)) return fallback
  if (hasControlChar(returnTo)) return fallback
  return returnTo
}

/** The current page as a return target (path, query and hash). */
export function currentPath(): string {
  if (typeof window === 'undefined') return '/'
  const { pathname, search, hash } = window.location
  return safeReturnTo(`${pathname}${search}${hash}`)
}

export function buildUrl(
  baseUrl: string,
  path: string,
  params: Record<string, string | undefined>,
): string {
  const query = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    if (typeof v === 'string' && v !== '') query.set(k, v)
  }
  const qs = query.toString()
  return `${baseUrl}${path}${qs ? `?${qs}` : ''}`
}

/** True for C0 control characters and DEL, which have no place in a URL path. */
function hasControlChar(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (c < 0x20 || c === 0x7f) return true
  }
  return false
}
