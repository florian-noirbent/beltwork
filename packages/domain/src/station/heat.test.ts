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
import { REPLAY_TERMS } from '../test-support/replay-terms.js'
import { testStationRules as rules } from '../test-support/station-rules.js'
import {
  efficiencyFloorPermille,
  stationEfficiency,
  stationFactorPermille,
  stationSlowdownReason,
} from './efficiency.js'
import { factoryCycleParameters, FULL_STATION_PERMILLE, type FactoryJob } from './factory.js'
import { buildingDissipationMhps, buildingHeatMhps, heatPermille, wholeMilliHps } from './heat.js'
import { startFactoryJob } from './production.js'
import { runStartPass, simulateStation, simulateStationWithTerms } from './simulate.js'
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

/** A factory running a cycle of a blueprint at its level, started at `START` at full speed. */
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

/** The job of the building with the given id. */
function jobOf(state: StationState, buildingId: string): FactoryJob | null {
  return state.buildings.find((building) => building.id === buildingId)?.job ?? null
}

/** The duration of the running cycle of a building, or `null` when it runs none. */
function cycleMsOf(state: StationState, buildingId: string): number | null {
  const job = jobOf(state, buildingId)
  return job?.status === 'running' ? job.cycle.durationMs : null
}

/**
 * The station of example 1 of ADR-0007: a reactor, storage, life support, scanner, docks and
 * radiators at level 1 unless `levels` says otherwise, and a refinery with the given job.
 */
function exampleStation(
  refineryJob: FactoryJob,
  options: { levels?: Record<string, number>; without?: string } = {},
): StationBuildingState[] {
  const level = (type: string) => options.levels?.[type] ?? 1
  return [
    stationBuilding('fusion_reactor', 1, level('fusion_reactor')),
    storageBuilding(2, level('storage')),
    stationBuilding('life_support', 3, level('life_support')),
    stationBuilding('scanner_survey', 4, level('scanner_survey')),
    stationBuilding('mining_docks', 5, level('mining_docks')),
    stationBuilding('radiators', 6, level('radiators')),
    factoryBuilding('refinery', 7, level('refinery'), refineryJob),
  ].filter((building) => building.buildingType !== options.without)
}

describe('wholeMilliHps', () => {
  it('rounds a heat in heat units per second to whole thousandths, half up', () => {
    expect(wholeMilliHps(1.6)).toBe(1_600)
    expect(wholeMilliHps(3.6 * 1.18 ** 2)).toBe(5_013)
    expect(wholeMilliHps(0.0005)).toBe(1)
    expect(wholeMilliHps(0.0004)).toBe(0)
  })
})

describe('heat of each building per level (ADR-0007, section 5)', () => {
  const metalPlating = pendingJob('refine_metal_plates')
  const stationParts = pendingJob('assemble_station_parts')

  it.each([
    ['a supplied reactor', stationBuilding('fusion_reactor', 1), true, [2_200, 2_760, 6_101]],
    ['a dry reactor', stationBuilding('fusion_reactor', 1), false, [800, 800, 800]],
    ['the docks with a rig away', stationBuilding('mining_docks', 5), true, [1_900, 2_299, 4_480]],
    ['the docks with every rig home', stationBuilding('mining_docks', 5), false, [400, 400, 400]],
    [
      'a refinery running Metal Plating',
      factoryBuilding('refinery', 7, 1, metalPlating),
      true,
      [1_600, 1_936, 3_773],
    ],
    ['an idle refinery', factoryBuilding('refinery', 7, 1, metalPlating), false, [500, 500, 500]],
    [
      'an assembler running Station Part Assembly',
      factoryBuilding('assembler', 8, 1, stationParts),
      true,
      [2_400, 2_957, 6_139],
    ],
    ['storage', storageBuilding(2), false, [100, 100, 100]],
    ['life support', stationBuilding('life_support', 3), false, [400, 400, 400]],
    ['the scanner', stationBuilding('scanner_survey', 4), false, [300, 300, 300]],
    ['the radiators', stationBuilding('radiators', 6), false, [0, 0, 0]],
  ])('%s produces its heat at levels 1, 3 and 10', (_name, building, active, expected) => {
    expect(
      [1, 3, 10].map((level) => buildingHeatMhps({ ...building, level }, rules, active)),
    ).toEqual(expected)
  })

  it('dissipates the radiators stat at every level, and nothing for any other building', () => {
    const levels = Array.from({ length: 10 }, (_, index) => index + 1)
    expect(
      levels.map((level) => buildingDissipationMhps(stationBuilding('radiators', 6, level), rules)),
    ).toEqual([3_600, 4_248, 5_013, 5_915, 6_980, 8_236, 9_718, 11_468, 13_532, 15_968])
    expect(buildingDissipationMhps(stationBuilding('fusion_reactor', 1, 3), rules)).toBe(0)
  })

  it('counts nothing for a building under construction or of a type the rules do not know', () => {
    const constructing = {
      ...stationBuilding('radiators', 6),
      level: 0,
      upgrade: { startedAt: 0, finishAt: 1 },
    }
    expect(buildingDissipationMhps(constructing, rules)).toBe(0)
    expect(buildingHeatMhps({ ...constructing, buildingType: 'mining_docks' }, rules, true)).toBe(0)
    expect(buildingHeatMhps(stationBuilding('trade_dock', 9), rules, true)).toBe(0)
  })

  it('refuses an active factory without a job, a bug of the caller', () => {
    expect(() => buildingHeatMhps(factoryBuilding('refinery', 7, 1, null), rules, true)).toThrow(
      /has no job/,
    )
  })
})

