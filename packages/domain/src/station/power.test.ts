import { describe, expect, it } from 'vitest'
import {
  factoryBuilding,
  pendingJob,
  runningJob,
  stationBuilding,
  storageBuilding,
} from '../test-support/factory-jobs.js'
import { rigsAwayOperations } from '../test-support/mining-operations.js'
import { quantityMap } from '../test-support/quantity-map.js'
import { testStationRules as rules } from '../test-support/station-rules.js'
import { factoryCycleParameters, FULL_STATION_PERMILLE } from './factory.js'
import {
  buildingDrawW,
  buildingGenerationW,
  essentialDemandWithNewRigW,
  isBuildingActive,
  isLaunchUnderpowered,
  powerPermille,
  stationPowerBalance,
  wholeWatts,
} from './power.js'
import type { StationRules } from './rules.js'
import { runStartPass, simulateStation } from './simulate.js'
import type { StationBuildingState, StationState } from './state.js'

const START = Date.UTC(2027, 0, 1, 10)

function station(
  buildings: readonly StationBuildingState[],
  inventory: Record<string, number>,
  rigsAway = 0,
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
    consumptionRemainders: new Map(),
    conditions: [],
    miningOperations: rigsAwayOperations(rigsAway, START),
  }
}

/** A refinery running a cycle of a blueprint at its level, started at `START`. */
function runningFactory(
  buildingType: 'refinery' | 'assembler',
  slotIndex: number,
  level: number,
  blueprintId: string,
): StationBuildingState {
  const blueprint = rules.blueprints.get(blueprintId)
  const buildingRules = rules.factoryBuildings.get(buildingType)
  if (blueprint === undefined || buildingRules === undefined) {
    throw new Error(`the test rules do not run ${blueprintId}`)
  }
  const parameters = factoryCycleParameters(blueprint, buildingRules, level, FULL_STATION_PERMILLE)
  return factoryBuilding(
    buildingType,
    slotIndex,
    level,
    runningJob(blueprintId, { ...parameters, startedAt: START }),
  )
}

/** The station of example 1 of ADR-0007, row a: everything at level 1, Metal Plating running. */
function exampleStation(
  options: { levels?: Record<string, number>; without?: string; water?: number } = {},
): StationBuildingState[] {
  const level = (type: string) => options.levels?.[type] ?? 1
  return [
    stationBuilding('fusion_reactor', 1, level('fusion_reactor')),
    storageBuilding(2, level('storage')),
    stationBuilding('life_support', 3, level('life_support')),
    stationBuilding('scanner_survey', 4, level('scanner_survey')),
    stationBuilding('mining_docks', 5, level('mining_docks')),
    stationBuilding('radiators', 6, level('radiators')),
    runningFactory('refinery', 7, level('refinery'), 'refine_metal_plates'),
  ].filter((building) => building.buildingType !== options.without)
}

describe('wholeWatts', () => {
  it('rounds a power in kW to whole watts, half up', () => {
    expect(wholeWatts(16)).toBe(16_000)
    expect(wholeWatts(18 * 1.11 ** 9)).toBe(46_045)
    expect(wholeWatts(0.0005)).toBe(1)
    expect(wholeWatts(0.0004)).toBe(0)
  })
})

describe('power factor of example 1 of ADR-0007', () => {
  it.each([
    ['a', 'as above', station(exampleStation(), { water: 100 }), 35_000, 120_000, 1000],
    ['b', 'a rig is away', station(exampleStation(), { water: 100 }, 1), 49_000, 120_000, 1000],
    [
      'c',
      'a rig is away, radiators level 3',
      station(exampleStation({ levels: { radiators: 3 } }), { water: 100 }, 1),
      49_000,
      120_000,
      1000,
    ],
    [
      'd',
      'radiators level 3',
      station(exampleStation({ levels: { radiators: 3 } }), { water: 100 }),
      35_000,
      120_000,
      1000,
    ],
    [
      'e',
      'no radiators',
      station(exampleStation({ without: 'radiators' }), { water: 100 }),
      32_000,
      120_000,
      1000,
    ],
    ['f', 'water has run out', station(exampleStation(), { water: 0 }), 35_000, 80_000, 1000],
  ])(
    'row %s (%s): D, G and the power factor',
    (_row, _label, state, demand, generation, factor) => {
      const balance = stationPowerBalance(state, rules)
      expect(balance).toEqual({ generationW: generation, demandW: demand })
      expect(powerPermille(balance)).toBe(factor)
    },
  )

  it('row g: a power deficit at high factory levels against a reactor at level 1', () => {
    const buildings = [
      stationBuilding('fusion_reactor', 1),
      storageBuilding(2),
      stationBuilding('life_support', 3, 10),
      stationBuilding('scanner_survey', 4),
      stationBuilding('mining_docks', 5, 10),
      stationBuilding('radiators', 6, 10),
      runningFactory('refinery', 7, 10, 'refine_coolant_cells'),
      runningFactory('assembler', 8, 10, 'assemble_station_parts'),
    ]
    const state = station(buildings, { water: 100 }, 1)

    expect(
      buildings.map((building) =>
        buildingDrawW(building, rules, isBuildingActive(building, state, rules, 1), 1),
      ),
    ).toEqual([0, 2_000, 6_000, 4_000, 46_045, 3_000, 49_915, 77_646])
    const balance = stationPowerBalance(state, rules)
    expect(balance).toEqual({ generationW: 120_000, demandW: 188_606 })
    expect(powerPermille(balance)).toBe(636)

    const level3 = {
      ...state,
      buildings: [stationBuilding('fusion_reactor', 1, 3), ...buildings.slice(1)],
    }
    expect(stationPowerBalance(level3, rules).generationW).toBe(196_608)
    expect(powerPermille(stationPowerBalance(level3, rules))).toBe(1000)
  })
})

