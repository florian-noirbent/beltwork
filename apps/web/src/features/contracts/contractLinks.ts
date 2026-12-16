import { WEEK_MS, weekOf } from '@beltwork/domain'

/**
 * The addresses of the contracts page and of the trip to the Aldrin Cycler, and the weeks the
 * page offers.
 */

/** The route of the contracts page. */
export const CONTRACTS_PATH = '/contracts'

/** The query parameter of the contracts page that names a past week by a UTC date of it. */
export const CONTRACTS_WEEK_PARAM = 'week'

/** The query parameter of the contracts page that opens the full board of one contract. */
export const CONTRACTS_BOARD_PARAM = 'board'

/** The query parameter of the market page that names the destination of the trip builder. */
export const MARKET_DESTINATION_PARAM = 'destination'

/** The value of `MARKET_DESTINATION_PARAM` that opens the trip to the Aldrin Cycler. */
export const CYCLER_DESTINATION = 'cycler'

/** The query parameter of the market page that names the contract of the first delivery line. */
export const MARKET_CONTRACT_PARAM = 'contract'

/**
 * How many past weeks the week selector offers. A setting of the page, not a game rule: older
 * weeks stay readable by their address.
 */
export const PAST_WEEKS_OFFERED = 8

/**
 * The address that opens the trip builder for the cycler with a delivery line for a contract.
 *
 * @param contractId The contract.
 * @returns `/market?destination=cycler&contract=<id>`.
 */
export function contractDeliveryPath(contractId: string): string {
  const query = new URLSearchParams({
    [MARKET_DESTINATION_PARAM]: CYCLER_DESTINATION,
    [MARKET_CONTRACT_PARAM]: contractId,
  })
  return `/market?${query.toString()}`
}

/**
 * The `week` value of a week: the UTC date of its Monday.
 *
 * @param opensAtMs The week's `opensAt`.
 * @returns `YYYY-MM-DD`.
 */
export function contractWeekParam(opensAtMs: number): string {
  return new Date(opensAtMs).toISOString().slice(0, 10)
}

/**
 * The weeks before the current one that the selector offers, newest first.
 *
 * @param nowMs The browser's clock.
 * @param count How many weeks.
 * @returns The `opensAt` of each week.
 */
export function pastWeekOpenings(nowMs: number, count: number = PAST_WEEKS_OFFERED): number[] {
  const current = weekOf(Math.floor(nowMs))
  return Array.from({ length: count }, (_, index) => current.opensAt - (index + 1) * WEEK_MS)
}
