import type { MapAsteroid } from '@beltwork/contracts'
import {
  distanceUnits,
  previewMiningTrip,
  type MiningTripPreview,
  type Random01,
} from '@beltwork/domain'
import type { BotProfileConfig, BotStrategy } from '@beltwork/game-config'
import { isStorageHigh } from './build.js'
import { bestBid } from './market.js'
import { WATER } from './needs.js'
import { pickNearBest } from './pick.js'
import type { GameRules } from './rules.js'
import { unitsOf, type Units } from './units.js'
import { availableUnits, storageShare, type GameView } from './view.js'

const MINUTE_MS = 60_000

/** An asteroid the bot has scanned. */
export type ScannedAsteroid = Extract<MapAsteroid, { readonly is_scanned: true }>

/** A rig trip a bot could start now, with what it brings home. */
export interface MiningOption {
  readonly asteroid: ScannedAsteroid
  readonly trip: MiningTripPreview
}

/** The asteroid chosen for a rig, and why. */
export interface MiningChoice extends MiningOption {
  readonly reason: string
}

/** Every trip that a rig launched now can make: the scanned asteroids in range with units left. */
export function miningOptions(view: GameView): MiningOption[] {
  const { mining_rig: rig, docks_mining_rate_units_per_min: rate } = view.station
  if (rig === null || rate === null) {
    return []
  }
  return view.map.asteroids.flatMap((asteroid): MiningOption[] => {
    if (!asteroid.is_scanned || !asteroid.in_scan_range || asteroid.composition === undefined) {
      return []
    }
    const trip = previewMiningTrip({
      rig: { cargoUnits: rig.cargo_units, moveSpeedUnitsPerMin: rig.move_speed_units_per_min },
      miningRateUnitsPerMin: rate * (asteroid.yield_multiplier ?? 1),
      stationPosition: view.station,
      asteroidPosition: asteroid,
      asteroidRemainingUnits: asteroid.scanned_remaining_units,
      composition: asteroid.composition,
    })
    return trip === null ? [] : [{ asteroid, trip }]
  })
}

/** The asteroids in range that the bot has never scanned, the nearest first. */
export function asteroidsToScan(view: GameView, limit: number): MapAsteroid[] {
  return view.map.asteroids
    .filter((asteroid) => !asteroid.is_scanned && asteroid.in_scan_range)
    .sort((left, right) => distanceUnits(view.station, left) - distanceUnits(view.station, right))
    .slice(0, limit)
}

/** Whether what the bot knows of an asteroid is too old to send a rig on it. */
export function isScanOld(asteroid: ScannedAsteroid, view: GameView, rules: GameRules): boolean {
  return view.at - Date.parse(asteroid.scanned_at) > rules.play.scan_refresh_minutes * MINUTE_MS
}

/** Whether the station holds, or awaits, less water than its reserve. */
export function lacksWater(view: GameView, profile: BotProfileConfig): boolean {
  return unitsOf(availableUnits(view), WATER) < profile.water_reserve_units
}

/**
 * Whether a bot sends its rigs out: while its storage is below the share of its profile, and above
 * it only for water. A full storage refuses launches, so a sensible player keeps room.
 */
export function mayMine(view: GameView, profile: BotProfileConfig): boolean {
  return (
    !isStorageHigh(storageShare(view), profile.storage_high_permille) || lacksWater(view, profile)
  )
}

/**
 * The asteroid for the next rig. The first of these that any asteroid serves decides: water below
 * the reserve, what the station lacks, the resources of the strategy, and the load that the hubs
 * pay the most for. Asteroids compare by the value per minute of the trip.
 *
 * @param demand What the station lacks (`demandFor`).
 * @returns The choice, or `null` when no asteroid in range is worth a trip.
 */
export function asteroidFor(
  view: GameView,
  rules: GameRules,
  profile: BotProfileConfig,
  strategy: BotStrategy,
  demand: Units,
  random: Random01,
): MiningChoice | null {
  const options = miningOptions(view)
  const lackValue = (lack: Units) => (option: MiningOption) =>
    loadValue(option, (resource, units) => {
      return Math.min(units, unitsOf(lack, resource)) * unitsOf(rules.values, resource)
    })
  const goals: { readonly reason: string; readonly value: (option: MiningOption) => number }[] = [
    ...(lacksWater(view, profile)
      ? [
          {
            reason: 'water below the reserve',
            value: lackValue(new Map([[WATER, profile.water_reserve_units]])),
          },
        ]
      : []),
    { reason: 'raw resources the station lacks', value: lackValue(demand) },
    {
      reason: 'resources the strategy wants mined',
      value: (option) =>
        loadValue(option, (resource, units) =>
          strategy.mine.includes(resource) ? units * unitsOf(rules.values, resource) : 0,
        ),
    },
    {
      reason: 'the load that sells for the most',
      value: (option) =>
        loadValue(option, (resource, units) => units * (bestBid(view, resource, units)?.bid ?? 0)),
    },
  ]
  for (const { reason, value } of goals) {
    const choice = pickNearBest(
      options,
      (option) => value(option) / option.trip.roundTripMs,
      rules.play.choice_slack_permille,
      random,
    )
    if (choice !== null) {
      return { ...choice, reason }
    }
  }
  return null
}

function loadValue(
  option: MiningOption,
  valueOf: (resource: string, units: number) => number,
): number {
  let value = 0
  for (const [resource, units] of option.trip.cargo) {
    value += valueOf(resource, units)
  }
  return value
}

/**
 * How long the station's rigs need to bring units of a resource, all of them on the asteroid that
 * brings it fastest.
 *
 * @returns Milliseconds, `Infinity` when no asteroid in range holds the resource.
 */
export function miningMs(view: GameView, resource: string, units: number): number {
  const rigs = Math.max(1, view.station.mining_rig_capacity)
  return Math.min(
    Infinity,
    ...miningOptions(view).map(({ trip }) => {
      const load = trip.cargo.get(resource) ?? 0
      return load === 0 ? Infinity : Math.ceil(units / load / rigs) * trip.roundTripMs
    }),
  )
}
