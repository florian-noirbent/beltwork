import { describe, expect, it } from 'vitest'
import {
  blockedJob,
  factoryBuilding,
  pendingJob,
  stationBuilding,
  storageBuilding,
} from '../test-support/factory-jobs.js'
import { quantityMap } from '../test-support/quantity-map.js'
import { fullSpeedStationRules as rules } from '../test-support/station-rules.js'
import { nextChangeAt } from './next-change.js'
import { runStartPass, simulateStation } from './simulate.js'
import type { StationBuildingState, StationState } from './state.js'
import {
  burnFor,
  burnRates,
  consumptionChangeAfterMs,
  consumptionRateMillionthsPerMs,
  dryAfterMs,
  fitsAfterMs,
  fuelMillionths,
  isBuildingSupplied,
  nextConsumptionChangeAt,
} from './water.js'

const TEN_O_CLOCK = Date.UTC(2027, 0, 1, 10)
const NOON = Date.UTC(2027, 0, 1, 12)
const MINUTE_MS = 60_000

const reactor = stationBuilding('fusion_reactor', 1)
const lifeSupport = stationBuilding('life_support', 4)
/** Storage at level 1 holds 60 m3, room for the water of examples 1 and 2. */
const storage = storageBuilding(2)

function station(
  buildings: readonly StationBuildingState[],
  inventory: Record<string, number>,
  remainders: Record<string, number> = {},
  lastSimulatedAt = TEN_O_CLOCK,
): StationState {
  return {
    id: 'station-1',
    playerId: 'player-1',
    position: { x: 0, y: 0 },
    course: null,
    lastSimulatedAt,
    buildings,
    inventory: quantityMap(Object.entries(inventory)),
    tradeTrips: [],
    walletCredits: 0,
    transitCredits: 0,
    vipUntil: null,
    waitingBuilds: [],
    waitingTrips: [],
    incomingCrates: [],
    asteroids: new Map(),
    consumptionRemainders: new Map(Object.entries(remainders)),
    conditions: [],
    miningOperations: [],
  }
}

function water(state: StationState): { amount: number; remainder: number } {
  return {
    amount: state.inventory.get('water') ?? 0,
    remainder: state.consumptionRemainders.get('water') ?? 0,
  }
}

describe('consumptionRateMillionthsPerMs', () => {
  it.each([
    [0.05, 50],
    [0.03, 30],
    [0.001, 1],
    [1.5, 1_500],
  ])('turns %s units per second into %i millionths per millisecond', (rate, millionths) => {
    expect(consumptionRateMillionthsPerMs(rate)).toBe(millionths)
  })
})

describe('burnRates', () => {
  it('adds the rates of every built building that burns a resource', () => {
    expect(
      burnRates({ buildings: [reactor, lifeSupport, storageBuilding(2)], course: null }, rules),
    ).toEqual(new Map([['water', 80]]))
    expect(burnRates({ buildings: [storageBuilding(2)], course: null }, rules)).toEqual(new Map())
  })

  it('counts nothing for a building under construction, and a running upgrade changes nothing', () => {
    const constructing = { ...reactor, level: 0, upgrade: { startedAt: 0, finishAt: 10 } }
    const upgrading = { ...lifeSupport, level: 2, upgrade: { startedAt: 0, finishAt: 10 } }
    expect(burnRates({ buildings: [constructing, upgrading], course: null }, rules)).toEqual(
      new Map([['water', 30]]),
    )
  })
})

describe('fuel and supply', () => {
  it('counts the amount and the remainder in millionths', () => {
    expect(fuelMillionths(station([], { water: 66 }, { water: 390_160 }), 'water')).toBe(
      66_390_160n,
    )
    expect(fuelMillionths(station([], {}), 'water')).toBe(0n)
  })

  it('supplies a building while each resource it burns has fuel, even a remainder alone', () => {
    expect(isBuildingSupplied(station([], { water: 1 }), 'fusion_reactor', rules.consumption)).toBe(
      true,
    )
    expect(
      isBuildingSupplied(
        station([], { water: 0 }, { water: 1 }),
        'fusion_reactor',
        rules.consumption,
      ),
    ).toBe(true)
    expect(isBuildingSupplied(station([], { water: 0 }), 'fusion_reactor', rules.consumption)).toBe(
      false,
    )
    expect(isBuildingSupplied(station([], {}), 'storage', rules.consumption)).toBe(true)
  })
})

