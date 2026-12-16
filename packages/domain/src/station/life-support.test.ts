import { describe, expect, it } from 'vitest'
import {
  factoryBuilding,
  pendingJob,
  stationBuilding,
  storageBuilding,
} from '../test-support/factory-jobs.js'
import { quantityMap } from '../test-support/quantity-map.js'
import { REPLAY_TERMS } from '../test-support/replay-terms.js'
import { testStationRules as rules } from '../test-support/station-rules.js'
import type { FactoryJob } from './factory.js'
import { factoryLevelGate, isBuiltLifeSupport, isLifeSupportDry } from './life-support.js'
import type { StationRules } from './rules.js'
import { runStartPass, simulateStation, simulateStationWithTerms } from './simulate.js'
import type { StationBuildingState, StationState } from './state.js'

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
    lastSimulatedAt: START,
    buildings,
    inventory: quantityMap(Object.entries(inventory)),
    tradeTrips: [],
    walletCredits: 0,
    transitCredits: 0,
    consumptionRemainders: new Map(Object.entries(remainders)),
    conditions: [],
    miningOperations: [],
  }
}

const lifeSupport = stationBuilding('life_support', 3)

describe('factoryLevelGate', () => {
  it('is the level that life support allows, for a factory type only', () => {
    const levels = new Map([['life_support', 3]])
    expect(factoryLevelGate('refinery', levels, rules)).toBe(3)
    expect(factoryLevelGate('assembler', levels, rules)).toBe(3)
    expect(factoryLevelGate('storage', levels, rules)).toBe(undefined)
    expect(factoryLevelGate('life_support', levels, rules)).toBe(undefined)
  })

  it('is 0 for a factory of a station without built life support', () => {
    expect(factoryLevelGate('refinery', new Map([['storage', 2]]), rules)).toBe(0)
  })
})

describe('isBuiltLifeSupport', () => {
  it('is true for built life support only', () => {
    expect(isBuiltLifeSupport(lifeSupport, rules.lifeSupport)).toBe(true)
    expect(isBuiltLifeSupport({ ...lifeSupport, level: 0 }, rules.lifeSupport)).toBe(false)
    expect(isBuiltLifeSupport(storageBuilding(2), rules.lifeSupport)).toBe(false)
  })
})

describe('isLifeSupportDry (ADR-0007, section 6)', () => {
  it('is dry when the water and its remainder are both zero', () => {
    expect(isLifeSupportDry(station([lifeSupport], { water: 0 }), rules)).toBe(true)
    expect(isLifeSupportDry(station([lifeSupport], {}), rules)).toBe(true)
  })

  it('is supplied while a unit or a remainder is left', () => {
    expect(isLifeSupportDry(station([lifeSupport], { water: 1 }), rules)).toBe(false)
    expect(isLifeSupportDry(station([lifeSupport], { water: 0 }, { water: 30 }), rules)).toBe(false)
  })

  it('is never dry without built life support, or for life support that consumes nothing', () => {
    expect(isLifeSupportDry(station([storageBuilding(2)], {}), rules)).toBe(false)
    const constructing = { ...lifeSupport, level: 0, upgrade: { startedAt: 0, finishAt: START } }
    expect(isLifeSupportDry(station([constructing], {}), rules)).toBe(false)
    const noBurn: StationRules = { ...rules, consumption: new Map() }
    expect(isLifeSupportDry(station([lifeSupport], {}), noBurn)).toBe(false)
  })
})

