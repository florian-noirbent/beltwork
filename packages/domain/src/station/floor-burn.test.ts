import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { stationBuilding, storageBuilding } from '../test-support/factory-jobs.js'
import { quantityMap } from '../test-support/quantity-map.js'
import { fullSpeedStationRules } from '../test-support/station-rules.js'
import { FloorBurn } from './floor-burn.js'
import { FloorInventory } from './floor-inventory.js'
import type { StationRules } from './rules.js'
import type { StationState } from './state.js'
import { nextConsumptionChangeAt } from './water.js'

/** A station whose reactor and life support burn different resources, with 60 m3 of storage. */
function station(water: number, metals: number, remainder: number): StationState {
  return {
    id: 'station-1',
    playerId: 'player-1',
    position: { x: 0, y: 0 },
    course: null,
    lastSimulatedAt: Date.UTC(2027, 0, 1),
    buildings: [
      stationBuilding('fusion_reactor', 1),
      storageBuilding(2),
      stationBuilding('life_support', 3),
    ],
    inventory: quantityMap([
      ['water', water],
      ['metals', metals],
      ['conductors', 10],
    ]),
    tradeTrips: [],
    walletCredits: 0,
    transitCredits: 0,
    vipUntil: null,
    waitingBuilds: [],
    waitingTrips: [],
    incomingCrates: [],
    asteroids: new Map(),
    consumptionRemainders: new Map(remainder === 0 ? [] : [['water', remainder]]),
    conditions: [],
    miningOperations: [],
  }
}

function rulesWithRates(water: number, metals: number): StationRules {
  return {
    ...fullSpeedStationRules,
    consumption: new Map([
      ['fusion_reactor', [{ resourceKey: 'water', millionthsPerMs: water }]],
      ['life_support', [{ resourceKey: 'metals', millionthsPerMs: metals }]],
    ]),
  }
}

/** Amounts within the storage capacity, above it, and beyond exact plain-number arithmetic. */
const amount = fc.oneof(
  fc.nat(100),
  fc.nat(200_000),
  fc.integer({ min: 2 ** 40, max: Number.MAX_SAFE_INTEGER - 1_000 }),
)
const rate = fc.integer({ min: 1, max: 5_000 })

describe('FloorBurn.nextChangeAt', () => {
  it('is the instant of nextConsumptionChangeAt, before and after an amount changes', async () => {
    await fc.assert(
      fc.property(
        amount,
        amount,
        fc.nat(999_999),
        rate,
        rate,
        fc.nat(1_000),
        fc.constantFrom('water', 'metals', 'conductors'),
        (water, metals, remainder, waterRate, metalsRate, added, changedKey) => {
          const state = station(water, metals, remainder)
          const rules = rulesWithRates(waterRate, metalsRate)
          const inventory = new FloorInventory(state, rules.storage)
          const burn = new FloorBurn(state, rules, inventory)
          expect(burn.nextChangeAt()).toBe(nextConsumptionChangeAt(state, rules))

          burn.add(inventory.indexOf(changedKey), added)
          expect(burn.nextChangeAt()).toBe(
            nextConsumptionChangeAt({ ...state, inventory: inventory.toInventory() }, rules),
          )
        },
      ),
    )
  })
})

describe('FloorBurn.add', () => {
  it('tells when a burned resource runs out or comes back', () => {
    const state = station(5, 0, 0)
    const inventory = new FloorInventory(state, fullSpeedStationRules.storage)
    const burn = new FloorBurn(state, fullSpeedStationRules, inventory)
    const water = inventory.indexOf('water')
    expect(burn.add(water, -4)).toBe(false)
    expect(burn.add(water, -1)).toBe(true)
    expect(burn.add(water, 3)).toBe(true)
    expect(burn.add(inventory.indexOf('metals'), 1)).toBe(false)
  })
})
