import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { cyclerPathFromRandom } from '../../contract/cycler.js'
import {
  quoteDeliveryTrip,
  type ContractState,
  type DeliveryTripQuote,
  type DeliveryWeek,
} from '../../contract/delivery.js'
import { weekOf } from '../../contract/week.js'
import type { TradeDockRules } from '../../hub/trade-dock.js'
import { tradeTripCommitCredits } from '../../hub/trip.js'
import { expectDomainError } from '../../test-support/expect-domain-error.js'
import { quantityMap } from '../../test-support/quantity-map.js'
import { tradeTrip } from '../../test-support/trade-trips.js'
import type { DeliveryLine } from '../../trip/lines.js'
import { assertStationState, type StationBuildingState, type StationState } from '../state.js'
import {
  commitDeliveryTrip,
  deliveryTripStationRefusal,
  type DeliveryTripRules,
} from './delivery-trip.js'

/** A copy of `gameconfig/buildings.json`. */
const TRADE_DOCK: TradeDockRules = {
  buildingType: 'trade_dock',
  freighter: { cargoUnits: 500, moveSpeedUnitsPerMin: 300 },
  freighterSlots: {
    stat: 'max_active_freighters',
    base: 1,
    per_level_add_every_n_levels: 2,
    add_value: 1,
  },
  commissionRate: { stat: 'commission_rate', base: 0.06, per_level_add: -0.004 },
  minCommissionRate: 0,
}

const RULES: DeliveryTripRules = { tradeDock: TRADE_DOCK, minTradeDockLevel: 3 }

/** The week and path of ADR-0011, section 14: west to east, from (0, 3000) to (10000, 6000). */
const WEEK: DeliveryWeek = {
  ...weekOf(Date.UTC(2027, 0, 4)),
  path: cyclerPathFromRandom(
    (() => {
      const draws = [0.1, 0.25, 0.625]
      return () => draws.shift()!
    })(),
    { minX: 0, maxX: 10_000, minY: 0, maxY: 10_000 },
    100,
  ),
  hasSuccessor: false,
}

/** Wednesday 2027-01-06 at 12:00 UTC, the commit of ADR-0011, section 14. */
const AT = Date.UTC(2027, 0, 6, 12)

const MARS_PARTS: ContractState = {
  id: 'mars-station-parts',
  resourceId: 'station_parts',
  rewardPerUnit: 3_000,
  demandUnits: 800,
  committedUnits: 0,
}
const MOON_KITS: ContractState = {
  id: 'moon-rig-kits',
  resourceId: 'rig_kits',
  rewardPerUnit: 2_400,
  demandUnits: 800,
  committedUnits: 0,
}
const CONTRACTS = new Map([MARS_PARTS, MOON_KITS].map((contract) => [contract.id, contract]))

function building(buildingType: string, slotIndex: number, level: number): StationBuildingState {
  return { id: `b-${buildingType}`, buildingType, slotIndex, level, upgrade: null, job: null }
}

/** Ada's station of ADR-0011, section 14: a Trade Dock at level 3, and the goods to deliver. */
const ADA: StationState = {
  id: 'station-ada',
  playerId: 'player-ada',
  position: { x: 4_000, y: 5_000 },
  course: null,
  lastSimulatedAt: AT,
  buildings: [building('storage', 1, 1), building('trade_dock', 2, 3)],
  inventory: quantityMap([
    ['station_parts', 12],
    ['rig_kits', 5],
  ]),
  consumptionRemainders: new Map(),
  conditions: [],
  miningOperations: [],
  tradeTrips: [],
  walletCredits: 1_000,
  transitCredits: 0,
  vipUntil: null,
  waitingBuilds: [],
  waitingTrips: [],
  incomingCrates: [],
  asteroids: new Map(),
}

function deliver(contractId: string, quantity: number): DeliveryLine {
  return { side: 'deliver', contractId, quantity }
}

const ADA_LINES = [deliver(MARS_PARTS.id, 10), deliver(MOON_KITS.id, 5)]

