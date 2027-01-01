import { authRoutes } from './auth.js'
import { catalogRoutes } from './catalog.js'
import { chatRoutes } from './chat.js'
import { chatModerationRoutes } from './chat-moderation.js'
import { contractRoutes } from './contract.js'
import { healthRoutes } from './health.js'
import { helpRoutes } from './help.js'
import { hubRoutes } from './hub.js'
import { journalRoutes } from './journal.js'
import { leaderboardRoutes } from './leaderboard.js'
import { mapRoutes } from './map.js'
import { miningRoutes } from './mining.js'
import { objectiveRoutes } from './objectives.js'
import { presenceRoutes } from './presence.js'
import { productionRoutes } from './production.js'
import type { RouteContract } from './route.js'
import { shopRoutes } from './shop.js'
import { siteRoutes } from './site.js'
import { stationRoutes } from './station.js'
import { streamRoutes } from './stream.js'
import { tradeRoutes } from './trade.js'
import { walletRoutes } from './wallet.js'

/**
 * Every route of the API, grouped by area. A test checks that the served routes equal this list.
 */
export const apiRoutes = {
  health: healthRoutes,
  auth: authRoutes,
  station: stationRoutes,
  production: productionRoutes,
  map: mapRoutes,
  mining: miningRoutes,
  journal: journalRoutes,
  presence: presenceRoutes,
  catalog: catalogRoutes,
  wallet: walletRoutes,
  hub: hubRoutes,
  trade: tradeRoutes,
  contract: contractRoutes,
  help: helpRoutes,
  leaderboard: leaderboardRoutes,
  objective: objectiveRoutes,
  shop: shopRoutes,
  site: siteRoutes,
  chat: chatRoutes,
  chatModeration: chatModerationRoutes,
  stream: streamRoutes,
} as const satisfies Record<string, Record<string, RouteContract>>

/** `<area>.<route>`, such as `station.getStation`. */
type ApiRouteName = {
  [Area in keyof typeof apiRoutes]: `${Area & string}.${keyof (typeof apiRoutes)[Area] & string}`
}[keyof typeof apiRoutes]

export function listApiRoutes(): Array<{ name: ApiRouteName; route: RouteContract }> {
  return Object.entries(apiRoutes).flatMap(([area, routes]) =>
    Object.entries(routes).map(([routeName, route]: [string, RouteContract]) => ({
      name: `${area}.${routeName}` as ApiRouteName,
      route,
    })),
  )
}
