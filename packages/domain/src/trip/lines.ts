/**
 * The lines of a freighter trip. A trip has one destination: a hub, with trade lines, or the week's
 * cycler, with delivery lines, never both (ADR-0011, section 7). `quoteTrip` refuses a delivery line
 * and `quoteDeliveryTrip` a trade line, both with `trip_mixed_destination`.
 */

/** Direction of a trade line, seen from the player: a sale to the hub or a purchase from it. */
export type TradeSide = 'sale' | 'purchase'

/**
 * Side of any line of a trip: `sale` and `purchase` go to a hub, `deliver` to the week's cycler.
 * The values of the `trade_side` column of `trade_trip_lines`.
 */
export const TRIP_LINE_SIDES = ['sale', 'purchase', 'deliver'] as const

/** A side from `TRIP_LINE_SIDES`. */
export type TripLineSide = (typeof TRIP_LINE_SIDES)[number]

/** One line of a trip to a hub, as the player confirmed it. */
export interface TradeLine {
  readonly resourceId: string
  readonly side: TradeSide
  /** Units, a whole number of at least 1. */
  readonly quantity: number
  /**
   * `limit_total_credits`: the least proceeds accepted for a sale, the highest cost accepted for
   * a purchase, in whole credits. Absent for an estimate, which binds nobody.
   */
  readonly limitTotalCredits?: number
}

/** One line of a trip to the cycler: goods for one contract of the current week. */
export interface DeliveryLine {
  readonly side: 'deliver'
  /** The contract the goods are for. */
  readonly contractId: string
  /** Units, a whole number of at least 1. */
  readonly quantity: number
}

/** Any line a trip request can carry. */
export type TripLine = TradeLine | DeliveryLine

/**
 * Tells a delivery line from a trade line.
 *
 * @param line A line of a trip request.
 * @returns `true` for a delivery line.
 */
export function isDeliveryLine(line: TripLine): line is DeliveryLine {
  return line.side === 'deliver'
}