describe('buildingDrawW and buildingGenerationW', () => {
  it('draws the idle draw while a factory has no running cycle', () => {
    expect(buildingDrawW(factoryBuilding('refinery', 7, 3, null), rules, false, 0)).toBe(5_000)
    expect(
      buildingDrawW(
        factoryBuilding('refinery', 7, 3, pendingJob('refine_metal_plates')),
        rules,
        false,
        0,
      ),
    ).toBe(5_000)
  })

  it('draws nothing for a building under construction or of a type the rules do not know', () => {
    const constructing = {
      ...stationBuilding('mining_docks', 5),
      level: 0,
      upgrade: { startedAt: 0, finishAt: 1 },
    }
    expect(buildingDrawW(constructing, rules, true, 1)).toBe(0)
    expect(buildingDrawW(stationBuilding('trade_dock', 9), rules, false, 0)).toBe(0)
  })

  it('generates the stat at the level while supplied, the baseline while dry, nothing unbuilt', () => {
    const reactor = stationBuilding('fusion_reactor', 1, 2)
    expect(buildingGenerationW(reactor, rules, true)).toBe(153_600)
    expect(buildingGenerationW(reactor, rules, false)).toBe(80_000)
    const constructing = { ...reactor, level: 0, upgrade: { startedAt: 0, finishAt: 1 } }
    expect(buildingGenerationW(constructing, rules, true)).toBe(0)
    expect(buildingGenerationW(storageBuilding(2), rules, true)).toBe(0)
  })

  it('draws the blueprint of an active factory, and refuses an active factory without a job', () => {
    const refinery = factoryBuilding('refinery', 7, 1, pendingJob('refine_metal_plates'))
    expect(buildingDrawW(refinery, rules, true, 0)).toBe(16_000)
    expect(() => buildingDrawW(factoryBuilding('refinery', 7, 1, null), rules, true, 0)).toThrow(
      /has no job/,
    )
  })
})

/**
 * The test rules with the docks' draw per rig of the working config of roadmap item `P5-07`, 6 kW,
 * and a launch check that is on or off.
 */
function rulesWithRigDraw(launchPowerCheck = true): StationRules {
  return {
    ...rules,
    power: {
      launchPowerCheck,
      buildings: new Map([
        ...rules.power.buildings,
        [
          'mining_docks',
          {
            idleKw: 4,
            role: { kind: 'rig_dock', activeKw: 18, activeKwPerRig: 6, activeScalePerLevel: 1.11 },
          },
        ],
      ]),
    },
  }
}

describe('the draw of each rig away (P5-07)', () => {
  const withRigs = rulesWithRigDraw()

  it.each([
    { level: 1, rigsAway: 0, drawW: 4_000 },
    { level: 1, rigsAway: 1, drawW: 24_000 },
    { level: 1, rigsAway: 2, drawW: 30_000 },
    // (18 + 2 * 6) * 1.11 ^ 2 = 36.963 kW, rounded once.
    { level: 3, rigsAway: 2, drawW: 36_963 },
    // (18 + 6) * 1.11 ^ 9 = 61.393 kW.
    { level: 10, rigsAway: 1, drawW: 61_393 },
  ])('draws $drawW W for docks at level $level with $rigsAway rigs away', (row) => {
    const docks = stationBuilding('mining_docks', 5, row.level)
    const state = station([docks], {}, row.rigsAway)
    const active = isBuildingActive(docks, state, withRigs, row.rigsAway)
    expect(buildingDrawW(docks, withRigs, active, row.rigsAway)).toBe(row.drawW)
  })

  it('adds the draw of each rig away to the station demand: 0, 1 and 2 rigs', () => {
    const buildings = [
      stationBuilding('fusion_reactor', 1),
      storageBuilding(2),
      stationBuilding('mining_docks', 5, 3),
    ]
    const demandW = (rigsAway: number) =>
      stationPowerBalance(station(buildings, { water: 100 }, rigsAway), withRigs).demandW
    expect([0, 1, 2].map(demandW)).toEqual([2_000 + 4_000, 2_000 + 29_570, 2_000 + 36_963])
  })

  it('reads no rig count for a building that is not a rig dock', () => {
    const refinery = factoryBuilding('refinery', 7, 1, pendingJob('refine_metal_plates'))
    expect(buildingDrawW(refinery, withRigs, true, 3)).toBe(16_000)
    expect(buildingDrawW(storageBuilding(2), withRigs, false, 3)).toBe(2_000)
  })
})

