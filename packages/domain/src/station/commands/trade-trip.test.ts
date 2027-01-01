import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { TradeDockRules } from '../../hub/trade-dock.js'
import {
  quoteTrip,
  tradeTripCommitCredits,
  type HubState,
  type TradeLine,
  type TripQuote,
} from '../../hub/trip.js'
import { quantityMap } from '../../test-support/quantity-map.js'
import { testStationRules } from '../../test-support/station-rules.js'
import { tradeTrip } from '../../test-support/trade-trips.js'
import { assertStationState, type StationBuildingState, type StationState } from '../state.js'
import {
  commitTradeTrip,
  tradeTripLegMs,
  tradeTripStationRefusal,
  type TradeTripRules,
} from './trade-trip.js'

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

const RULES: TradeTripRules = { tradeDock: TRADE_DOCK, storage: testStationRules.storage }

const AT = 36_000_000
const LEG_MS = 900_000

function building(buildingType: string, slotIndex: number, level: number): StationBuildingState {
  return { id: `b-${buildingType}`, buildingType, slotIndex, level, upgrade: null, job: null }
}

/**
 * Ada's station of ADR-0009, section 10: a Trade Dock at level 1, storage at level 1 (60 m3), 100
 * metal plates and 10 000 credits.
 */
const ADA: StationState = {
  id: 'station-ada',
  playerId: 'player-ada',
  position: { x: 3300, y: 400 },
  course: null,
  lastSimulatedAt: AT,
  buildings: [building('storage', 1, 1), building('trade_dock', 2, 1)],
  inventory: quantityMap([['metal_plates', 100]]),
  consumptionRemainders: new Map(),
  conditions: [],
  miningOperations: [],
  tradeTrips: [],
  walletCredits: 10_000,
  transitCredits: 0,
  vipUntil: null,
  waitingBuilds: [],
  waitingTrips: [],
  incomingCrates: [],
  asteroids: new Map(),
}

/** `moon_relay` of ADR-0009, section 10, both stocks at their targets. */
const MOON_RELAY: HubState = new Map([
  [
    'metal_plates',
    {
      parameters: {
        targetStock: 2_000,
        maxStock: 4_000,
        basePrice: 500,
        elasticity: 1,
        spread: 0.1,
      },
      stock: 2_000,
    },
  ],
  [
    'water',
    {
      parameters: {
        targetStock: 10_000,
        maxStock: 20_000,
        basePrice: 100,
        elasticity: 0.5,
        spread: 0.1,
      },
      stock: 10_000,
    },
  ],
])

const ADA_LINES: readonly TradeLine[] = [
  { resourceId: 'metal_plates', side: 'sale', quantity: 100, limitTotalCredits: 46_000 },
  { resourceId: 'water', side: 'purchase', quantity: 200, limitTotalCredits: 21_500 },
]

function quoteOf(lines: readonly TradeLine[], hub: HubState = MOON_RELAY, rate = 0.05): TripQuote {
  const result = quoteTrip(hub, lines, rate)
  if (!result.ok) {
    throw new Error(`expected a quote, got ${JSON.stringify(result)}`)
  }
  return result.quote
}

describe('tradeTripLegMs', () => {
  it('flies 4 500 units at 300 units per minute in 15 minutes, as in ADR-0009, section 10', () => {
    expect(tradeTripLegMs(ADA.position, { x: 6000, y: 4000 }, TRADE_DOCK.freighter)).toBe(LEG_MS)
  })
})

