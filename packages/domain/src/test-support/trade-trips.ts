import type { Point } from '../geometry/point.js'
import type { DeliveryTrip, DeliveryTripLine, HubTradeTrip, HubTradeTripLine } from '../hub/trip.js'

/**
 * The lines of the trip of ADR-0009, section 10: 100 metal plates sold for 46 332 credits with a
 * commission of 2 317, and 200 water bought for 21 106. The trip leaves 22 909 credits in transit.
 */
export const EXAMPLE_TRIP_LINES: readonly HubTradeTripLine[] = [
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
 * The lines of the delivery trip of ADR-0011, section 14: 10 station parts for the Mars contract at
 * 3 000 credits per unit and 5 rig kits for the Moon contract at 2 400, a reward of 42 000.
 */
export const EXAMPLE_DELIVERY_LINES: readonly DeliveryTripLine[] = [
  {
    side: 'deliver',
    contractId: 'contract-mars-station-parts',
    resourceId: 'station_parts',
    quantity: 10,
    totalCredits: 30_000,
    commissionCredits: 0,
  },
  {
    side: 'deliver',
    contractId: 'contract-moon-rig-kits',
    resourceId: 'rig_kits',
    quantity: 5,
    totalCredits: 12_000,
    commissionCredits: 0,
  },
]

/** What the lines of {@link EXAMPLE_DELIVERY_LINES} leave in transit: their reward. */
export const EXAMPLE_DELIVERY_REWARD_CREDITS = 42_000

/** The meeting point of ADR-0011, section 14. */
export const EXAMPLE_MEETING_POINT: Point = { x: 3574.8, y: 4072.44 }

/**
 * Builds an outbound trade trip for test fixtures, with two legs of one duration.
 *
 * @param fields The trip's id, launch instant and leg, and any field to replace. The lines
 *   default to {@link EXAMPLE_TRIP_LINES} and the hub to `moon_relay`.
 * @returns The trip.
 */
export function tradeTrip(
  fields: { readonly id: string; readonly launchedAt: number; readonly legMs: number } & Partial<
    Omit<HubTradeTrip, 'id' | 'launchedAt' | 'arriveAt' | 'returnAt' | 'destination'>
  >,
): HubTradeTrip {
  const { id, launchedAt, legMs, ...rest } = fields
  return {
    id,
    destination: 'hub',
    hubId: 'moon_relay',
    launchedAt,
    arriveAt: launchedAt + legMs,
    returnAt: launchedAt + 2 * legMs,
    phase: 'outbound',
    lines: EXAMPLE_TRIP_LINES,
    ...rest,
  }
}

/**
 * Builds an outbound delivery trip for test fixtures. Its two legs may differ, as those of a trip
 * that met a moving cycler do.
 *
 * @param fields The trip's id, launch instant and the durations of its outbound and return legs,
 *   and any field to replace. The lines default to {@link EXAMPLE_DELIVERY_LINES}, the meeting
 *   point to {@link EXAMPLE_MEETING_POINT} and the contract week to `week-2027-01-04`.
 * @returns The trip.
 */
export function deliveryTrip(
  fields: {
    readonly id: string
    readonly launchedAt: number
    readonly outMs: number
    readonly backMs: number
  } & Partial<Omit<DeliveryTrip, 'id' | 'launchedAt' | 'arriveAt' | 'returnAt' | 'destination'>>,
): DeliveryTrip {
  const { id, launchedAt, outMs, backMs, ...rest } = fields
  return {
    id,
    destination: 'cycler',
    contractWeekId: 'week-2027-01-04',
    meetingPoint: EXAMPLE_MEETING_POINT,
    launchedAt,
    arriveAt: launchedAt + outMs,
    returnAt: launchedAt + outMs + backMs,
    phase: 'outbound',
    lines: EXAMPLE_DELIVERY_LINES,
    ...rest,
  }
}