describe('isBuildingActive (ADR-0007, section 2)', () => {
  const activeIn = (building: StationBuildingState, water: number, rigsAway: number): boolean =>
    isBuildingActive(building, station([building], { water }), rules, rigsAway)

  it('makes a factory active while its job runs a cycle', () => {
    expect(activeIn(runningFactory('refinery', 7, 1, 'refine_metal_plates'), 0, 0)).toBe(true)
    expect(
      activeIn(factoryBuilding('refinery', 7, 1, pendingJob('refine_metal_plates')), 0, 0),
    ).toBe(false)
    expect(activeIn(factoryBuilding('refinery', 7, 1, null), 0, 0)).toBe(false)
  })

  it('makes a rig dock active while a rig is away, and a generator while it has water', () => {
    expect(activeIn(stationBuilding('mining_docks', 5), 0, 1)).toBe(true)
    expect(activeIn(stationBuilding('mining_docks', 5), 0, 0)).toBe(false)
    expect(activeIn(stationBuilding('fusion_reactor', 1), 1, 0)).toBe(true)
    expect(activeIn(stationBuilding('fusion_reactor', 1), 0, 0)).toBe(false)
  })

  it('keeps every other building, and a building under construction, idle', () => {
    expect(activeIn(stationBuilding('radiators', 6), 1, 1)).toBe(false)
    expect(activeIn(stationBuilding('trade_dock', 9), 1, 1)).toBe(false)
    const constructing = {
      ...stationBuilding('mining_docks', 5),
      level: 0,
      upgrade: { startedAt: 0, finishAt: 1 },
    }
    expect(activeIn(constructing, 1, 1)).toBe(false)
  })
})

describe('powerPermille', () => {
  it('is 1000 when nothing draws, and rounds down below 1000', () => {
    expect(powerPermille({ generationW: 0, demandW: 0 })).toBe(1000)
    expect(powerPermille({ generationW: 0, demandW: 5 })).toBe(0)
    expect(powerPermille({ generationW: 2, demandW: 3 })).toBe(666)
    expect(powerPermille({ generationW: 300, demandW: 3 })).toBe(1000)
  })
})

describe('the power factor changes exactly at the instants of the simulation', () => {
  const reactor = stationBuilding('fusion_reactor', 1)
  const factorAt = (state: StationState, at: number) =>
    powerPermille(stationPowerBalance(simulateStation(state, START, at, rules).state, rules))

  it('falls to the baseline at the dry instant, not a millisecond before', () => {
    // A level 1 reactor with a rig away and two factories at work: 117 960 W of demand, which
    // 120 000 W cover and the 80 000 W baseline does not.
    const heavy = [
      reactor,
      storageBuilding(2, 1),
      stationBuilding('mining_docks', 5, 10),
      runningFactory('refinery', 7, 10, 'refine_coolant_cells'),
      runningFactory('assembler', 8, 1, 'assemble_emergency_coolant_pack'),
    ]
    // 1 water burns for 1 000 000 / 50 = 20 000 ms.
    const state = station(heavy, { water: 1 }, 1)
    expect(stationPowerBalance(state, rules).demandW).toBe(2_000 + 46_045 + 49_915 + 20_000)
    expect(factorAt(state, START + 19_999)).toBe(1000)
    expect(factorAt(state, START + 20_000)).toBe(678)
  })

  it('rises with the draw of a cycle that starts and falls when it ends', () => {
    const placed = station(
      [
        reactor,
        storageBuilding(2),
        factoryBuilding('refinery', 7, 1, {
          ...pendingJob('refine_metal_plates'),
          targetCycles: 1,
        }),
      ],
      { water: 100, metals: 10 },
    )
    const started = runStartPass(placed, rules).state
    // Without radiators the station runs at the floor (row e of example 1): 240 000 ms.
    const job = started.buildings[2]?.job
    const durationMs = job?.status === 'running' ? job.cycle.durationMs : 0
    expect(durationMs).toBe(240_000)
    const demandAt = (at: number) =>
      stationPowerBalance(simulateStation(started, START, at, rules).state, rules).demandW
    expect(stationPowerBalance(placed, rules).demandW).toBe(7_000)
    expect(stationPowerBalance(started, rules).demandW).toBe(18_000)
    expect(demandAt(START + durationMs - 1)).toBe(18_000)
    expect(demandAt(START + durationMs)).toBe(7_000)
  })
})

