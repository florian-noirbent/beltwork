import { WEEK_MS, weekOf } from '@beltwork/domain'

export const CONTRACTS_PATH = '/contracts'

/** Names a past week by a UTC date of it. */
export const CONTRACTS_WEEK_PARAM = 'week'

/** Opens the full board of one contract. */
export const CONTRACTS_BOARD_PARAM = 'board'

/** Names the destination of the trip builder. */
export const MARKET_DESTINATION_PARAM = 'destination'

/** The value of `MARKET_DESTINATION_PARAM` that opens the trip to the Aldrin Cycler. */
export const CYCLER_DESTINATION = 'cycler'

/** Names the contract of the first delivery line. */
export const MARKET_CONTRACT_PARAM = 'contract'

/** Older weeks stay readable by their address. */
const PAST_WEEKS_OFFERED = 8

/** Opens the trip builder with a delivery line for the contract. */
export function contractDeliveryPath(contractId: string): string {
  const query = new URLSearchParams({
    [MARKET_DESTINATION_PARAM]: CYCLER_DESTINATION,
    [MARKET_CONTRACT_PARAM]: contractId,
  })
  return `/market?${query.toString()}`
}

/** The UTC date of the week's Monday. */
export function contractWeekParam(opensAtMs: number): string {
  return new Date(opensAtMs).toISOString().slice(0, 10)
}

/** Newest first, without the current one. */
export function pastWeekOpenings(nowMs: number, count: number = PAST_WEEKS_OFFERED): number[] {
  const current = weekOf(Math.floor(nowMs))
  return Array.from({ length: count }, (_, index) => current.opensAt - (index + 1) * WEEK_MS)
}
