// The published ESM file loads in Node (no window or document at import time,
// which is what server-side rendering needs) and exposes the public API.
import * as m from '../dist/index.js'

const want = [
  'createSSOJet',
  'provideSSOJet',
  'useAuth',
  'useUser',
  'createAuthGuard',
  'isLoginLoopDetected',
  'SignedIn',
  'SignedOut',
  'SignInButton',
  'SignOutButton',
  'ProtectedRoute',
  'SSOJetVueError',
  'SSOJET_KEY',
  'AUTO_LOGIN_KEY',
]
const missing = want.filter((n) => !(n in m))
if (missing.length) {
  console.error(`ESM build is missing: ${missing.join(', ')}`)
  process.exit(1)
}
if (typeof window !== 'undefined' || typeof document !== 'undefined') {
  console.error('check-esm must run in plain Node')
  process.exit(1)
}
console.log(`ESM OK: ${want.length} exports, imports without a DOM`)
