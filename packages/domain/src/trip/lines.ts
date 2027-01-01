/**
 * A trip has one destination: a hub with trade lines, or the week's cycler with delivery lines,
 * never both (ADR-0011, section 7). A trip with a help crate is not ordered by lines (ADR-0023).
 */

/** Seen from the player. */
export type TradeSide = 'sale' | 'purchase'

/** The values of the `trade_side` column of `trade_trip_lines`. */
export const TRIP_LINE_SIDES = ['sale', 'purchase', 'deliver', 'help'] as const

export type TripLineSide = (typeof TRIP_LINE_SIDES)[number]

export interface TradeLine {
  readonly resourceId: string
  readonly side: TradeSide
  readonly quantity: number
  /**
   * The least proceeds accepted for a sale, or the highest cost accepted for a purchase. Absent for
   * an estimate.
   */
  readonly limitTotalCredits?: number
}

export interface DeliveryLine {
  readonly side: 'deliver'
  readonly contractId: string
  readonly quantity: number
}

export type TripLine = TradeLine | DeliveryLine

export function isDeliveryLine(line: TripLine): line is DeliveryLine {
  return line.side === 'deliver'
}