describe('commitTradeTrip', () => {
  it('commits the trip of ADR-0009, section 10', () => {
    const result = commitTradeTrip(
      ADA,
      AT,
      { id: 'trip-1', hubId: 'moon_relay', legMs: LEG_MS, quote: quoteOf(ADA_LINES) },
      RULES,
    )

    expect(result).toEqual({
      ok: true,
      trip: {
        id: 'trip-1',
        destination: 'hub',
        hubId: 'moon_relay',
        launchedAt: AT,
        arriveAt: AT + LEG_MS,
        returnAt: AT + 2 * LEG_MS,
        phase: 'outbound',
        lines: [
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
        ],
      },
      state: expect.objectContaining({
        inventory: quantityMap([['metal_plates', 0]]),
        walletCredits: 10_000,
        transitCredits: 22_909,
      }) as StationState,
    })
    if (result.ok) {
      expect(result.state.tradeTrips).toEqual([result.trip])
      expect(() => assertStationState(result.state)).not.toThrow()
    }
  })

  it('pays from the wallet what the proceeds do not cover, and leaves nothing in transit', () => {
    const quote = quoteOf([{ resourceId: 'water', side: 'purchase', quantity: 50 }])
    const result = commitTradeTrip(ADA, AT, { id: 't', hubId: 'h', legMs: LEG_MS, quote }, RULES)

    const cost = quote.purchaseCostCredits
    expect(result.ok && result.state.walletCredits).toBe(10_000 - cost)
    expect(result.ok && result.state.transitCredits).toBe(0)
  })

  it('refuses a purchase the proceeds and the wallet cannot pay, with the credits missing', () => {
    const poor: StationState = { ...ADA, walletCredits: 100 }
    const quote = quoteOf([{ resourceId: 'water', side: 'purchase', quantity: 50 }])

    expect(commitTradeTrip(poor, AT, { id: 't', hubId: 'h', legMs: LEG_MS, quote }, RULES)).toEqual(
      {
        ok: false,
        refusal: { code: 'insufficient_funds', missingCredits: quote.purchaseCostCredits - 100 },
      },
    )
  })

  it('checks the station before the wallet', () => {
    const broke: StationState = { ...ADA, walletCredits: 0, buildings: [building('storage', 1, 1)] }
    const quote = quoteOf([{ resourceId: 'water', side: 'purchase', quantity: 50 }])

    expect(
      commitTradeTrip(broke, AT, { id: 't', hubId: 'h', legMs: LEG_MS, quote }, RULES),
    ).toEqual({ ok: false, refusal: { code: 'trade_dock_required' } })
  })

  it('keeps every invariant of the station and moves exactly the credits of the commit', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 500 }),
        fc.integer({ min: 1, max: 500 }),
        fc.integer({ min: 0, max: 200_000 }),
        (sold, bought, wallet) => {
          const station: StationState = {
            ...ADA,
            buildings: [building('storage', 1, 3), building('trade_dock', 2, 1)],
            inventory: quantityMap([['metal_plates', 500]]),
            walletCredits: wallet,
          }
          const quote = quoteOf([
            { resourceId: 'metal_plates', side: 'sale', quantity: sold },
            { resourceId: 'water', side: 'purchase', quantity: bought },
          ])
          const result = commitTradeTrip(
            station,
            AT,
            { id: 't', hubId: 'h', legMs: LEG_MS, quote },
            RULES,
          )
          const credits = tradeTripCommitCredits(quote.lines)
          if (credits.purchaseFromWalletCredits > wallet) {
            expect(result.ok).toBe(false)
            return
          }
          if (!result.ok) {
            throw new Error(JSON.stringify(result.refusal))
          }
          expect(() => assertStationState(result.state)).not.toThrow()
          expect(result.state.walletCredits + result.state.transitCredits).toBe(
            wallet +
              credits.grossProceedsCredits -
              credits.commissionCredits -
              quote.purchaseCostCredits,
          )
          expect(result.state.inventory.get('metal_plates')).toBe(500 - sold)
        },
      ),
    )
  })
})