describe('heatPermille', () => {
  it('is 1000 when nothing produces heat, and rounds down below 1000', () => {
    expect(heatPermille({ productionMhps: 0, dissipationMhps: 0 })).toBe(1000)
    expect(heatPermille({ productionMhps: 5, dissipationMhps: 0 })).toBe(0)
    expect(heatPermille({ productionMhps: 3, dissipationMhps: 2 })).toBe(666)
    expect(heatPermille({ productionMhps: 3, dissipationMhps: 300 })).toBe(1000)
  })
})

describe('stationFactorPermille and efficiencyFloorPermille (ADR-0007, section 7)', () => {
  it('takes the lower of the two factors, but never less than the floor', () => {
    expect(stationFactorPermille(1000, 553, 250, false)).toBe(553)
    expect(stationFactorPermille(636, 882, 250, false)).toBe(636)
    expect(stationFactorPermille(1000, 0, 250, false)).toBe(250)
    expect(stationFactorPermille(1000, 1000, 250, false)).toBe(1000)
  })

  it('is the floor while life support is dry, whatever power and heat (P4-05)', () => {
    expect(stationFactorPermille(1000, 1000, 250, true)).toBe(250)
    expect(stationFactorPermille(636, 882, 250, true)).toBe(250)
  })

  it('reads the floor of config as whole thousandths', () => {
    expect(efficiencyFloorPermille(0.25)).toBe(250)
    expect(efficiencyFloorPermille(0.001)).toBe(1)
    expect(efficiencyFloorPermille(1)).toBe(1000)
  })
})

