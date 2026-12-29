import { resolveAuth, resolveAuthOfPoll } from '../services/auth.service.js'
import type { AppServices, ResolvedAuthSession } from '../types/api.js'
import type { ContractRouteOptions } from './contract-route.js'

/** The `authenticate` option of `registerContractRoute`. */
export function requireSession(services: AppServices): ContractRouteOptions<ResolvedAuthSession> {
  return { authenticate: (request) => resolveAuth(services, request) }
}

/** As `requireSession`, for a route that an open page calls on a timer (`resolveAuthOfPoll`). */
export function requireSessionOfPoll(
  services: AppServices,
): ContractRouteOptions<ResolvedAuthSession> {
  return { authenticate: (request) => resolveAuthOfPoll(services, request) }
}
