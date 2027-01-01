import { describe, expect, it } from 'vitest'
import { stationBuilding, storageBuilding } from '../test-support/factory-jobs.js'
import { quantityMap } from '../test-support/quantity-map.js'
import { testStationRules as rules } from '../test-support/station-rules.js'
import type { StationBuildingState, StationState } from './state.js'
import { stationStatus } from './status.js'

const START = Date.UTC(2027, 0, 1, 10)

function station(
  buildings: readonly StationBuildingState[],
  inventory: Record<string, number>,
  remainders: Record<string, number> = {},
): StationState {
  return {
    id: 'station-1',
    playerId: 'player-1',
    position: { x: 0, y: 0 },
    course: null,
    lastSimulatedAt: START,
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

/** A reactor, storage, life support at level 3 and radiators at level 3, all idle. */
const core = [
  stationBuilding('fusion_reactor', 1),
  storageBuilding(2),
  stationBuilding('life_support', 3, 3),
  stationBuilding('radiators', 4, 3),
]

describe('stationStatus', () => {
  it('gives every figure of a station at full speed', () => {
    expect(stationStatus(station(core, { water: 100, metals: 50 }), rules)).toEqual({
      efficiency: {
        // Idle draws of storage (2 kW), life support (6 kW) and radiators (3 kW).
        power: { generationW: 120_000, demandW: 11_000 },
        // The supplied reactor's 2.2 hps, storage 0.1 and life support 0.4; radiators at level 3.
        heat: { productionMhps: 2_700, dissipationMhps: 5_013 },
        powerPermille: 1000,
        heatPermille: 1000,
        lifeSupportDry: false,
        stationPermille: 1000,
      },
      slowdownReason: null,
      // 100 water of 1 000 cm3 and 50 metals of 800 cm3, against 60 m3.
      storage: { useCm3: 140_000, capacityCm3: 60_000_000, overCapacity: false },
      // The reactor and life support burn 80 millionths per ms: dry after 1 250 000 ms.
      burned: [{ resourceKey: 'water', millionthsPerMs: 80, dry: false, dryAt: START + 1_250_000 }],
      allowedFactoryLevel: 3,
    })
  })

  it('counts the remainder in the dry instant (example 2 of ADR-0007)', () => {
    const settled = station(core, { water: 66 }, { water: 390_160 })
    expect(stationStatus(settled, rules).burned).toEqual([
      { resourceKey: 'water', millionthsPerMs: 80, dry: false, dryAt: START + 829_877 },
    ])
  })

  it('names no_water while life support is dry, with the baseline of the dry reactor', () => {
    const status = stationStatus(station(core, {}), rules)
    expect(status.efficiency.power.generationW).toBe(80_000)
    expect(status.efficiency.lifeSupportDry).toBe(true)
    expect(status.efficiency.stationPermille).toBe(250)
    expect(status.slowdownReason).toBe('no_water')
    expect(status.burned).toEqual([
      { resourceKey: 'water', millionthsPerMs: 80, dry: true, dryAt: null },
    ])
  })

  it('names too_hot without radiators (row e of example 1 of ADR-0007)', () => {
    const status = stationStatus(station(core.slice(0, 3), { water: 100 }), rules)
    expect(status.efficiency.heatPermille).toBe(0)
    expect(status.efficiency.stationPermille).toBe(250)
    expect(status.slowdownReason).toBe('too_hot')
  })

  it('shows a station over capacity while its storage is under construction', () => {
    const constructing = { ...storageBuilding(2, 0), upgrade: { startedAt: 0, finishAt: START } }
    const status = stationStatus(
      station([stationBuilding('fusion_reactor', 1), constructing], { water: 100 }),
      rules,
    )
    expect(status.storage).toEqual({ useCm3: 100_000, capacityCm3: 0, overCapacity: true })
    // Without life support the station allows no factory level, and nothing is dry.
    expect(status.allowedFactoryLevel).toBe(0)
    expect(status.burned).toEqual([
      { resourceKey: 'water', millionthsPerMs: 50, dry: false, dryAt: START + 2_000_000 },
    ])
  })

  it('caps a use beyond the safe integer range, which stays over capacity', () => {
    const hoard = station(core, { metals: Number.MAX_SAFE_INTEGER })
    expect(stationStatus(hoard, rules).storage).toEqual({
      useCm3: Number.MAX_SAFE_INTEGER,
      capacityCm3: 60_000_000,
      overCapacity: true,
    })
  })

  it('shows a station that burns nothing with no burned resource', () => {
    expect(stationStatus(station([storageBuilding(1)], { water: 10 }), rules).burned).toEqual([])
  })
})
