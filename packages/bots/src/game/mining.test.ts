import { loadGameCatalog } from '@beltwork/game-config/loader'
import { describe, expect, it } from 'vitest'
import {
  asteroid,
  commodity,
  hoursLater,
  hub,
  profileWith,
  rigTrip,
  strategyWith,
  viewWith,
  type ViewOptions,
} from '../test-support/fixtures.js'
import { constantRandom } from '../test-support/session.js'
import {
  asteroidFor,
  asteroidsToScan,
  isScanOld,
  mayMine,
  miningMs,
  miningOptions,
} from './mining.js'
import { gameRules } from './rules.js'

const catalog = await loadGameCatalog()
const rules = gameRules(catalog)

const metal = asteroid('metal', { metals: 1 })
const ice = asteroid('ice', { water: 1 })
const copper = asteroid('copper', { conductors: 1 })

describe('asteroidFor', () => {
  const choose = (
    options: ViewOptions,
    { demand = {}, mine = [] as string[], reserve = 0, random = 0 } = {},
  ) => {
    const choice = asteroidFor(
      viewWith({ asteroids: [metal, ice, copper], ...options }),
      rules,
      profileWith(catalog, { water_reserve_units: reserve }),
      strategyWith({ mine }),
      new Map(Object.entries(demand)),
      constantRandom(random),
    )
    return choice === null ? null : [choice.asteroid.id, choice.reason]
  }

  it('fetches water first when the station is below its reserve', () => {
    expect(choose({}, { reserve: 300, demand: { metals: 500 } })).toEqual([
      'ice',
      'water below the reserve',
    ])
  })

  it('then fetches what lacks, then what the strategy wants, then what sells best', () => {
    const market = { hubs: [hub('h', [commodity('conductors', 400), commodity('metals', 200)])] }
    expect(choose(market, { demand: { metals: 500 }, mine: ['water'] })).toEqual([
      'metal',
      'raw resources the station lacks',
    ])
    expect(choose(market, { mine: ['water'] })).toEqual([
      'ice',
      'resources the strategy wants mined',
    ])
    expect(choose(market)).toEqual(['copper', 'the load that sells for the most'])
  })

  it('leaves out an asteroid that has a rig of the station, until that rig flies home', () => {
    const demand = { metals: 500 }
    const out = rigTrip('metal', 100)
    expect(choose({ rigTrips: [out] }, { demand })).toBeNull()
    expect(choose({ rigTrips: [{ ...out, status: 'mining' }] }, { demand })).toBeNull()
    expect(choose({ rigTrips: [{ ...out, status: 'returning' }] }, { demand })?.[0]).toBe('metal')
  })

  it('leaves out an asteroid where another rig still mines at the arrival', () => {
    const demand = { metals: 500 }
    const occupied = (hours: number) => ({
      asteroids: [asteroid('metal', { metals: 1 }, { occupied_until: hoursLater(hours) })],
    })
    expect(choose(occupied(1000), { demand })).toBeNull()
    expect(choose(occupied(0), { demand })?.[0]).toBe('metal')
  })

  it('answers null when no asteroid is worth a trip', () => {
    expect(choose({})).toBeNull()
    expect(choose({ asteroids: [] }, { demand: { metals: 5 } })).toBeNull()
  })

  it('prefers the shorter trip, and picks at random among those about as good', () => {
    const far = asteroid('far', { metals: 1 }, { x: 1000 })
    const twin = asteroid('twin', { metals: 1 }, { x: 101 })
    const demand = { metals: 500 }
    expect(choose({ asteroids: [far, metal] }, { demand, random: 0.99 })?.[0]).toBe('metal')
    expect(choose({ asteroids: [metal, twin] }, { demand, random: 0 })?.[0]).toBe('metal')
    expect(choose({ asteroids: [metal, twin] }, { demand, random: 0.99 })?.[0]).toBe('twin')
  })
})

describe('mayMine', () => {
  it('stops above the storage share of the profile, but never for water', () => {
    const profile = profileWith(catalog, { storage_high_permille: 700, water_reserve_units: 100 })
    const water = { inventory: { water: 100 } }
    expect(mayMine(viewWith({ ...water, storageShare: 0.69 }), profile)).toBe(true)
    expect(mayMine(viewWith({ ...water, storageShare: 0.7 }), profile)).toBe(false)
    expect(mayMine(viewWith({ storageShare: 0.7 }), profile)).toBe(true)
  })
})

describe('the asteroids of a view', () => {
  it('scans the nearest unknown ones in range', () => {
    const unknown = (id: string, x: number, in_scan_range = true) => ({
      id,
      x,
      y: 0,
      is_scanned: false as const,
      in_scan_range,
      positioned_at: hoursLater(0),
      drift: { x: 0, y: 0 },
      occupied_until: null,
    })
    const view = viewWith({
      asteroids: [
        unknown('b', 50),
        unknown('c', 90),
        unknown('a', 10),
        unknown('out', 5, false),
        ice,
      ],
    })
    expect(asteroidsToScan(view, 2).map(({ id }) => id)).toEqual(['a', 'b'])
  })

  it('leaves out those a rig cannot use', () => {
    const view = viewWith({
      asteroids: [
        asteroid('empty', { metals: 1 }, { scanned_remaining_units: 0 }),
        asteroid('out', { metals: 1 }, { in_scan_range: false }),
        asteroid('unknown template', {}, { composition: undefined }),
        metal,
      ],
    })
    expect(miningOptions(view).map((option) => option.asteroid.id)).toEqual(['metal'])
  })

  it('calls a scan old after the refresh time of the config', () => {
    const hours = rules.play.scan_refresh_minutes / 60
    const scanned = (at: number) => asteroid('a', { metals: 1 }, { scanned_at: hoursLater(at) })
    expect(isScanOld(scanned(-hours), viewWith(), rules)).toBe(false)
    expect(isScanOld(scanned(-hours - 0.1), viewWith(), rules)).toBe(true)
  })

  it('estimates how long the rigs need for a resource', () => {
    const view = viewWith({ asteroids: [metal] })
    const [option] = miningOptions(view)
    const trip = option?.trip.roundTripMs ?? 0
    expect(trip).toBeGreaterThan(0)
    expect(miningMs(view, 'metals', 300)).toBe(2 * trip)
    expect(miningMs(viewWith({ asteroids: [metal], rigs: 2 }), 'metals', 300)).toBe(2 * trip)
    const twin = asteroid('twin', { metals: 1 })
    expect(miningMs(viewWith({ asteroids: [metal, twin], rigs: 2 }), 'metals', 300)).toBe(trip)
    expect(miningMs(view, 'water', 1)).toBe(Infinity)
  })
})
