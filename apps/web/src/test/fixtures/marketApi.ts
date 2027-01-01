import { apiRoutes } from '@beltwork/contracts'
import { vi } from 'vitest'
import { routeResponse } from './apiResponses'
import { buildContractLeaderboardResponse, buildContractsResponse } from './contractResponses'
import { buildHelpResponse, buildOpenHelpRequest } from './helpResponses'
import {
  buildHelpTrip,
  buildHubsResponse,
  buildPriceHistoryResponse,
  buildTradeTrip,
} from './marketResponses'

const MARKET_ROUTES = {
  listHubs: { method: 'GET', pattern: /^\/v1\/hubs$/ },
  listTrips: { method: 'GET', pattern: /^\/v1\/trade\/trips$/ },
  getPriceHistory: { method: 'GET', pattern: /^\/v1\/hubs\/[^/]+\/commodities\/[^/]+\/history$/ },
  commitTrip: { method: 'POST', pattern: /^\/v1\/trade\/trips$/ },
  listContracts: { method: 'GET', pattern: /^\/v1\/contracts$/ },
  getContractLeaderboard: { method: 'GET', pattern: /^\/v1\/contracts\/[^/]+\/leaderboard$/ },
  getHelp: { method: 'GET', pattern: /^\/v1\/help$/ },
  requestHelp: { method: 'POST', pattern: /^\/v1\/help\/request$/ },
  withdrawHelp: { method: 'DELETE', pattern: /^\/v1\/help\/request$/ },
  sendHelp: { method: 'POST', pattern: /^\/v1\/help\/requests\/[^/]+\/send$/ },
} as const

type MarketRouteName = keyof typeof MARKET_ROUTES

type MarketRequest = {
  route: MarketRouteName
  url: URL
  headers: Headers
  /** Parsed, or `undefined` without one. */
  body: unknown
}

type MarketHandler = (request: MarketRequest) => Response | Promise<Response>

const DEFAULT_HANDLERS: Record<MarketRouteName, MarketHandler> = {
  listHubs: () => routeResponse(apiRoutes.hub.listHubs, 200, buildHubsResponse()),
  listTrips: () => routeResponse(apiRoutes.trade.listTrips, 200, { trips: [] }),
  getPriceHistory: () =>
    routeResponse(apiRoutes.hub.getPriceHistory, 200, buildPriceHistoryResponse()),
  commitTrip: () =>
    routeResponse(apiRoutes.trade.commitTrip, 200, {
      trip: buildTradeTrip(),
      wallet: { balance_credits: 5_000, in_transit_credits: 897 },
    }),
  listContracts: () =>
    routeResponse(apiRoutes.contract.listContracts, 200, buildContractsResponse()),
  getContractLeaderboard: () =>
    routeResponse(apiRoutes.contract.getLeaderboard, 200, buildContractLeaderboardResponse()),
  getHelp: () => routeResponse(apiRoutes.help.getHelp, 200, buildHelpResponse()),
  requestHelp: () =>
    routeResponse(
      apiRoutes.help.createRequest,
      200,
      buildHelpResponse({ options: [], request: buildOpenHelpRequest() }),
    ),
  withdrawHelp: () => routeResponse(apiRoutes.help.withdrawRequest, 200, buildHelpResponse()),
  sendHelp: () =>
    routeResponse(apiRoutes.help.sendHelp, 200, {
      trip: buildHelpTrip(),
      reputation: 3_200,
      belt_reputation: 3_200,
    }),
}

/**
 * Each route answers with its handler, by default a fixture. Every request is recorded.
 */
export function stubMarketApi(handlers: Partial<Record<MarketRouteName, MarketHandler>> = {}) {
  const requests: MarketRequest[] = []
  const spy = vi.spyOn(window, 'fetch').mockImplementation(async (input, init) => {
    const url = new URL(String(input))
    const method = init?.method ?? 'GET'
    const route = (Object.keys(MARKET_ROUTES) as MarketRouteName[]).find(
      (name) =>
        MARKET_ROUTES[name].method === method && MARKET_ROUTES[name].pattern.test(url.pathname),
    )
    if (route === undefined) {
      throw new Error(`no market route for ${method} ${url.pathname}`)
    }
    const request: MarketRequest = {
      route,
      url,
      headers: new Headers(init?.headers),
      body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined,
    }
    requests.push(request)
    return (handlers[route] ?? DEFAULT_HANDLERS[route])(request)
  })
  return {
    spy,
    requests,
    requestsTo: (route: MarketRouteName) => requests.filter((request) => request.route === route),
  }
}
