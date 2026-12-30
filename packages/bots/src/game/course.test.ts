import { loadGameCatalog } from '@beltwork/game-config/loader'
import { describe, expect, it } from 'vitest'
import { hub, profileWith, viewWith } from '../test-support/fixtures.js'
import { nextCourse } from './course.js'
import { gameRules } from './rules.js'
import { withStation } from './view.js'

const catalog = await loadGameCatalog()
const loaded = gameRules(catalog)
const rules = {
  ...loaded,
  play: {
    ...loaded.play,
    course_permille: 100,
    course_min_units: 60,
    course_hub_distance_units: 1_500,
  },
}
const profile = profileWith(catalog, { water_reserve_units: 100 })

/** 3.6 units an hour burn 1 water per unit. */
const drift = {
  speed_units_per_hour: 3.6,
  reach_units: 600,
  consumes: [{ resource_key: 'water', rate_millionths_per_ms: 1 }],
  min_border_distance: 1_000,
  min_hub_distance: 500,
  min_station_distance: 120,
}

function viewAt(water: number, change: Partial<ReturnType<typeof viewWith>['station']> = {}) {
  const view = viewWith({ inventory: { water }, hubs: [hub('ares_depot', [], { x: 0, y: 5_000 })] })
  return { ...view, station: { ...view.station, x: 5_000, y: 5_000, drift, ...change } }
}

/** Gives the values in turn. */
function randomOf(...values: number[]) {
  return () => values.shift() ?? 0
}

it('places the station of a command where its course has brought it by now', () => {
  const view = viewAt(2_000)
  const course = {
    to_x: 5_100,
    to_y: 5_000,
    speed_units_per_hour: 4,
    started_at: new Date(view.at - 10 * 3_600_000).toISOString(),
  }
  expect(withStation(view, { ...view.station, course }).station).toMatchObject({ x: 5_040, course })
})

describe('nextCourse', () => {
  it('goes towards a hub that is far, or in any direction', () => {
    expect(nextCourse(viewAt(2_000), rules, profile, randomOf(0, 0.4, 1))).toEqual({
      target: { x: 4_400, y: 5_000 },
      reason: 'drifts closer to ares_depot',
    })
    expect(nextCourse(viewAt(2_000), rules, profile, randomOf(0, 0.6, 0.25, 0))).toEqual({
      target: { x: 5_000, y: 5_060 },
      reason: 'drifts to another part of the belt',
    })
  })

  it('goes no farther than the water above the reserve lasts', () => {
    const plan = nextCourse(viewAt(300), rules, profile, randomOf(0, 0.4, 1))
    expect(plan?.target.x).toBe(4_800)
    expect(nextCourse(viewAt(150), rules, profile, randomOf(0, 0.4, 1))).toBeNull()
  })

  it('leaves a station alone most of the time, on a course, or without thrusters', () => {
    const course = { to_x: 0, to_y: 0, speed_units_per_hour: 4, started_at: null }
    expect(nextCourse(viewAt(2_000), rules, profile, randomOf(0.1))).toBeNull()
    expect(nextCourse(viewAt(2_000, { course }), rules, profile, randomOf(0))).toBeNull()
    expect(nextCourse(viewAt(2_000, { drift: null }), rules, profile, randomOf(0))).toBeNull()
  })
})