describe('example 1 of ADR-0007: the factors and the cycle of each situation', () => {
  const metalPlating = runningFactory('refinery', 7, 1, 'refine_metal_plates').job
  if (metalPlating === null) {
    throw new Error('the running refinery has no job')
  }

  it.each([
    ['a', 'as above', {}, 0, 35_000, 5_000, 3_600, 1000, 720, 720, 83_334],
    ['b', 'a rig is away', {}, 1, 49_000, 6_500, 3_600, 1000, 553, 553, 108_500],
    [
      'c',
      'a rig is away, radiators level 3',
      { levels: { radiators: 3 } },
      1,
      49_000,
      6_500,
      5_013,
      1000,
      771,
      771,
      77_822,
    ],
    [
      'd',
      'radiators level 3',
      { levels: { radiators: 3 } },
      0,
      35_000,
      5_000,
      5_013,
      1000,
      1000,
      1000,
      60_000,
    ],
    ['e', 'no radiators', { without: 'radiators' }, 0, 32_000, 5_000, 0, 1000, 0, 250, 240_000],
  ])(
    'row %s (%s)',
    (_row, _label, options, rigsAway, demand, heat, dissipation, power, heatF, factor, cycleMs) => {
      const running = station(exampleStation(metalPlating, options), { water: 100 }, rigsAway)
      expect(stationEfficiency(running, rules)).toEqual({
        power: { generationW: 120_000, demandW: demand },
        heat: { productionMhps: heat, dissipationMhps: dissipation },
        powerPermille: power,
        heatPermille: heatF,
        lifeSupportDry: false,
        stationPermille: factor,
      })
      // Rows a, b, c and e lack cooling; row d runs at full speed.
      expect(stationSlowdownReason(stationEfficiency(running, rules))).toBe(
        factor < 1000 ? 'too_hot' : null,
      )

      // The start pass then fixes the cycle with the factor that counts the cycle itself.
      const placed = station(
        exampleStation(pendingJob('refine_metal_plates'), options),
        { water: 100, metals: 10 },
        rigsAway,
      )
      expect(cycleMsOf(runStartPass(placed, rules).state, 'b-refinery')).toBe(cycleMs)
    },
  )

  it('row f (water has run out): power and heat are covered, and dry life support holds the floor', () => {
    const dry = station(exampleStation(metalPlating), { water: 0 })
    expect(stationEfficiency(dry, rules)).toEqual({
      power: { generationW: 80_000, demandW: 35_000 },
      heat: { productionMhps: 3_600, dissipationMhps: 3_600 },
      powerPermille: 1000,
      heatPermille: 1000,
      lifeSupportDry: true,
      stationPermille: 250,
    })
    expect(stationSlowdownReason(stationEfficiency(dry, rules))).toBe('no_water')

    // The start pass fixes the cycle at the floor: ceil(60 000 000 / 250) = 240 000 ms.
    const placed = station(exampleStation(pendingJob('refine_metal_plates')), { metals: 10 })
    expect(cycleMsOf(runStartPass(placed, rules).state, 'b-refinery')).toBe(240_000)

    // Without life support the same dry station runs at full speed: only life support holds the
    // floor, and the dry reactor's baseline carries the factory.
    const withoutLifeSupport = station(
      exampleStation(pendingJob('refine_metal_plates'), { without: 'life_support' }),
      { metals: 10 },
    )
    expect(cycleMsOf(runStartPass(withoutLifeSupport, rules).state, 'b-refinery')).toBe(60_000)
  })

  it('row g: the power factor is the lower one at high factory levels', () => {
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
    expect(stationEfficiency(state, rules)).toEqual({
      power: { generationW: 120_000, demandW: 188_606 },
      heat: { productionMhps: 18_099, dissipationMhps: 15_968 },
      powerPermille: 636,
      heatPermille: 882,
      lifeSupportDry: false,
      stationPermille: 636,
    })
    expect(stationSlowdownReason(stationEfficiency(state, rules))).toBe('low_power')
  })
})

