import { listApiRoutes, type RouteContract } from '@beltwork/contracts'
import type { FastifyRequest } from 'fastify'

/**
 * Key of a route as Fastify reports it on a request: the method and the path pattern.
 *
 * @param method HTTP method.
 * @param path Path pattern, with `:name` parameters.
 * @returns `"<METHOD> <path>"`.
 */
export function routeKey(method: string, path: string): string {
  return `${method} ${path}`
}

/**
 * Key of the route a request matched, for the hooks that look a route up by its contract.
 *
 * @param request The request, after routing.
 * @returns `"<METHOD> <path>"`, or `undefined` when no route matched (a `404`).
 */
export function requestRouteKey(request: FastifyRequest): string | undefined {
  const { method, url } = request.routeOptions
  return url === undefined ? undefined : routeKey(method.toString(), url)
}

/**
 * Lists the routes that answer a Server-Sent Events stream: those whose contract is `stream`.
 *
 * @param routes Route contracts. Defaults to every route of `apiRoutes`.
 * @returns Their `"<METHOD> <path>"` keys.
 */
export function streamRouteKeys(
  routes: readonly RouteContract[] = listApiRoutes().map(({ route }) => route),
): ReadonlySet<string> {
  return new Set(
    routes
      .filter((route) => route.stream === true)
      .map((route) => routeKey(route.method, route.path)),
  )
}
