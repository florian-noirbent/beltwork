import { distanceUnits, type Point, type Random01 } from '@beltwork/domain'
import type { BotProfileConfig } from '@beltwork/game-config'
import { permille, unitsOf } from './units.js'
import type { GameRules } from './rules.js'
import { inventoryOf, type GameView } from './view.js'

const MS_PER_HOUR = 3_600_000
const MILLIONTHS_PER_UNIT = 1_000_000

interface CoursePlan {
  readonly target: Point
  readonly reason: string
}

/**
 * Now and then a new course for a parked station: towards the nearest hub while that is far, or
 * somewhere else. It is as long as the water above the reserve lasts. The API parks the station in a
 * free place, so the target needs no check.
 */
export function nextCourse(
  view: GameView,
  { play }: GameRules,
  profile: BotProfileConfig,
  random: Random01,
): CoursePlan | null {
  const { drift, course, x, y } = view.station
  if (drift === null || course !== null || random() >= permille(play.course_permille)) {
    return null
  }
  const stock = inventoryOf(view)
  const supplied = drift.consumes.map(({ resource_key, rate_millionths_per_ms }) => {
    const spare = unitsOf(stock, resource_key) - profile.water_reserve_units
    const hours = (spare * MILLIONTHS_PER_UNIT) / rate_millionths_per_ms / MS_PER_HOUR
    return hours * drift.speed_units_per_hour
  })
  const reach = Math.min(drift.reach_units, ...supplied)
  if (reach < play.course_min_units) {
    return null
  }
  const from = { x, y }
  const [hub] = [...view.hubs.hubs].sort(
    (one, other) => distanceUnits(from, one) - distanceUnits(from, other),
  )
  const towardsHub =
    hub !== undefined && distanceUnits(from, hub) > play.course_hub_distance_units && random() < 0.5
  const angle = towardsHub ? Math.atan2(hub.y - y, hub.x - x) : random() * 2 * Math.PI
  const length = play.course_min_units + random() * (reach - play.course_min_units)
  return {
    target: {
      x: Math.round(x + Math.cos(angle) * length),
      y: Math.round(y + Math.sin(angle) * length),
    },
    reason: towardsHub ? `drifts closer to ${hub.id}` : 'drifts to another part of the belt',
  }
}
