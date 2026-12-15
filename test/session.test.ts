import { describe, expect, it } from 'vitest'
import { SSOJetVueError } from '../src/errors.js'
import { fetchSession, parseSession } from '../src/session.js'
import { jsonResponse, mockFetch, SIGNED_IN, SIGNED_OUT, USER } from './helpers.js'

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p
    return 'no error'
  } catch (e) {
    expect(e).toBeInstanceOf(SSOJetVueError)
    return (e as SSOJetVueError).code
  }
}

describe('fetchSession', () => {
  it('calls GET {baseUrl}/auth/session with cookies and no cache', async () => {
    const f = mockFetch(jsonResponse(SIGNED_OUT))
    await fetchSession('https://api.example.com', f)
    expect(f).toHaveBeenCalledTimes(1)
    const [url, init] = f.mock.calls[0]!
    expect(url).toBe('https://api.example.com/auth/session')
    expect(init).toMatchObject({ method: 'GET', credentials: 'include', cache: 'no-store' })
  })

  it('returns the signed-in session', async () => {
    const s = await fetchSession('', mockFetch(jsonResponse(SIGNED_IN)))
    expect(s).toEqual({ isAuthenticated: true, user: USER, expiresAt: SIGNED_IN.expiresAt })
  })

  it('returns signed out', async () => {
    expect(await fetchSession('', mockFetch(jsonResponse(SIGNED_OUT)))).toEqual(SIGNED_OUT)
  })

  it.each([401, 403])('treats %i as signed out', async (status) => {
    expect(await fetchSession('', mockFetch(jsonResponse({}, status)))).toEqual(SIGNED_OUT)
  })

  it.each([404, 500, 502])('reports %i as http_error with the status', async (status) => {
    try {
      await fetchSession('', mockFetch(jsonResponse({}, status)))
      expect.unreachable()
    } catch (e) {
      expect((e as SSOJetVueError).code).toBe('http_error')
      expect((e as SSOJetVueError).status).toBe(status)
    }
  })

  it('reports a failed request as network_error', async () => {
    expect(await codeOf(fetchSession('', mockFetch(new TypeError('Failed to fetch'))))).toBe(
      'network_error',
    )
  })

  it('reports a non-JSON body as invalid_response', async () => {
    const html = new Response('<html>login</html>', { status: 200 })
    expect(await codeOf(fetchSession('', mockFetch(html)))).toBe('invalid_response')
  })
})

describe('parseSession (strict contract)', () => {
  it.each([
    ['null', null],
    ['an array', []],
    ['a string', 'yes'],
    ['no isAuthenticated', { user: USER }],
    ['isAuthenticated not boolean', { isAuthenticated: 'true', user: USER }],
    ['signed in without user', { isAuthenticated: true }],
    ['signed in with null user', { isAuthenticated: true, user: null }],
    ['user without sub', { isAuthenticated: true, user: { email: 'a@b.c' } }],
    ['empty sub', { isAuthenticated: true, user: { sub: '' } }],
    ['numeric sub', { isAuthenticated: true, user: { sub: 1 } }],
    ['email not string', { isAuthenticated: true, user: { sub: 'u', email: 1 } }],
    ['claims an array', { isAuthenticated: true, user: { sub: 'u', claims: [] } }],
    ['expiresAt a string', { isAuthenticated: true, user: { sub: 'u' }, expiresAt: '1' }],
    ['expiresAt NaN', { isAuthenticated: true, user: { sub: 'u' }, expiresAt: Number.NaN }],
  ])('rejects %s', (_label, body) => {
    expect(() => parseSession(body)).toThrow(SSOJetVueError)
  })

  it('ignores a user object when signed out', () => {
    expect(parseSession({ isAuthenticated: false, user: USER })).toEqual(SIGNED_OUT)
  })

  it('drops unknown top-level fields, including any token a backend leaks', () => {
    const s = parseSession({ ...SIGNED_IN, accessToken: 'secret', idToken: 'secret' })
    expect(JSON.stringify(s)).not.toContain('secret')
  })

  it('defaults claims to {}', () => {
    const s = parseSession({ isAuthenticated: true, user: { sub: 'u' } })
    expect(s).toEqual({ isAuthenticated: true, user: { sub: 'u', claims: {} } })
  })
})
