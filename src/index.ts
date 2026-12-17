export {
  createSSOJet,
  provideSSOJet,
  SSOJET_KEY,
  type SSOJetGlobal,
  type SSOJetPlugin,
  useAuth,
  useUser,
} from './auth.js'
export { ProtectedRoute, SignedIn, SignedOut, SignInButton, SignOutButton } from './components.js'
export { SSOJetVueError, type SSOJetVueErrorCode } from './errors.js'
export { AUTO_LOGIN_KEY, isLoginLoopDetected } from './loop.js'
export {
  type AuthGuard,
  type AuthGuardOptions,
  createAuthGuard,
  type GuardRoute,
} from './router.js'
export type {
  LoginOptions,
  LogoutOptions,
  SessionResponse,
  SSOJetAuth,
  SSOJetOptions,
  SSOJetUser,
} from './types.js'
export type { LogoutMethod } from './url.js'