describe('isLaunchUnderpowered (D34, ADR-0007, section 10)', () => {
  const essentials = [
    stationBuilding('fusion_reactor', 1),
    storageBuilding(2),
    stationBuilding('life_support', 3),
    stationBuilding('scanner_survey', 4),
    stationBuilding('mining_docks', 5),
    stationBuilding('radiators', 6),
  ]

  it('counts every building but the factories, with the docks active', () => {
    const state = station(
      [...essentials, runningFactory('refinery', 7, 10, 'refine_coolant_cells')],
      { water: 0 },
    )
    expect(essentialDemandWithNewRigW(state, rules)).toBe(2_000 + 6_000 + 4_000 + 18_000 + 3_000)
  })

  it('lets a dry reactor launch a rig, with the docks at their highest level', () => {
    const dry = station(
      essentials.map((building) =>
        building.buildingType === 'mining_docks' ? { ...building, level: 10 } : building,
      ),
      { water: 0 },
    )
    expect(stationPowerBalance(dry, rules).generationW).toBe(80_000)
    expect(essentialDemandWithNewRigW(dry, rules)).toBe(15_000 + 46_045)
    expect(isLaunchUnderpowered(dry, rules)).toBe(false)
    expect(
      isLaunchUnderpowered({ ...dry, miningOperations: rigsAwayOperations(1, START) }, rules),
    ).toBe(false)
  })

  it('refuses a launch when generation is below the essential demand', () => {
    const noReactor = station(essentials.slice(1), { water: 100 })
    expect(isLaunchUnderpowered(noReactor, rules)).toBe(true)

    const weak: StationRules = {
      ...rules,
      power: {
        ...rules.power,
        buildings: new Map([
          ...rules.power.buildings,
          [
            'fusion_reactor',
            {
              idleKw: 0,
              role: {
                kind: 'generator',
                generation: { stat: 'power_generation_kw', base: 33, per_level_multiplier: 1.28 },
                dryKw: 32.999,
              },
            },
          ],
        ]),
      },
    }
    expect(isLaunchUnderpowered(station(essentials, { water: 1 }), weak)).toBe(false)
    expect(isLaunchUnderpowered(station(essentials, { water: 0 }), weak)).toBe(true)
  })

  describe('with a draw per rig (P5-07)', () => {
    // Every essential building at level 1 but the docks, at level 10: 15 000 W of idle draw.
    const dryAtLevel10 = (rigsAway: number) =>
      station(
        essentials.map((building) =>
          building.buildingType === 'mining_docks' ? { ...building, level: 10 } : building,
        ),
        { water: 0 },
        rigsAway,
      )

    it('counts the new rig and every rig away in the essential demand', () => {
      expect(essentialDemandWithNewRigW(dryAtLevel10(0), rulesWithRigDraw())).toBe(15_000 + 61_393)
      // (18 + 2 * 6) * 1.11 ^ 9 = 76.741 kW with the new rig.
      expect(essentialDemandWithNewRigW(dryAtLevel10(1), rulesWithRigDraw())).toBe(15_000 + 76_741)
    })

    it('lets a dry station launch its first rig and refuses it a second', () => {
      expect(isLaunchUnderpowered(dryAtLevel10(0), rulesWithRigDraw())).toBe(false)
      expect(isLaunchUnderpowered(dryAtLevel10(1), rulesWithRigDraw())).toBe(true)
    })

    it('does not refuse the second rig while launch_power_check is false', () => {
      expect(isLaunchUnderpowered(dryAtLevel10(1), rulesWithRigDraw(false))).toBe(false)
    })

    it('does not refuse the second rig of a supplied reactor', () => {
      const supplied = { ...dryAtLevel10(1), inventory: quantityMap([['water', 100]]) }
      expect(stationPowerBalance(supplied, rulesWithRigDraw()).generationW).toBe(120_000)
      expect(isLaunchUnderpowered(supplied, rulesWithRigDraw())).toBe(false)
    })
  })

  it('refuses nothing for power while launch_power_check is false', () => {
    const unchecked: StationRules = { ...rules, power: { ...rules.power, launchPowerCheck: false } }
    expect(isLaunchUnderpowered(station(essentials.slice(1), { water: 0 }), unchecked)).toBe(false)
  })
})
