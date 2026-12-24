import type {
  DeliveryTripResponse,
  TradeTripCommitResponse,
  TradeTripResponse,
} from '@beltwork/contracts'
import type { FastifyInstance, LightMyRequestResponse } from 'fastify'
import { expect } from 'vitest'

/**
 * Requests of the trade and delivery routes. Each takes anything that holds the test server, such
 * as the `World` of a test file.
 */

type TradeRequestTarget = { readonly app: FastifyInstance }

/**
 * The trade routes are rate-limited per address, so a test that plays several clients gives each
 * its own IP address.
 */
type TradeRequestSender = { readonly cookie: string; readonly remoteAddress?: string }

/** None for the default address. */
function addressOf(sender: TradeRequestSender): { remoteAddress?: string } {
  return sender.remoteAddress === undefined ? {} : { remoteAddress: sender.remoteAddress }
}

/** Accepts any proceeds by default. */
export function sale(resourceId: string, quantity: number, limit = 0) {
  return { resource_id: resourceId, side: 'sale', quantity, limit_total_credits: limit } as const
}

/** Accepts any cost up to 100 000 000 credits by default. */
export function purchase(resourceId: string, quantity: number, limit = 100_000_000) {
  return {
    resource_id: resourceId,
    side: 'purchase',
    quantity,
    limit_total_credits: limit,
  } as const
}

export type TradeLineBody = ReturnType<typeof sale> | ReturnType<typeof purchase>

export function deliver(contractId: string, quantity: number) {
  return { side: 'deliver', contract_id: contractId, quantity } as const
}

/** The lines are sent without their limits. */
export function quoteTrade(
  target: TradeRequestTarget,
  sender: TradeRequestSender,
  hubId: string,
  lines: readonly Omit<TradeLineBody, 'limit_total_credits'>[],
): Promise<LightMyRequestResponse> {
  return target.app.inject({
    ...addressOf(sender),
    method: 'POST',
    url: `/v1/hubs/${hubId}/quotes`,
    headers: { cookie: sender.cookie },
    payload: {
      lines: lines.map(({ resource_id, side, quantity }) => ({ resource_id, side, quantity })),
    },
  })
}

export function commitTrade(
  target: TradeRequestTarget,
  sender: TradeRequestSender,
  hubId: string,
  lines: readonly TradeLineBody[],
  key?: string,
): Promise<LightMyRequestResponse> {
  return target.app.inject({
    ...addressOf(sender),
    method: 'POST',
    url: '/v1/trade/trips',
    headers: { cookie: sender.cookie, ...(key === undefined ? {} : { 'idempotency-key': key }) },
    payload: { hub_id: hubId, lines },
  })
}

/** The lines are any objects, so a test can send a sale line too. */
export function commitDelivery(
  target: TradeRequestTarget,
  sender: TradeRequestSender,
  lines: readonly object[],
  key?: string,
): Promise<LightMyRequestResponse> {
  return target.app.inject({
    ...addressOf(sender),
    method: 'POST',
    url: '/v1/trade/trips',
    headers: { cookie: sender.cookie, ...(key === undefined ? {} : { 'idempotency-key': key }) },
    payload: { destination: 'cycler', lines },
  })
}

export function quoteDelivery(
  target: TradeRequestTarget,
  sender: TradeRequestSender,
  lines: readonly { contract_id: string; quantity: number }[],
): Promise<LightMyRequestResponse> {
  return target.app.inject({
    ...addressOf(sender),
    method: 'POST',
    url: '/v1/contracts/quotes',
    headers: { cookie: sender.cookie },
    payload: { lines },
  })
}

/** With its body as the message. */
export function expectStatus(response: LightMyRequestResponse, status: number): void {
  expect(response.statusCode, response.body).toBe(status)
}

/** Narrowed to a trip to a hub. */
export async function committed(
  response: Promise<LightMyRequestResponse>,
): Promise<TradeTripCommitResponse & { trip: TradeTripResponse }> {
  const answered = await response
  expectStatus(answered, 200)
  const body = answered.json<TradeTripCommitResponse>()
  const { trip } = body
  if (trip.destination !== 'hub') {
    throw new Error(`expected a trip to a hub, got one to ${trip.destination}`)
  }
  return { ...body, trip }
}

/** Narrowed to a delivery trip. */
export async function delivered(
  response: Promise<LightMyRequestResponse>,
): Promise<TradeTripCommitResponse & { trip: DeliveryTripResponse }> {
  const answered = await response
  expectStatus(answered, 200)
  const body = answered.json<TradeTripCommitResponse>()
  const { trip } = body
  if (trip.destination !== 'cycler') {
    throw new Error(`expected a delivery trip, got one to ${trip.destination}`)
  }
  return { ...body, trip }
}
