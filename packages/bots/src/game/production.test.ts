import { loadGameCatalog } from '@beltwork/game-config/loader'
import { describe, expect, it } from 'vitest'
import {
  asteroid,
  building,
  contract,
  contractWeek,
  job,
  profileWith,
  purchaseTrip,
  rigTrip,
  strategyWith,
  viewWith,
  type ViewOptions,
} from '../test-support/fixtures.js'
import { balanceFor, type Need } from './demand.js'
import { reservedUnits, stationNeeds } from './needs.js'
import { jobFor } from './production.js'
import { gameRules } from './rules.js'
import type { GameView } from './view.js'

const catalog = await loadGameCatalog()
const rules = gameRules(catalog)
const FACTORIES = { life_support: 2, radiators: 1, refinery: 2, assembler: 1 }

describe('gameRules', () => {
  it('orders the factories that use the products of others first', () => {
    expect(rules.factoryTypes).toEqual(['assembler', 'refinery'])
  })

  it('knows the building that cures each lack', () => {
    expect(rules.remedies).toEqual({
      power: 'fusion_reactor',
      cooling: 'radiators',
      storage: 'storage',
      factory_level: 'life_support',
    })
  })
})

describe('balanceFor', () => {
  const demandFor = (view: GameView, needs: readonly Need[]) =>
    balanceFor(view, rules, needs).demand

  it('counts what is held and what is on its way', () => {
    const view = viewWith({
      inventory: { metals: 30 },
      asteroids: [asteroid('a', { metals: 0.5, water: 0.5 })],
      rigTrips: [rigTrip('a', 40)],
      trips: [purchaseTrip('metals', 10), purchaseTrip('metals', 500, 'completed')],
    })
    expect(demandFor(view, [['metals', 100]])).toEqual(new Map([['metals', 40]]))
  })

  it('adds the inputs of what the station can make, down to the raw resources', () => {
    const view = viewWith({ levels: FACTORIES, inventory: { polymer_parts: 100, wire_spools: 60 } })
    // 10 kits are 5 cycles: 20 plates, 30 spools and 50 parts. 20 plates are 4 cycles of 10 metals.
    expect(demandFor(view, [['rig_kits', 10]])).toEqual(
      new Map([
        ['rig_kits', 10],
        ['metal_plates', 20],
        ['metals', 40],
      ]),
    )
  })

  it('asks for the component itself when the station cannot make it', () => {
    expect(demandFor(viewWith(), [['rig_kits', 10]])).toEqual(new Map([['rig_kits', 10]]))
  })

  it('counts a unit once when two needs want it', () => {
    const view = viewWith({ inventory: { metals: 50 } })
    expect(
      demandFor(view, [
        ['metals', 40],
        ['metals', 40],
      ]),
    ).toEqual(new Map([['metals', 30]]))
  })

  it('answers what no need takes as spare', () => {
    const view = viewWith({ inventory: { metals: 50, water: 10 } })
    expect(balanceFor(view, rules, [['metals', 40]]).spare).toEqual(
      new Map([
        ['metals', 10],
        ['water', 10],
      ]),
    )
  })
})

describe('stationNeeds', () => {
  it('lists the next level, the water, the open contracts, then the stocks of the strategy', () => {
    const profile = profileWith(catalog, { water_reserve_units: 300 })
    const step = {
      building: 'storage',
      level: 2,
      buildingId: null,
      cost: new Map([['metals', 75]]),
      reason: '',
    }
    const strategy = strategyWith({
      deliver: ['rig_kits'],
      produce: [{ resource: 'metal_plates', units: 200 }],
    })
    const view = viewWith({
      levels: FACTORIES,
      contracts: contractWeek([contract('rig_kits', { committed_units: 990 })]),
    })
    expect(stationNeeds(view, rules, profile, strategy, step)).toEqual([
      ['metals', 75],
      ['water', 300],
      ['rig_kits', 10],
      ['metal_plates', 200],
    ])
    expect(reservedUnits(profile, step)).toEqual(
      new Map([
        ['metals', 75],
        ['water', 300],
      ]),
    )
  })
})

describe('jobFor', () => {
  const refineryJob = (
    demand: Record<string, number>,
    options: ViewOptions,
    reserved: Record<string, number> = {},
  ) =>
    jobFor(
      viewWith({ levels: FACTORIES, ...options }),
      rules,
      'refinery',
      new Map(Object.entries(demand)),
      new Map(Object.entries(reserved)),
    )

  it('makes the product that lacks the most value, for as many cycles as it takes', () => {
    expect(
      refineryJob(
        { metal_plates: 60, wire_spools: 6 },
        { inventory: { metals: 1000, conductors: 1000 } },
      ),
    ).toMatchObject({
      buildingId: 'building-refinery',
      blueprint: { id: 'refine_metal_plates' },
      cycles: 10,
      reason: 'the station lacks metal_plates',
    })
  })

  it('passes over a blueprint whose first cycle the station cannot pay', () => {
    expect(
      refineryJob({ metal_plates: 60, wire_spools: 6 }, { inventory: { conductors: 8 } }),
    ).toMatchObject({ blueprint: { id: 'refine_wire_spools' }, cycles: 1 })
  })

  it('never uses the reserve', () => {
    const options = { inventory: { metals: 55 } }
    expect(refineryJob({ metal_plates: 60 }, options, { metals: 30 })?.cycles).toBe(2)
    expect(refineryJob({ metal_plates: 60 }, options, { metals: 50 })).toBeNull()
  })

  it('leaves the factory alone when nothing lacks, or when it is missing or being built', () => {
    expect(refineryJob({}, { inventory: { metals: 1000 } })).toBeNull()
    expect(
      refineryJob({ metal_plates: 60 }, { levels: {}, inventory: { metals: 1000 } }),
    ).toBeNull()
    expect(
      refineryJob(
        { metal_plates: 60 },
        {
          buildings: [building('refinery', 0, { status: 'constructing' })],
          inventory: { metals: 1000 },
        },
      ),
    ).toBeNull()
  })

  it('keeps a job that still makes what lacks, and replaces one that is done or useless', () => {
    const during = (blueprint: string, change: Parameters<typeof job>[1] = {}) =>
      refineryJob(
        { metal_plates: 60 },
        {
          buildings: [building('refinery', 2, { factory_job: job(blueprint, change) })],
          inventory: { metals: 1000 },
        },
      )
    expect(during('refine_metal_plates')).toBeNull()
    expect(during('refine_metal_plates', { cycles_completed: 9 })?.cycles).toBe(10)
    expect(during('refine_metal_plates', { status: 'completed' })).toMatchObject({
      cycles: 10,
      stopsJob: false,
    })
    expect(during('refine_wire_spools')).toMatchObject({
      blueprint: { id: 'refine_metal_plates' },
      stopsJob: true,
    })
  })
})