describe('dry life support in the simulation (D17)', () => {
  /**
   * A reactor, storage, life support, radiators at level 3 and a refinery with a job. Supplied, the
   * station runs at full speed: 4 300 mhps against 5 013, and 27 kW against 120. Dry, the reactor
   * gives its baseline and power and heat are still covered, so only life support slows the
   * factory.
   */
  function placed(job: FactoryJob, inventory: Record<string, number>): StationState {
    return station(
      [
        stationBuilding('fusion_reactor', 1),
        storageBuilding(2),
        lifeSupport,
        stationBuilding('radiators', 6, 3),
        factoryBuilding('refinery', 7, 1, job),
      ],
      inventory,
    )
  }

  /** The duration of the refinery's running cycle, or `null` when it runs none. */
  function refineryCycleMs(state: StationState): number | null {
    const job = state.buildings.find((building) => building.id === 'b-refinery')?.job
    return job?.status === 'running' ? job.cycle.durationMs : null
  }

  it('runs the cycles that start after the dry instant at the floor, and stops nothing', () => {
    // 1 water burns at 80 millionths per ms: dry 12 500 ms after the start.
    const started = runStartPass(
      placed(pendingJob('refine_metal_plates', { targetCycles: 3 }), { water: 1, metals: 30 }),
      rules,
    ).state
    expect(refineryCycleMs(started)).toBe(60_000)

    // The running cycle keeps its duration across the dry instant; the next starts at the floor.
    const second = simulateStation(started, START, START + 60_000, rules).state
    expect(refineryCycleMs(second)).toBe(240_000)
    const third = simulateStation(second, START + 60_000, START + 300_000, rules).state
    expect(refineryCycleMs(third)).toBe(240_000)
    const done = simulateStation(third, START + 300_000, START + 540_000, rules).state
    expect(done.buildings.find((building) => building.id === 'b-refinery')?.job).toMatchObject({
      status: 'completed',
      cyclesCompleted: 3,
    })
  })

  it('starts a cycle at the floor on a station that is already dry', () => {
    const dry = runStartPass(
      placed(pendingJob('refine_metal_plates'), { water: 0, metals: 10 }),
      rules,
    ).state
    expect(refineryCycleMs(dry)).toBe(240_000)
  })

  it('gives the same result with and without the fast path, and however the run is split', () => {
    const started = runStartPass(
      placed(pendingJob('refine_metal_plates'), { water: 40, metals: 3_000 }),
      rules,
    ).state
    // 40 water lasts 500 000 ms, so the factor falls to the floor in the middle of the run.
    const end = START + 4 * 3_600_000
    const whole = simulateStation(started, START, end, rules)
    expect(whole).toEqual(simulateStationWithTerms(REPLAY_TERMS, started, START, end, rules))

    let split = started
    for (const at of [START + 499_999, START + 500_000, START + 500_001, START + 3_600_000, end]) {
      split = simulateStation(split, split.lastSimulatedAt, at, rules).state
    }
    expect(split).toEqual(whole.state)
  })

  it('holds the floor on the fast path when life support runs dry while the reactor is supplied', () => {
    // Rules in which life support burns conductors, not water: its dry instant is not the
    // reactor's, and power and heat stay covered after it.
    const ownResource: StationRules = {
      ...rules,
      consumption: new Map([
        ['fusion_reactor', [{ resourceKey: 'water', millionthsPerMs: 50 }]],
        ['life_support', [{ resourceKey: 'conductors', millionthsPerMs: 30 }]],
      ]),
    }
    const started = runStartPass(
      placed(pendingJob('refine_metal_plates'), { water: 1_000, conductors: 3, metals: 3_000 }),
      ownResource,
    ).state
    // 3 conductors last ceil(3 000 000 / 30) = 100 000 ms.
    const end = START + 2 * 3_600_000
    const whole = simulateStation(started, START, end, ownResource)
    expect(whole).toEqual(simulateStationWithTerms(REPLAY_TERMS, started, START, end, ownResource))
    expect(isLifeSupportDry(whole.state, ownResource)).toBe(true)
    expect(refineryCycleMs(whole.state)).toBe(240_000)
  })

  it('holds the floor on the fast path when the building that runs dry is a factory too', () => {
    // Rules in which the refinery also scales the gate stat and burns conductors: a factory that
    // is life support. The fast path must count it as the replay does.
    const factoryGate: StationRules = {
      ...rules,
      lifeSupport: {
        gateScaling: new Map([
          ...rules.lifeSupport.gateScaling,
          ['refinery', { stat: 'max_factory_level_gate', base: 1, per_level_add: 1 }],
        ]),
      },
      consumption: new Map([
        ...rules.consumption,
        ['refinery', [{ resourceKey: 'conductors', millionthsPerMs: 30 }]],
      ]),
    }
    const started = runStartPass(
      placed(pendingJob('refine_metal_plates'), { water: 1_000, conductors: 3, metals: 3_000 }),
      factoryGate,
    ).state
    const end = START + 2 * 3_600_000
    const whole = simulateStation(started, START, end, factoryGate)
    expect(whole).toEqual(simulateStationWithTerms(REPLAY_TERMS, started, START, end, factoryGate))
    expect(isLifeSupportDry(whole.state, factoryGate)).toBe(true)
    expect(refineryCycleMs(whole.state)).toBe(240_000)
  })
})
