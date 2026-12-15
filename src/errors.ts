/**
 * Why something went wrong:
 * - `network_error`: the session request did not reach the backend (offline, CORS, DNS).
 * - `http_error`: the backend answered with an unexpected status (not 2xx, 401 or 403).
 * - `invalid_response`: the backend answered, but not with the session contract.
 * - `invalid_config`: an option to `createSSOJet()` is unusable, e.g. an unsafe `baseUrl`.
 * - `missing_provider`: a composable, component or guard was used without the SSOJet plugin.
 */
export type SSOJetVueErrorCode =
  | 'network_error'
  | 'http_error'
  | 'invalid_response'
  | 'invalid_config'
  | 'missing_provider'

export class SSOJetVueError extends Error {
  readonly code: SSOJetVueErrorCode
  /** HTTP status, for `http_error`. */
  readonly status: number | undefined

  constructor(
    code: SSOJetVueErrorCode,
    message: string,
    options?: { status?: number; cause?: unknown },
  ) {
    super(message, options?.cause === undefined ? undefined : { cause: options.cause })
    this.name = 'SSOJetVueError'
    this.code = code
    this.status = options?.status
  }
}