describe('the station factor in the simulation', () => {
  /** A reactor, storage, radiators at a level, and a refinery and an assembler with jobs. */
  function twoFactories(
    radiatorLevel: number,
    refineryJob: FactoryJob | null,
    assemblerJob: FactoryJob | null,
  ): StationBuildingState[] {
    return [
      stationBuilding('fusion_reactor', 1),
      storageBuilding(2),
      stationBuilding('radiators', 6, radiatorLevel),
      factoryBuilding('refinery', 7, 1, refineryJob),
      factoryBuilding('assembler', 8, 1, assemblerJob),
    ]
  }
  const plenty = { water: 1_000, metals: 1_000, polymer_parts: 600 }

  it('slows both factories when a second one starts, and runs at full speed again after a radiator upgrade', () => {
    // The refinery and the idle assembler: 2 200 + 100 + 1 600 + 600 = 4 500 mhps against 5 013
    // at radiators level 3.
    const one = runStartPass(
      station(twoFactories(3, pendingJob('refine_metal_plates'), null), plenty),
      rules,
    ).state
    expect(cycleMsOf(one, 'b-refinery')).toBe(60_000)

    // The assembler starts 10 s later: 5 700 mhps, a factor of floor(5 013 000 / 5 700) = 879.
    const later = simulateStation(one, START, START + 10_000, rules).state
    const placed = startFactoryJob(
      later,
      'b-assembler',
      { blueprintId: 'assemble_emergency_coolant_pack', targetCycles: null },
      rules,
    )
    if (!placed.ok) {
      throw new Error(`the test could not place the job: ${placed.refusal.code}`)
    }
    const both = runStartPass(placed.state, rules).state
    expect(stationEfficiency(both, rules).stationPermille).toBe(879)
    expect(cycleMsOf(both, 'b-assembler')).toBe(108_078)
    // The refinery's running cycle keeps its duration, and its next one is slower too.
    expect(cycleMsOf(both, 'b-refinery')).toBe(60_000)
    const second = simulateStation(both, START + 10_000, START + 60_000, rules).state
    expect(cycleMsOf(second, 'b-refinery')).toBe(68_260)

    // Radiators at level 4 dissipate 5 915 mhps: every cycle that starts after the upgrade
    // completes runs at full speed again.
    const upgrading: StationState = {
      ...second,
      buildings: second.buildings.map((building) =>
        building.id === 'b-radiators'
          ? { ...building, level: 3, upgrade: { startedAt: START, finishAt: START + 100_000 } }
          : building,
      ),
    }
    const upgraded = simulateStation(upgrading, START + 60_000, START + 150_000, rules).state
    expect(upgraded.buildings.find((building) => building.id === 'b-radiators')?.level).toBe(4)
    expect(stationEfficiency(upgraded, rules).stationPermille).toBe(1000)
    const refinery = jobOf(upgraded, 'b-refinery')
    expect(refinery?.status === 'running' && refinery.cycle).toEqual({
      startedAt: START + 60_000 + 68_260,
      durationMs: 60_000,
      outputPermille: 1000,
    })
  })

  it('gives every cycle that starts at one instant the same factor, counting each of them', () => {
    // Both start at once: 2 200 + 100 + 1 600 + 1 800 = 5 700 mhps at radiators level 2.
    const placed = station(
      twoFactories(
        2,
        pendingJob('refine_metal_plates'),
        pendingJob('assemble_emergency_coolant_pack'),
      ),
      plenty,
    )
    const started = runStartPass(placed, rules).state
    expect(cycleMsOf(started, 'b-refinery')).toBe(80_537)
    expect(cycleMsOf(started, 'b-assembler')).toBe(127_517)
  })

  it('keeps a running cycle as it started when a rig leaves, and slows the next one', () => {
    const started = runStartPass(
      station(twoFactories(3, pendingJob('refine_metal_plates'), null), plenty),
      rules,
    ).state
    const docks = stationBuilding('mining_docks', 5)
    // A rig leaves at once: the active docks add 1 900 mhps, 6 400 against 5 013, a factor of 783.
    const away: StationState = {
      ...started,
      buildings: [...started.buildings.slice(0, 2), docks, ...started.buildings.slice(2)],
      miningOperations: rigsAwayOperations(1, START),
    }
    expect(cycleMsOf(away, 'b-refinery')).toBe(60_000)
    const next = simulateStation(away, START, START + 60_000, rules).state
    expect(stationEfficiency(next, rules).stationPermille).toBe(783)
    expect(cycleMsOf(next, 'b-refinery')).toBe(76_629)
  })

  it('fixes a cycle that a settle started at the instant of a command with the factor after it', () => {
    // A settle at START started the refinery at full speed; a command at the same instant places
    // the assembler, whose start makes the instant's factor 879 for both.
    const started = runStartPass(
      station(twoFactories(3, pendingJob('refine_metal_plates'), null), plenty),
      rules,
    ).state
    expect(cycleMsOf(started, 'b-refinery')).toBe(60_000)
    const placed = startFactoryJob(
      started,
      'b-assembler',
      { blueprintId: 'assemble_emergency_coolant_pack', targetCycles: null },
      rules,
    )
    if (!placed.ok) {
      throw new Error(`the test could not place the job: ${placed.refusal.code}`)
    }
    const both = runStartPass(placed.state, rules).state
    expect(cycleMsOf(both, 'b-refinery')).toBe(68_260)
    expect(cycleMsOf(both, 'b-assembler')).toBe(108_078)
  })

  it('changes the factor exactly at the dry instant, when the reactor runs cool', () => {
    // A supplied reactor makes 2 200 mhps: 3 900 with storage and the refinery against 3 600, a
    // factor of 923. Dry, it makes 800: 2 500, which the radiators carry. 1 water lasts 20 000 ms.
    const placed = station(
      [
        stationBuilding('fusion_reactor', 1),
        storageBuilding(2),
        stationBuilding('radiators', 6),
        factoryBuilding('refinery', 7, 1, pendingJob('refine_metal_plates', { targetCycles: 3 })),
      ],
      { water: 1, metals: 30 },
    )
    const started = runStartPass(placed, rules).state
    expect(cycleMsOf(started, 'b-refinery')).toBe(65_006)
    // The second cycle starts at 65 006 ms, after the dry instant, and runs at full speed.
    const second = simulateStation(started, START, START + 65_006, rules).state
    expect(cycleMsOf(second, 'b-refinery')).toBe(60_000)

    // With water for the whole run, every cycle runs at 923.
    const wet = runStartPass(
      {
        ...placed,
        inventory: quantityMap([
          ['water', 100],
          ['metals', 30],
        ]),
      },
      rules,
    ).state
    const wetSecond = simulateStation(wet, START, START + 65_006, rules).state
    expect(cycleMsOf(wetSecond, 'b-refinery')).toBe(65_006)
  })

  it('gives the same result with and without the fast path over hours of slowed cycles', () => {
    const placed = station(
      [
        stationBuilding('fusion_reactor', 1),
        storageBuilding(2),
        stationBuilding('life_support', 3),
        stationBuilding('radiators', 6, 2),
        factoryBuilding('refinery', 7, 1, pendingJob('refine_metal_plates')),
        factoryBuilding('assembler', 8, 1, pendingJob('assemble_emergency_coolant_pack')),
      ],
      { water: 300, metals: 2_000, polymer_parts: 1_200 },
    )
    const started = runStartPass(placed, rules).state
    const end = START + 6 * 3_600_000
    // The water runs dry in the middle of the run, which changes the factor.
    expect(simulateStation(started, START, end, rules)).toEqual(
      simulateStationWithTerms(REPLAY_TERMS, started, START, end, rules),
    )
  })
  it('follows the factor on the fast path when a batch ends and the other factory speeds up', () => {
    // Both running, the factor is below full speed; alone, the refinery makes less heat. The fast
    // path must not keep the factor or the duration of the starts before the batch ended.
    const placed = station(
      [
        stationBuilding('fusion_reactor', 1),
        storageBuilding(2),
        stationBuilding('radiators', 6, 2),
        factoryBuilding('refinery', 7, 1, pendingJob('refine_metal_plates')),
        factoryBuilding(
          'assembler',
          8,
          1,
          pendingJob('assemble_emergency_coolant_pack', { targetCycles: 5 }),
        ),
      ],
      { water: 600, metals: 2_000, polymer_parts: 1_200 },
    )
    const started = runStartPass(placed, rules).state
    // 5 700 mhps against 4 248: a factor of 745.
    expect(cycleMsOf(started, 'b-refinery')).toBe(80_537)
    const end = START + 3_600_000

    const settled = simulateStation(started, START, end, rules)

    expect(settled).toEqual(simulateStationWithTerms(REPLAY_TERMS, started, START, end, rules))
    expect(
      settled.state.buildings.find((building) => building.id === 'b-assembler')?.job,
    ).toMatchObject({ status: 'completed' })
    // With the assembler idle, 4 500 mhps: a factor of 944.
    expect(cycleMsOf(settled.state, 'b-refinery')).toBe(63_560)
    // The batch entry is dated at the end of its fifth slowed cycle (P3-07).
    expect(settled.journal).toEqual([
      {
        kind: 'factory_batch_finished',
        occurredAt: START + 5 * 127_517,
        buildingId: 'b-assembler',
        buildingType: 'assembler',
        blueprintId: 'assemble_emergency_coolant_pack',
        cyclesCompleted: 5,
      },
    ])
  })

  it('writes the same journal entries with and without the fast path at the floor, wherever the settle stops', () => {
    // No reactor and no radiators: every cycle runs at the floor of 250. A level 10 assembler
    // takes polymer parts faster than the level 1 refinery makes them, so it blocks and resumes
    // again and again, and the refinery's batch finishes and the carbon runs out (P3-07). Its
    // waits come back within the hold, so they continue the condition that the start pass opened
    // and write no entry (P4-07).
    const placed = station(
      [
        storageBuilding(2),
        factoryBuilding('refinery', 7, 1, pendingJob('refine_polymer_parts', { targetCycles: 40 })),
        factoryBuilding('assembler', 8, 10, pendingJob('assemble_emergency_coolant_pack')),
      ],
      { carbon_materials: 600, water: 2_000 },
    )
    const started = runStartPass(placed, rules)
    expect(stationEfficiency(started.state, rules).stationPermille).toBe(250)
    expect(cycleMsOf(started.state, 'b-refinery')).toBe(248_000)
    const end = START + 8 * 3_600_000

    const fast = simulateStation(started.state, START, end, rules)

    expect(fast).toEqual(simulateStationWithTerms(REPLAY_TERMS, started.state, START, end, rules))
    expect(started.journal.map((entry) => entry.kind)).toEqual([
      'station_throttled',
      'factory_blocked',
    ])
    expect(fast.journal.map((entry) => entry.kind)).toEqual(['factory_batch_finished'])
    expect(
      fast.state.conditions.map(({ condition, occurrences }) => [condition.kind, occurrences]),
    ).toEqual([
      ['factory_blocked', 35],
      ['station_throttled', 1],
    ])
    for (const middle of [START + 248_000 - 1, START + 248_000, START + 3_600_000]) {
      const first = simulateStation(started.state, START, middle, rules)
      const second = simulateStation(first.state, middle, end, rules)
      expect([...first.journal, ...second.journal]).toEqual(fast.journal)
      expect(second.state).toEqual(fast.state)
    }
  })
})
