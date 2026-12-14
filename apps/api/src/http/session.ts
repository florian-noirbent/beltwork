import { resolveAuth } from '../services/auth.service.js'
import type { AppServices, ResolvedAuthSession } from '../types/api.js'
import type { ContractRouteOptions } from './contract-route.js'

/**
 * Option of `registerContractRoute` for a route that needs a session: the session is resolved
 * from the cookie before any input is read, a request without one answers `401 unauthorized`,
 * and the handler gets it as `input.auth`.
 *
 * @param services App services.
 * @returns The `authenticate` option.
 */
export function requireSession(services: AppServices): ContractRouteOptions<ResolvedAuthSession> {
  return { authenticate: (request) => resolveAuth(services, request) }
}