describe('burnFor', () => {
  const kit = station([reactor, lifeSupport], { water: 100, metals: 50 })

  it('takes a whole unit at the first millisecond it starts to burn (example 2 of ADR-0007)', () => {
    expect(water(burnFor(kit, 1, rules))).toEqual({ amount: 99, remainder: 999_920 })
  })

  it('burns rate times time to the millionth (example 2 of ADR-0007)', () => {
    const burned = burnFor(kit, 420_123, rules)
    expect(water(burned)).toEqual({ amount: 66, remainder: 390_160 })
    expect(burned.inventory.get('metals')).toBe(50)
  })

  it('gives the same stock however the time is split', () => {
    const once = burnFor(kit, 420_123, rules)
    const split = burnFor(burnFor(burnFor(kit, 7, rules), 120_000, rules), 300_116, rules)
    expect(split).toEqual(once)
  })

  it('stops at zero and writes no zero remainder', () => {
    const dry = burnFor(kit, 2_000_000, rules)
    expect(water(dry)).toEqual({ amount: 0, remainder: 0 })
    expect(dry.consumptionRemainders.has('water')).toBe(false)
    expect(dry.inventory.has('water')).toBe(true)
  })

  it('returns the same state when nothing burns', () => {
    expect(burnFor(kit, 0, rules)).toBe(kit)
    const dry = station([reactor], { water: 0 })
    expect(burnFor(dry, 1_000, rules)).toBe(dry)
    const noBurner = station([storageBuilding(2)], { water: 100 })
    expect(burnFor(noBurner, 1_000, rules)).toBe(noBurner)
  })
})

describe('dryAfterMs and fitsAfterMs', () => {
  it('finds the first dry stock and ignores a dry one', () => {
    expect(
      dryAfterMs([
        { fuel: 100_000_000n, rate: 80, volumeCm3: 1_000 },
        { fuel: 0n, rate: 1, volumeCm3: 1 },
        { fuel: 81n, rate: 80, volumeCm3: 1 },
      ]),
    ).toBe(2n)
    expect(dryAfterMs([{ fuel: 0n, rate: 80, volumeCm3: 1_000 }])).toBeNull()
  })

  it('gives the closed formula of ADR-0007, section 8, for one stock (example 3)', () => {
    const stock = { fuel: 28_010_000_000n, rate: 80, volumeCm3: 1_000 }
    expect(fitsAfterMs([stock], 32_000_000n, 60_000_000)).toBe(112_501n)
  })

  it('is null when burning alone never brings the use to capacity', () => {
    const stock = { fuel: 10_000_000n, rate: 80, volumeCm3: 1_000 }
    expect(fitsAfterMs([stock], 60_000_001n, 60_000_000)).toBeNull()
  })

  it('finds the first instant at which two stocks together bring the use to capacity', () => {
    // 3 units of 10 cm3 burning one unit per 1 000 ms, and 2 units of 7 cm3 one per 500 ms. Each
    // loses a unit at the first millisecond, so the use is 44 at 0, 27 from 1, 20 from 501, 10
    // from 1 001 and 0 from 2 001.
    const stocks = [
      { fuel: 3_000_000n, rate: 1_000, volumeCm3: 10 },
      { fuel: 2_000_000n, rate: 2_000, volumeCm3: 7 },
    ]
    expect(fitsAfterMs(stocks, 0n, 27)).toBe(1n)
    expect(fitsAfterMs(stocks, 0n, 25)).toBe(501n)
    expect(fitsAfterMs(stocks, 0n, 15)).toBe(1_001n)
    expect(fitsAfterMs(stocks, 0n, 0)).toBe(2_001n)
    expect(fitsAfterMs(stocks, 5n, 4)).toBeNull()
  })

  it('reports the earlier of the dry and the fits instant, and the fits one only over capacity', () => {
    const stock = { fuel: 28_010_000_000n, rate: 80, volumeCm3: 1_000 }
    expect(consumptionChangeAfterMs([stock], 32_000_000n, 60_000_000)).toBe(112_501n)
    expect(consumptionChangeAfterMs([stock], 0n, 60_000_000)).toBe(350_125_000n)
  })
})

describe('nextConsumptionChangeAt', () => {
  it('reports the dry instant, the same from a settled state (example 2 of ADR-0007)', () => {
    const kit = station([reactor, storage, lifeSupport], { water: 100 })
    expect(nextConsumptionChangeAt(kit, rules)).toBe(TEN_O_CLOCK + 1_250_000)

    const settled = simulateStation(kit, TEN_O_CLOCK, TEN_O_CLOCK + 420_123, rules).state
    expect(water(settled)).toEqual({ amount: 66, remainder: 390_160 })
    expect(nextConsumptionChangeAt(settled, rules)).toBe(TEN_O_CLOCK + 1_250_000)
  })

  it('reports the fits instant of a station without storage, which is over capacity', () => {
    // No storage, so no capacity: the 100 water fit once the last unit has started to burn.
    const kit = station([reactor, lifeSupport], { water: 100 })
    expect(nextConsumptionChangeAt(kit, rules)).toBe(TEN_O_CLOCK + 99_000_000 / 80 + 1)
  })

  it('reports the fits instant of a station whose storage is under construction', () => {
    // Storage at level 0 gives no capacity, so this is the station without storage above.
    const constructing = { ...storageBuilding(2, 0), upgrade: { startedAt: 0, finishAt: NOON } }
    const kit = station([reactor, constructing, lifeSupport], { water: 100 })
    expect(nextConsumptionChangeAt(kit, rules)).toBe(TEN_O_CLOCK + 99_000_000 / 80 + 1)
  })

  it('reports nothing when nothing burns or what burns is dry and within capacity', () => {
    expect(nextConsumptionChangeAt(station([storageBuilding(2)], { water: 100 }), rules)).toBe(null)
    expect(
      nextConsumptionChangeAt(station([reactor, storageBuilding(2)], { water: 0 }), rules),
    ).toBe(null)
  })
})

