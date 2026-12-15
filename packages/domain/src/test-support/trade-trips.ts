import type { TradeTrip, TradeTripLine } from '../hub/trip.js'

/**
 * The lines of the trip of ADR-0009, section 10: 100 metal plates sold for 46 332 credits with a
 * commission of 2 317, and 200 water bought for 21 106. The trip leaves 22 909 credits in transit.
 */
export const EXAMPLE_TRIP_LINES: readonly TradeTripLine[] = [
  {
    resourceId: 'metal_plates',
    side: 'sale',
    quantity: 100,
    totalCredits: 46_332,
    commissionCredits: 2_317,
  },
  {
    resourceId: 'water',
    side: 'purchase',
    quantity: 200,
    totalCredits: 21_106,
    commissionCredits: 0,
  },
]

/** What the lines of {@link EXAMPLE_TRIP_LINES} leave in transit. */
export const EXAMPLE_TRIP_TRANSIT_CREDITS = 22_909

/**
 * Builds an outbound trade trip for test fixtures, with two legs of one duration.
 *
 * @param fields The trip's id, launch instant and leg, and any field to replace. The lines
 *   default to {@link EXAMPLE_TRIP_LINES} and the hub to `moon_relay`.
 * @returns The trip.
 */
export function tradeTrip(
  fields: { readonly id: string; readonly launchedAt: number; readonly legMs: number } & Partial<
    Omit<TradeTrip, 'id' | 'launchedAt' | 'arriveAt' | 'returnAt'>
  >,
): TradeTrip {
  const { id, launchedAt, legMs, ...rest } = fields
  return {
    id,
    hubId: 'moon_relay',
    launchedAt,
    arriveAt: launchedAt + legMs,
    returnAt: launchedAt + 2 * legMs,
    phase: 'outbound',
    lines: EXAMPLE_TRIP_LINES,
    ...rest,
  }
}
