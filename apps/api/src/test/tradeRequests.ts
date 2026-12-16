import type {
  DeliveryTripResponse,
  TradeTripCommitResponse,
  TradeTripResponse,
} from '@beltwork/contracts'
import type { FastifyInstance, LightMyRequestResponse } from 'fastify'
import { expect } from 'vitest'

/**
 * Requests of the trade and delivery routes (`POST /v1/hubs/:hubId/quotes`, `POST /v1/trade/trips`
 * and `POST /v1/contracts/quotes`) with their bodies, shared by the tests that send them. Each
 * takes anything that holds the test server, such as the `World` of a test file.
 */

/** Anything that holds the test server. */
export type TradeRequestTarget = { readonly app: FastifyInstance }

/**
 * A player who sends requests: the `cookie` of their session and, optionally, the IP address the
 * requests come from. The trade routes are rate-limited per address (the `trade` budget), so a
 * test that plays several clients gives each its own address, as real players have.
 */
export type TradeRequestSender = { readonly cookie: string; readonly remoteAddress?: string }

/** The `remoteAddress` option of `inject` for a sender, or none for the default address. */
function addressOf(sender: TradeRequestSender): { remoteAddress?: string } {
  return sender.remoteAddress === undefined ? {} : { remoteAddress: sender.remoteAddress }
}

/** A sale line of a request, which accepts any proceeds by default. */
export function sale(resourceId: string, quantity: number, limit = 0) {
  return { resource_id: resourceId, side: 'sale', quantity, limit_total_credits: limit } as const
}

/** A purchase line of a request, which accepts any cost up to 100 000 000 credits by default. */
export function purchase(resourceId: string, quantity: number, limit = 100_000_000) {
  return {
    resource_id: resourceId,
    side: 'purchase',
    quantity,
    limit_total_credits: limit,
  } as const
}

/** A sale or purchase line of a request. */
export type TradeLineBody = ReturnType<typeof sale> | ReturnType<typeof purchase>

/** A delivery line of a request. */
export function deliver(contractId: string, quantity: number) {
  return { side: 'deliver', contract_id: contractId, quantity } as const
}

/**
 * `POST /v1/hubs/:hubId/quotes` for lines without their limits.
 *
 * @param target The test server.
 * @param sender The player.
 * @param hubId The hub.
 * @param lines The lines; a limit, if any, is left out of the body.
 * @returns The response.
 */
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

/**
 * `POST /v1/trade/trips` to a hub.
 *
 * @param target The test server.
 * @param sender The player.
 * @param hubId The hub.
 * @param lines The lines.
 * @param key An `Idempotency-Key`, or none.
 * @returns The response.
 */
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

/**
 * `POST /v1/trade/trips` with the destination `cycler`. The lines are any objects, so a test can
 * send a sale line too.
 *
 * @param target The test server.
 * @param sender The player.
 * @param lines The lines.
 * @param key An `Idempotency-Key`, or none.
 * @returns The response.
 */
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

/**
 * `POST /v1/contracts/quotes`.
 *
 * @param target The test server.
 * @param sender The player.
 * @param lines The contracts and quantities.
 * @returns The response.
 */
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

/** Asserts the status of a response, with its body as the message. */
export function expectStatus(response: LightMyRequestResponse, status: number): void {
  expect(response.statusCode, response.body).toBe(status)
}

/**
 * The body of a committed trip to a hub, its trip narrowed to a trip to a hub.
 *
 * @param response A commit that must answer 200.
 * @returns The body.
 */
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

/**
 * The body of a committed delivery trip, its trip narrowed to a delivery trip.
 *
 * @param response A commit that must answer 200.
 * @returns The body.
 */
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