describe('water in the simulation (example 2 of ADR-0007)', () => {
  const kit = station([reactor, storage, lifeSupport], { water: 100 })
  const dryAt = TEN_O_CLOCK + 1_250_000

  it('runs dry at the dry instant and burns nothing while dry', () => {
    const beforeDry = simulateStation(kit, TEN_O_CLOCK, dryAt - 1, rules).state
    expect(water(beforeDry)).toEqual({ amount: 0, remainder: 80 })
    expect(nextChangeAt(beforeDry, rules)).toBe(dryAt)

    const dry = simulateStation(beforeDry, dryAt - 1, dryAt, rules).state
    expect(water(dry)).toEqual({ amount: 0, remainder: 0 })
    expect(isBuildingSupplied(dry, 'fusion_reactor', rules.consumption)).toBe(false)
    expect(nextChangeAt(dry, rules)).toBeNull()

    const later = simulateStation(dry, dryAt, TEN_O_CLOCK + 40 * MINUTE_MS, rules).state
    expect(water(later)).toEqual({ amount: 0, remainder: 0 })
  })

  it('burns again from the instant water arrives', () => {
    const dry = simulateStation(kit, TEN_O_CLOCK, TEN_O_CLOCK + 40 * MINUTE_MS, rules).state
    const delivered = { ...dry, inventory: quantityMap([['water', 90]]) }
    expect(nextChangeAt(delivered, rules)).toBe(TEN_O_CLOCK + 58 * MINUTE_MS + 45_000)
  })
})

describe('water over a run of factory cycles', () => {
  it('keeps the remainder of a resource that nothing burns, as the burn between instants does', () => {
    const placed = station(
      [
        reactor,
        storage,
        factoryBuilding('refinery', 3, 1, pendingJob('refine_metal_plates')),
        lifeSupport,
      ],
      { water: 1_000, metals: 1_000 },
      { metals: 123_456 },
    )
    const started = runStartPass(placed, rules).state
    // Ten cycles of 60 s, which the fast path of the cycle end term replays: 80 * 600 000
    // millionths of water burn, 4.8 units per cycle.
    const after = simulateStation(started, TEN_O_CLOCK, TEN_O_CLOCK + 10 * MINUTE_MS, rules).state
    expect(after.buildings[2]?.job?.cyclesCompleted).toBe(10)
    expect(water(after)).toEqual({ amount: 952, remainder: 0 })
    expect(after.consumptionRemainders).toEqual(new Map([['metals', 123_456]]))

    const midCycle = simulateStation(started, TEN_O_CLOCK, TEN_O_CLOCK + 9 * MINUTE_MS + 1, rules)
    expect(midCycle.state.consumptionRemainders).toEqual(
      new Map([
        ['metals', 123_456],
        ['water', 799_920],
      ]),
    )
  })
})

describe('the storage_full retry (example 3 of ADR-0007)', () => {
  const blocked = station(
    [
      reactor,
      storageBuilding(2),
      factoryBuilding('refinery', 3, 1, blockedJob('refine_metal_plates', {}, 'storage_full')),
      lifeSupport,
    ],
    { metals: 40_000, water: 28_010 },
    {},
    NOON,
  )
  const fitsAt = NOON + 112_501

  it('reports the fits instant, the same from a settled state', () => {
    expect(nextChangeAt(blocked, rules)).toBe(fitsAt)
    const settled = simulateStation(blocked, NOON, NOON + MINUTE_MS, rules).state
    expect(water(settled)).toEqual({ amount: 28_005, remainder: 200_000 })
    expect(settled.buildings[2]?.job).toEqual(blocked.buildings[2]?.job)
    expect(nextChangeAt(settled, rules)).toBe(fitsAt)
  })

  it('starts the job at the instant burning brings the station to capacity', () => {
    const before = simulateStation(blocked, NOON, fitsAt - 1, rules).state
    expect(before.buildings[2]?.job?.status).toBe('blocked')

    const at = simulateStation(blocked, NOON, fitsAt, rules).state
    expect(water(at)).toEqual({ amount: 28_000, remainder: 999_920 })
    expect(at.inventory.get('metals')).toBe(39_990)
    expect(at.buildings[2]?.job).toEqual({
      blueprintId: 'refine_metal_plates',
      targetCycles: null,
      cyclesCompleted: 0,
      outputRemainders: new Map(),
      status: 'running',
      cycle: { startedAt: fitsAt, durationMs: 60_000, outputPermille: 1_000 },
    })
  })
})
