import { SSOJetVueError } from './errors.js'
import type { SessionResponse, SSOJetUser } from './types.js'

export const SESSION_PATH = '/auth/session'

const SIGNED_OUT: SessionResponse = { isAuthenticated: false, user: null }

/**
 * Asks the backend who is signed in.
 *
 * - 2xx: the body must match the session contract, else `invalid_response`.
 * - 401 / 403: treated as signed out (some backends answer this way).
 * - anything else: `http_error`. A failed request: `network_error`.
 *
 * Cookies are sent (`credentials: 'include'`) and the answer is never cached.
 */
export async function fetchSession(
  baseUrl: string,
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<SessionResponse> {
  let res: Response
  try {
    res = await fetchImpl(`${baseUrl}${SESSION_PATH}`, {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      ...(signal ? { signal } : {}),
    })
  } catch (cause) {
    if (isAbort(cause)) throw cause
    throw new SSOJetVueError('network_error', 'Could not reach the session endpoint', { cause })
  }

  if (res.status === 401 || res.status === 403) return SIGNED_OUT
  if (!res.ok) {
    throw new SSOJetVueError('http_error', `Session endpoint answered ${res.status}`, {
      status: res.status,
    })
  }

  let body: unknown
  try {
    body = await res.json()
  } catch (cause) {
    if (isAbort(cause)) throw cause
    throw new SSOJetVueError('invalid_response', 'Session endpoint did not return JSON', {
      cause,
    })
  }
  return parseSession(body)
}

/** Strictly validates the session contract. Never trusts the shape blindly. */
export function parseSession(body: unknown): SessionResponse {
  if (!isRecord(body) || typeof body.isAuthenticated !== 'boolean') {
    throw invalid('missing "isAuthenticated"')
  }
  if (!body.isAuthenticated) return SIGNED_OUT

  const u = body.user
  if (!isRecord(u) || typeof u.sub !== 'string' || u.sub === '') {
    throw invalid('signed in, but "user.sub" is missing')
  }
  if (u.email !== undefined && typeof u.email !== 'string')
    throw invalid('"user.email" is not a string')
  if (u.name !== undefined && typeof u.name !== 'string')
    throw invalid('"user.name" is not a string')
  if (u.claims !== undefined && !isRecord(u.claims)) throw invalid('"user.claims" is not an object')

  const user: SSOJetUser = {
    sub: u.sub,
    ...(typeof u.email === 'string' ? { email: u.email } : {}),
    ...(typeof u.name === 'string' ? { name: u.name } : {}),
    claims: isRecord(u.claims) ? { ...u.claims } : {},
  }

  const exp = body.expiresAt
  if (exp !== undefined && (typeof exp !== 'number' || !Number.isFinite(exp))) {
    throw invalid('"expiresAt" is not a number')
  }
  return typeof exp === 'number'
    ? { isAuthenticated: true, user, expiresAt: exp }
    : { isAuthenticated: true, user }
}

function invalid(detail: string): SSOJetVueError {
  return new SSOJetVueError('invalid_response', `Session endpoint response is invalid: ${detail}`)
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

export function isAbort(e: unknown): boolean {
  return typeof e === 'object' && e !== null && (e as { name?: unknown }).name === 'AbortError'
}
