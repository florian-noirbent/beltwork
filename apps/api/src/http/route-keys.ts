import { listApiRoutes, type RouteContract } from '@beltwork/contracts'
import type { FastifyRequest } from 'fastify'

export function routeKey(method: string, path: string): string {
  return `${method} ${path}`
}

export function requestRouteKey(request: FastifyRequest): string | undefined {
  const { method, url } = request.routeOptions
  return url === undefined ? undefined : routeKey(method.toString(), url)
}

export function streamRouteKeys(
  routes: readonly RouteContract[] = listApiRoutes().map(({ route }) => route),
): ReadonlySet<string> {
  return new Set(
    routes
      .filter((route) => route.stream === true)
      .map((route) => routeKey(route.method, route.path)),
  )
}