describe('tradeTripStationRefusal', () => {
  const sale = { resourceId: 'metal_plates', side: 'sale', quantity: 100 } as const
  const purchase = { resourceId: 'water', side: 'purchase', quantity: 200 } as const

  it('accepts the trip of ADR-0009, section 10', () => {
    expect(tradeTripStationRefusal(ADA, [sale, purchase], RULES)).toBeNull()
  })

  it('needs a built Trade Dock: none, or one still under construction, refuses', () => {
    const none = { ...ADA, buildings: [building('storage', 1, 1)] }
    const underConstruction = {
      ...ADA,
      buildings: [
        building('storage', 1, 1),
        { ...building('trade_dock', 2, 0), upgrade: { startedAt: AT - 1, finishAt: AT + 1 } },
      ],
    }
    expect(tradeTripStationRefusal(none, [sale], RULES)).toEqual({ code: 'trade_dock_required' })
    expect(tradeTripStationRefusal(underConstruction, [sale], RULES)).toEqual({
      code: 'trade_dock_required',
    })
  })

  it('needs a free freighter: the active trips use them, a completed trip does not', () => {
    const away = tradeTrip({ id: 'away', launchedAt: AT - 10, legMs: LEG_MS })
    const home = { ...tradeTrip({ id: 'home', launchedAt: AT - 3 * LEG_MS, legMs: LEG_MS }) }
    const busy: StationState = { ...ADA, tradeTrips: [away], transitCredits: 22_909 }
    const free: StationState = { ...ADA, tradeTrips: [{ ...home, phase: 'completed' }] }

    expect(tradeTripStationRefusal(busy, [sale], RULES)).toEqual({
      code: 'no_free_freighter',
      maxActiveFreighters: 1,
    })
    expect(tradeTripStationRefusal(free, [sale], RULES)).toBeNull()
    // Level 3 gives a second freighter.
    const level3: StationState = {
      ...busy,
      buildings: [building('storage', 1, 1), building('trade_dock', 2, 3)],
    }
    expect(tradeTripStationRefusal(level3, [sale], RULES)).toBeNull()
  })

  it('carries at most cargo_units out and cargo_units back, counted per leg', () => {
    const rich: StationState = {
      ...ADA,
      buildings: [building('storage', 1, 10), building('trade_dock', 2, 1)],
      inventory: quantityMap([
        ['metal_plates', 1_000],
        ['metals', 1_000],
      ]),
    }
    const fullLegs = [
      { ...sale, quantity: 300 },
      { resourceId: 'metals', side: 'sale', quantity: 200 } as const,
      { ...purchase, quantity: 500 },
    ]
    expect(tradeTripStationRefusal(rich, fullLegs, RULES)).toBeNull()
    expect(
      tradeTripStationRefusal(
        rich,
        [...fullLegs.slice(0, 2), { ...purchase, quantity: 501 }],
        RULES,
      ),
    ).toEqual({ code: 'cargo_capacity_exceeded', cargoUnits: 500 })
    expect(
      tradeTripStationRefusal(rich, [{ ...sale, quantity: 301 }, ...fullLegs.slice(1)], RULES),
    ).toEqual({ code: 'cargo_capacity_exceeded', cargoUnits: 500 })
  })

  it('sells only what the station holds, with the units missing', () => {
    expect(tradeTripStationRefusal(ADA, [{ ...sale, quantity: 101 }], RULES)).toEqual({
      code: 'insufficient_inventory',
      missing: { metal_plates: 1 },
    })
    expect(
      tradeTripStationRefusal(ADA, [{ resourceId: 'metals', side: 'sale', quantity: 5 }], RULES),
    ).toEqual({ code: 'insufficient_inventory', missing: { metals: 5 } })
  })

  it('refuses a purchase that would not fit with the freight on its way back, after the goods sold left', () => {
    // Storage level 1 holds 60 m3: 60 000 units of 1 000 cm3. The station holds 100 plates (0.1 m3).
    const station: StationState = {
      ...ADA,
      buildings: [building('storage', 1, 1), building('trade_dock', 2, 3)],
      inventory: quantityMap([['metal_plates', 59_800]]),
    }
    // 59 800 + 200 = 60 000 units: exactly full fits.
    expect(tradeTripStationRefusal(station, [purchase], RULES)).toBeNull()
    expect(tradeTripStationRefusal(station, [{ ...purchase, quantity: 201 }], RULES)).toEqual({
      code: 'storage_full',
    })
    // The plates sold leave at commit and make room.
    expect(
      tradeTripStationRefusal(
        station,
        [
          { ...sale, quantity: 1 },
          { ...purchase, quantity: 201 },
        ],
        RULES,
      ),
    ).toBeNull()
    // A trip already on its way back with 200 water takes that room.
    const returning: StationState = {
      ...station,
      tradeTrips: [
        {
          ...tradeTrip({ id: 'back', launchedAt: AT - LEG_MS - 1, legMs: LEG_MS }),
          phase: 'returning',
          lines: [
            {
              resourceId: 'water',
              side: 'purchase',
              quantity: 200,
              totalCredits: 1,
              commissionCredits: 0,
            },
          ],
        },
      ],
    }
    expect(tradeTripStationRefusal(returning, [{ ...purchase, quantity: 1 }], RULES)).toEqual({
      code: 'storage_full',
    })
  })

  it('lets a station over capacity sell', () => {
    const over: StationState = {
      ...ADA,
      buildings: [building('trade_dock', 2, 1)],
      inventory: quantityMap([['metal_plates', 100]]),
    }
    expect(tradeTripStationRefusal(over, [sale], RULES)).toBeNull()
    expect(tradeTripStationRefusal(over, [sale, purchase], RULES)).toEqual({ code: 'storage_full' })
  })

  it('runs the checks in order: dock, freighter, cargo, inventory, storage', () => {
    const everythingWrong: StationState = {
      ...ADA,
      buildings: [building('trade_dock', 2, 1)],
      tradeTrips: [tradeTrip({ id: 'away', launchedAt: AT - 10, legMs: LEG_MS })],
      transitCredits: 22_909,
      inventory: new Map(),
    }
    const lines = [{ ...sale, quantity: 600 }, purchase]
    expect(tradeTripStationRefusal(everythingWrong, lines, RULES)?.code).toBe('no_free_freighter')
    expect(
      tradeTripStationRefusal(
        { ...everythingWrong, tradeTrips: [], transitCredits: 0 },
        lines,
        RULES,
      )?.code,
    ).toBe('cargo_capacity_exceeded')
    expect(
      tradeTripStationRefusal(
        { ...everythingWrong, tradeTrips: [], transitCredits: 0 },
        [{ ...sale, quantity: 10 }, purchase],
        RULES,
      )?.code,
    ).toBe('insufficient_inventory')
  })
})