function quoteAt(at: number, lines: readonly DeliveryLine[] = ADA_LINES): DeliveryTripQuote {
  const result = quoteDeliveryTrip(
    WEEK,
    CONTRACTS,
    lines,
    ADA.position,
    { speedUnitsPerMin: TRADE_DOCK.freighter.moveSpeedUnitsPerMin },
    at,
  )
  if (!result.ok) {
    throw new Error(`expected a quote, got ${JSON.stringify(result)}`)
  }
  return result.quote
}

describe('commitDeliveryTrip', () => {
  it('commits the delivery trip of ADR-0011, section 14', () => {
    const result = commitDeliveryTrip(
      ADA,
      AT,
      { id: 'trip-1', contractWeekId: 'week-1', quote: quoteAt(AT) },
      RULES,
    )

    expect(result.ok).toBe(true)
    if (!result.ok) {
      return
    }
    expect(result.trip).toEqual({
      id: 'trip-1',
      destination: 'cycler',
      contractWeekId: 'week-1',
      meetingPoint: expect.objectContaining({}) as object,
      launchedAt: AT,
      arriveAt: AT + 204_075,
      returnAt: AT + 408_150,
      phase: 'outbound',
      lines: [
        {
          side: 'deliver',
          contractId: MARS_PARTS.id,
          resourceId: 'station_parts',
          quantity: 10,
          totalCredits: 30_000,
          commissionCredits: 0,
        },
        {
          side: 'deliver',
          contractId: MOON_KITS.id,
          resourceId: 'rig_kits',
          quantity: 5,
          totalCredits: 12_000,
          commissionCredits: 0,
        },
      ],
    })
    expect(result.trip.meetingPoint.x).toBeCloseTo(3574.8, 1)
    expect(result.trip.meetingPoint.y).toBeCloseTo(4072.44, 1)
    expect(result.state.inventory).toEqual(
      quantityMap([
        ['station_parts', 2],
        ['rig_kits', 0],
      ]),
    )
    expect(result.state.walletCredits).toBe(1_000)
    expect(result.state.transitCredits).toBe(42_000)
    expect(result.state.tradeTrips).toEqual([result.trip])
    expect(() => assertStationState(result.state)).not.toThrow()
  })

  it('keeps the times and the meeting point of the quote', () => {
    const quote = quoteAt(AT)
    const result = commitDeliveryTrip(ADA, AT, { id: 't', contractWeekId: 'w', quote }, RULES)

    expect(result.ok && result.trip).toMatchObject({
      launchedAt: quote.meeting.departAt,
      arriveAt: quote.meeting.arriveAt,
      returnAt: quote.meeting.returnAt,
      meetingPoint: quote.meeting.meetingPoint,
    })
  })

  it('refuses a quote whose meeting departs at another instant', () => {
    expectDomainError(
      () =>
        commitDeliveryTrip(
          ADA,
          AT,
          { id: 't', contractWeekId: 'w', quote: quoteAt(AT - 1) },
          RULES,
        ),
      'invalid_contract_input',
    )
  })

  it('checks the station again', () => {
    const short: StationState = { ...ADA, inventory: quantityMap([['station_parts', 12]]) }
    expect(
      commitDeliveryTrip(short, AT, { id: 't', contractWeekId: 'w', quote: quoteAt(AT) }, RULES),
    ).toEqual({ ok: false, refusal: { code: 'insufficient_inventory', missing: { rig_kits: 5 } } })
  })

  it('moves exactly the reward to transit and keeps every invariant of the station', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 250 }),
        fc.integer({ min: 1, max: 250 }),
        fc.integer({ min: 0, max: 6 * 86_400_000 }),
        (parts, kits, offsetMs) => {
          const at = WEEK.opensAt + offsetMs
          const station: StationState = {
            ...ADA,
            lastSimulatedAt: at,
            inventory: quantityMap([
              ['station_parts', 250],
              ['rig_kits', 250],
            ]),
          }
          const quote = quoteAt(at, [deliver(MARS_PARTS.id, parts), deliver(MOON_KITS.id, kits)])
          const result = commitDeliveryTrip(
            station,
            at,
            { id: 't', contractWeekId: 'w', quote },
            RULES,
          )
          if (!result.ok) {
            return false
          }
          assertStationState(result.state)
          const credits = tradeTripCommitCredits(result.trip.lines)
          return (
            result.state.transitCredits === parts * 3_000 + kits * 2_400 &&
            credits.transitCredits === result.state.transitCredits &&
            credits.purchaseFromWalletCredits === 0 &&
            result.state.walletCredits === station.walletCredits &&
            result.state.inventory.get('station_parts') === 250 - parts &&
            result.state.inventory.get('rig_kits') === 250 - kits
          )
        },
      ),
    )
  })
})

