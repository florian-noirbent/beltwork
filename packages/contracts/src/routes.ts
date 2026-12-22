import { authRoutes } from './auth.js'
import { catalogRoutes } from './catalog.js'
import { chatRoutes } from './chat.js'
import { contractRoutes } from './contract.js'
import { healthRoutes } from './health.js'
import { hubRoutes } from './hub.js'
import { journalRoutes } from './journal.js'
import { leaderboardRoutes } from './leaderboard.js'
import { mapRoutes } from './map.js'
import { miningRoutes } from './mining.js'
import { objectiveRoutes } from './objectives.js'
import { productionRoutes } from './production.js'
import type { RouteContract } from './route.js'
import { stationRoutes } from './station.js'
import { streamRoutes } from './stream.js'
import { tradeRoutes } from './trade.js'
import { walletRoutes } from './wallet.js'

/**
 * Every route of the API, grouped by area. The API registers its handlers from these contracts,
 * and its contract test checks that the set of served routes equals this list.
 */
export const apiRoutes = {
  health: healthRoutes,
  auth: authRoutes,
  station: stationRoutes,
  production: productionRoutes,
  map: mapRoutes,
  mining: miningRoutes,
  journal: journalRoutes,
  catalog: catalogRoutes,
  wallet: walletRoutes,
  hub: hubRoutes,
  trade: tradeRoutes,
  contract: contractRoutes,
  leaderboard: leaderboardRoutes,
  objective: objectiveRoutes,
  chat: chatRoutes,
  stream: streamRoutes,
} as const satisfies Record<string, Record<string, RouteContract>>

/** Name of a route in `apiRoutes`, as `<area>.<route>`, for example `station.getStation`. */
export type ApiRouteName = {
  [Area in keyof typeof apiRoutes]: `${Area & string}.${keyof (typeof apiRoutes)[Area] & string}`
}[keyof typeof apiRoutes]

/**
 * Lists every route contract with its name.
 *
 * @returns One entry per route, in the order of `apiRoutes`.
 */
export function listApiRoutes(): Array<{ name: ApiRouteName; route: RouteContract }> {
  return Object.entries(apiRoutes).flatMap(([area, routes]) =>
    Object.entries(routes).map(([routeName, route]: [string, RouteContract]) => ({
      name: `${area}.${routeName}` as ApiRouteName,
      route,
    })),
  )
}
