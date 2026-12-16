import { apiRoutes } from '@beltwork/contracts'
import { vi } from 'vitest'
import { routeResponse } from './apiResponses'
import { buildContractLeaderboardResponse, buildContractsResponse } from './contractResponses'
import {
  buildHubsResponse,
  buildPriceHistoryResponse,
  buildTradeQuoteResponse,
  buildTradeTrip,
} from './marketResponses'

/** The routes the market and contracts pages call, by method and path pattern. */
const MARKET_ROUTES = {
  listHubs: { method: 'GET', pattern: /^\/v1\/hubs$/ },
  listTrips: { method: 'GET', pattern: /^\/v1\/trade\/trips$/ },
  getWallet: { method: 'GET', pattern: /^\/v1\/wallet$/ },
  getPriceHistory: { method: 'GET', pattern: /^\/v1\/hubs\/[^/]+\/commodities\/[^/]+\/history$/ },
  createQuote: { method: 'POST', pattern: /^\/v1\/hubs\/[^/]+\/quotes$/ },
  commitTrip: { method: 'POST', pattern: /^\/v1\/trade\/trips$/ },
  listContracts: { method: 'GET', pattern: /^\/v1\/contracts$/ },
  getContractLeaderboard: { method: 'GET', pattern: /^\/v1\/contracts\/[^/]+\/leaderboard$/ },
  createDeliveryQuote: { method: 'POST', pattern: /^\/v1\/contracts\/quotes$/ },
} as const

export type MarketRouteName = keyof typeof MARKET_ROUTES

/** A request the stub received. */
export type MarketRequest = {
  route: MarketRouteName
  url: URL
  headers: Headers
  /** The JSON body, parsed, or `undefined` without one. */
  body: unknown
}

type MarketHandler = (request: MarketRequest) => Response | Promise<Response>

const DEFAULT_HANDLERS: Record<MarketRouteName, MarketHandler> = {
  listHubs: () => routeResponse(apiRoutes.hub.listHubs, 200, buildHubsResponse()),
  listTrips: () => routeResponse(apiRoutes.trade.listTrips, 200, { trips: [] }),
  getWallet: () =>
    routeResponse(apiRoutes.wallet.getWallet, 200, {
      balance_credits: 5_000,
      in_transit_credits: 0,
    }),
  getPriceHistory: () =>
    routeResponse(apiRoutes.hub.getPriceHistory, 200, buildPriceHistoryResponse()),
  createQuote: () => routeResponse(apiRoutes.hub.createQuote, 200, buildTradeQuoteResponse()),
  commitTrip: () =>
    routeResponse(apiRoutes.trade.commitTrip, 200, {
      trip: buildTradeTrip(),
      wallet: { balance_credits: 5_000, in_transit_credits: 897 },
    }),
  listContracts: () =>
    routeResponse(apiRoutes.contract.listContracts, 200, buildContractsResponse()),
  getContractLeaderboard: () =>
    routeResponse(apiRoutes.contract.getLeaderboard, 200, buildContractLeaderboardResponse()),
  createDeliveryQuote: () => {
    throw new Error('the test must answer the delivery quote')
  },
}

/**
 * Stubs `fetch` with the API of the market and contracts pages: each route answers with its
 * handler, by default a fixture of `marketResponses.ts` or `contractResponses.ts`; a delivery quote
 * has no default, since its times depend on the test's clock. Every request is recorded.
 *
 * @param handlers Handlers that replace the defaults.
 * @returns The `fetch` spy and the recorded requests, with a filter by route.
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
