import { GatewayError } from '../gateway'

/**
 * Whether Hermes refused a request for a param it doesn't know yet (`key`):
 * an older Hermes rejects an unknown key at admission, and the caller sends
 * again without it. Shared by `cwd_explicit` on `session.create` and
 * `refresh` on the model catalog (desktop#1350).
 */
export function refusesUnknownParam(error: unknown, key: string): boolean {
  const text = `${error instanceof Error ? error.message : String(error)} ${error instanceof GatewayError ? (error.detail ?? '') : ''}`.toLowerCase()
  if (!text.includes(key.toLowerCase())) return false
  if (error instanceof GatewayError) return error.code === 4000 || error.code === 4001 || error.reason === 'invalid_params'
  return text.includes('invalid params') || text.includes('invalid_params') || text.includes('extra inputs')
}