describe('deliveryTripStationRefusal', () => {
  const lines = [
    { resourceId: 'station_parts', quantity: 10 },
    { resourceId: 'rig_kits', quantity: 5 },
  ]

  it('accepts the station of ADR-0011, section 14', () => {
    expect(deliveryTripStationRefusal(ADA, lines, RULES)).toBeNull()
  })

  it('locks contracts below the Trade Dock gate, and for a station without a Trade Dock', () => {
    const levelTwo: StationState = {
      ...ADA,
      buildings: [building('storage', 1, 1), building('trade_dock', 2, 2)],
    }
    const noDock: StationState = { ...ADA, buildings: [building('storage', 1, 1)] }
    const locked = { code: 'contract_locked', minTradeDockLevel: 3 }

    expect(deliveryTripStationRefusal(levelTwo, lines, RULES)).toEqual(locked)
    expect(deliveryTripStationRefusal(noDock, lines, RULES)).toEqual(locked)
    expect(deliveryTripStationRefusal(levelTwo, lines, { ...RULES, minTradeDockLevel: 2 })).toBe(
      null,
    )
  })

  it('counts a trip to a hub and a delivery trip alike as a freighter away', () => {
    const delivering = commitDeliveryTrip(
      ADA,
      AT,
      { id: 'd', contractWeekId: 'w', quote: quoteAt(AT, [deliver(MARS_PARTS.id, 1)]) },
      RULES,
    )
    if (!delivering.ok) {
      throw new Error('expected the first delivery to be accepted')
    }
    // Level 3 flies two freighters: one delivery trip and one trip to a hub leave none.
    const full: StationState = {
      ...delivering.state,
      tradeTrips: [
        ...delivering.state.tradeTrips,
        tradeTrip({ id: 'hub-trip', launchedAt: AT - 1_000, legMs: 60_000 }),
      ],
      transitCredits: delivering.state.transitCredits + 22_909,
    }

    expect(deliveryTripStationRefusal(delivering.state, lines.slice(1), RULES)).toBeNull()
    expect(deliveryTripStationRefusal(full, lines.slice(1), RULES)).toEqual({
      code: 'no_free_freighter',
      maxActiveFreighters: 2,
    })
  })

  it('refuses more units than one freighter carries, all lines together', () => {
    const rich: StationState = {
      ...ADA,
      inventory: quantityMap([
        ['station_parts', 400],
        ['rig_kits', 400],
      ]),
    }
    const full = [
      { resourceId: 'station_parts', quantity: 300 },
      { resourceId: 'rig_kits', quantity: 200 },
    ]

    expect(deliveryTripStationRefusal(rich, full, RULES)).toBeNull()
    expect(
      deliveryTripStationRefusal(
        rich,
        [full[0]!, { resourceId: 'rig_kits', quantity: 201 }],
        RULES,
      ),
    ).toEqual({ code: 'cargo_capacity_exceeded', cargoUnits: 500 })
  })

  it('refuses goods the station does not hold, with the units missing', () => {
    expect(
      deliveryTripStationRefusal(
        ADA,
        [
          { resourceId: 'station_parts', quantity: 15 },
          { resourceId: 'rig_kits', quantity: 5 },
        ],
        RULES,
      ),
    ).toEqual({ code: 'insufficient_inventory', missing: { station_parts: 3 } })
  })
})
