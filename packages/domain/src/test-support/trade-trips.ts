import type { Point } from '../geometry/point.js'
import type { DeliveryTrip, DeliveryTripLine, HubTradeTrip, HubTradeTripLine } from '../hub/trip.js'

/** ADR-0009, section 10: 100 metal plates sold and 200 water bought. */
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

/** What {@link EXAMPLE_TRIP_LINES} leaves in transit. */
export const EXAMPLE_TRIP_TRANSIT_CREDITS = 22_909

/**
 * ADR-0011, section 14: 10 station parts for the Mars contract and 5 rig kits for the Moon
 * contract.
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

export const EXAMPLE_DELIVERY_REWARD_CREDITS = 42_000

/** ADR-0011, section 14. */
const EXAMPLE_MEETING_POINT: Point = { x: 3574.8, y: 4072.44 }

/** Outbound, with two legs of one duration. */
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

/** Outbound. Its two legs may differ, as those of a trip that met a moving cycler do. */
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
