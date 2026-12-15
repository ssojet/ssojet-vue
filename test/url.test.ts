import { describe, expect, it } from 'vitest'
import { SSOJetVueError } from '../src/errors.js'
import { buildUrl, normalizeBaseUrl, safeReturnTo } from '../src/url.js'

describe('normalizeBaseUrl', () => {
  it.each([
    [undefined, ''],
    ['', ''],
    ['  ', ''],
    ['/api', '/api'],
    ['/api/', '/api'],
    ['https://api.example.com', 'https://api.example.com'],
    ['https://api.example.com/', 'https://api.example.com'],
    ['https://api.example.com/v1/', 'https://api.example.com/v1'],
    ['http://localhost:8787', 'http://localhost:8787'],
  ])('accepts %j as %j', (input, expected) => {
    expect(normalizeBaseUrl(input)).toBe(expected)
  })

  it.each([
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    'file:///etc/passwd',
    'ftp://example.com',
    '//evil.example',
    '/\\evil.example',
    'api',
    'https://user:pass@api.example.com',
    'https://api.example.com/?next=x',
    'https://api.example.com/#x',
  ])('refuses %j with invalid_config', (input) => {
    try {
      normalizeBaseUrl(input)
      expect.unreachable('should have thrown')
    } catch (e) {
      expect(e).toBeInstanceOf(SSOJetVueError)
      expect((e as SSOJetVueError).code).toBe('invalid_config')
    }
  })
})

describe('safeReturnTo (open-redirect protection)', () => {
  it.each(['/', '/dashboard', '/a/b?x=1#y', '/settings?tab=sso'])('keeps %j', (v) => {
    expect(safeReturnTo(v)).toBe(v)
  })

  it.each([
    'https://evil.example',
    '//evil.example',
    '//evil.example/path',
    '/\\evil.example',
    '\\\\evil.example',
    'javascript:alert(1)',
    'dashboard',
    '/ok\nSet-Cookie: x',
    '/ok\u0000',
    '',
  ])('replaces %j with the fallback', (v) => {
    expect(safeReturnTo(v, '/home')).toBe('/home')
  })
})

describe('buildUrl', () => {
  it('encodes parameters and drops empty ones', () => {
    expect(
      buildUrl('', '/auth/login', { returnTo: '/a b?x=1&y=2', login_hint: '', x: undefined }),
    ).toBe('/auth/login?returnTo=%2Fa+b%3Fx%3D1%26y%3D2')
  })

  it('prefixes the base URL', () => {
    expect(buildUrl('https://api.example.com', '/auth/logout', {})).toBe(
      'https://api.example.com/auth/logout',
    )
  })
})
