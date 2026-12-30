import { loadGameCatalog } from '@beltwork/game-config/loader'
import { describe, expect, it } from 'vitest'
import {
  building,
  profileWith,
  strategyWith,
  viewWith,
  type ViewOptions,
} from '../test-support/fixtures.js'
import { missingForStep, nextBuildStep, wantedLevels } from './build.js'
import { gameRules, type StationLack } from './rules.js'

const catalog = await loadGameCatalog()
const rules = gameRules(catalog)
const profile = profileWith(catalog)

/** Without a default plan. */
function step(
  options: ViewOptions,
  build: { building: string; level: number }[],
  { fallback = [] as typeof build, lacks = [] as StationLack[] } = {},
) {
  const view = viewWith(options)
  const wanted = wantedLevels(
    view,
    rules,
    strategyWith({ build }),
    strategyWith({ build: fallback }),
    new Set(lacks),
  )
  return nextBuildStep(view, rules, profile, wanted)
}

describe('nextBuildStep', () => {
  it('takes the first level of the strategy that the station has not reached', () => {
    expect(
      step({ levels: { storage: 2, mining_docks: 1, scanner_survey: 1 } }, [
        { building: 'storage', level: 2 },
        { building: 'mining_docks', level: 3 },
        { building: 'trade_dock', level: 1 },
      ]),
    ).toMatchObject({
      building: 'mining_docks',
      level: 2,
      buildingId: 'building-mining_docks',
      reason: 'strategy build list',
    })
  })

  it('places a building that is not there yet', () => {
    expect(step({}, [{ building: 'trade_dock', level: 1 }])).toMatchObject({
      building: 'trade_dock',
      level: 1,
      buildingId: null,
      cost: new Map([
        ['metals', 70],
        ['conductors', 10],
        ['carbon_materials', 30],
      ]),
    })
  })

  it('builds what a building requires first', () => {
    expect(step({}, [{ building: 'assembler', level: 1 }])).toMatchObject({
      building: 'life_support',
      reason: 'strategy build list, required by assembler, required by refinery',
    })
    expect(
      step({ levels: { life_support: 1 } }, [{ building: 'refinery', level: 1 }])?.building,
    ).toBe('radiators')
  })

  it('raises what the next level requires first', () => {
    const levels = { storage: 3, scanner_survey: 1, mining_docks: 2 }
    expect(step({ levels }, [{ building: 'mining_docks', level: 3 }])).toMatchObject({
      building: 'scanner_survey',
      level: 2,
      reason: 'strategy build list, required by mining_docks',
    })
  })

  it('raises life support before a factory level that it does not allow', () => {
    const levels = { life_support: 1, radiators: 1, refinery: 1 }
    expect(step({ levels }, [{ building: 'refinery', level: 2 }])).toMatchObject({
      building: 'life_support',
      level: 2,
    })
  })

  it('raises storage before a level whose cost fills it', () => {
    // 85 metals, 20 conductors and 30 carbon materials take 1.18 m3, and 1.88 m3 at level 2.
    const storage = { used_cm3: 0, capacity_cm3: 2_000_000, over_capacity: false }
    const docks = [{ building: 'mining_docks', level: 2 }]
    expect(step({ status: { storage } }, docks)).toMatchObject({
      building: 'storage',
      level: 2,
      reason: 'strategy build list, room for the cost of mining_docks',
    })
    const max = rules.catalog.buildingsById.get('storage')?.max_level ?? 0
    const levels = { storage: max, scanner_survey: 1, mining_docks: 1 }
    expect(step({ levels, status: { storage } }, docks)?.building).toBe('mining_docks')
  })

  it('counts a level that a running upgrade reaches', () => {
    const buildings = [building('storage', 1, { status: 'upgrading' })]
    expect(step({ buildings }, [{ building: 'storage', level: 2 }])).toBeNull()
  })

  it('follows the default plan after the strategy, then raises its lowest building', () => {
    const fallback = [
      { building: 'storage', level: 2 },
      { building: 'scanner_survey', level: 1 },
    ]
    const levels = { storage: 1, scanner_survey: 1 }
    expect(step({ levels }, [], { fallback })?.reason).toBe('default plan')
    expect(step({ levels: { ...levels, storage: 3 } }, [], { fallback })).toMatchObject({
      building: 'scanner_survey',
      level: 2,
      reason: 'default plan done: raise the lowest building',
    })
  })

  it('answers what a refusal or a slow factory shows before anything else', () => {
    const plan = [{ building: 'mining_docks', level: 2 }]
    expect(step({}, plan, { lacks: ['storage'] })).toMatchObject({
      building: 'storage',
      reason: 'the station lacks storage',
    })
    const slow = (slowdown_reason: 'low_power' | 'too_hot' | 'no_water', permille = 500) =>
      step({ status: { slowdown_reason, efficiency_permille: permille } }, plan)?.building
    expect(slow('low_power')).toBe('fusion_reactor')
    expect(slow('too_hot')).toBe('radiators')
    expect(slow('no_water')).toBe('mining_docks')
    expect(slow('low_power', 900)).toBe('mining_docks')
  })

  it('passes over a building at its maximum level', () => {
    const max = rules.catalog.buildingsById.get('storage')?.max_level ?? 0
    expect(
      step({ levels: { storage: max } }, [
        { building: 'storage', level: max + 1 },
        { building: 'scanner_survey', level: 1 },
      ])?.building,
    ).toBe('scanner_survey')
  })
})

describe('missingForStep', () => {
  it('answers what the station does not hold of the cost', () => {
    const wanted = step({}, [{ building: 'trade_dock', level: 1 }])
    if (wanted === null) {
      throw new Error('no step')
    }
    expect(missingForStep(viewWith({ inventory: { metals: 60, conductors: 10 } }), wanted)).toEqual(
      new Map([
        ['metals', 10],
        ['carbon_materials', 30],
      ]),
    )
  })
})
