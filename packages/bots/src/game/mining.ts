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
import { availableUnits, storageShare, type GameView, type PlacedAsteroid } from './view.js'

const MINUTE_MS = 60_000

type ScannedAsteroid = Extract<PlacedAsteroid, { readonly is_scanned: true }>

interface MiningOption {
  readonly asteroid: ScannedAsteroid
  readonly trip: MiningTripPreview
}

export interface MiningChoice extends MiningOption {
  readonly reason: string
}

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

export function asteroidsToScan(view: GameView, limit: number): PlacedAsteroid[] {
  return view.map.asteroids
    .filter((asteroid) => !asteroid.is_scanned && asteroid.in_scan_range)
    .sort((left, right) => distanceUnits(view.station, left) - distanceUnits(view.station, right))
    .slice(0, limit)
}

export function isScanOld(asteroid: ScannedAsteroid, view: GameView, rules: GameRules): boolean {
  return view.at - Date.parse(asteroid.scanned_at) > rules.play.scan_refresh_minutes * MINUTE_MS
}

/**
 * Whether a rig sent now would mine: no rig of the station is there or on its way, and the rig that
 * mines there, of any player, is gone by the arrival.
 */
function isOpen({ asteroid, trip }: MiningOption, view: GameView): boolean {
  const occupiedUntil = asteroid.occupied_until
  return (
    !view.station.active_mining_operations.some(
      (operation) => operation.asteroid_id === asteroid.id && operation.status !== 'returning',
    ) &&
    (occupiedUntil === null || Date.parse(occupiedUntil) <= view.at + trip.travelMs)
  )
}

/** Units on their way count as held. */
function lacksWater(view: GameView, profile: BotProfileConfig): boolean {
  return unitsOf(availableUnits(view), WATER) < profile.water_reserve_units
}

/**
 * Above the storage share of its profile, a bot mines only for water, since a full storage refuses
 * launches.
 */
export function mayMine(view: GameView, profile: BotProfileConfig): boolean {
  return (
    !isStorageHigh(storageShare(view), profile.storage_high_permille) || lacksWater(view, profile)
  )
}

/**
 * The first of these that any asteroid serves decides: water below the reserve, what the station
 * lacks, the resources of the strategy, and the load that the hubs pay the most for.
 */
export function asteroidFor(
  view: GameView,
  rules: GameRules,
  profile: BotProfileConfig,
  strategy: BotStrategy,
  demand: Units,
  random: Random01,
): MiningChoice | null {
  const options = miningOptions(view).filter((option) => isOpen(option, view))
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

/** With the rigs on the asteroids that bring the resource fastest, one rig on each. */
export function miningMs(view: GameView, resource: string, units: number): number {
  const trips = miningOptions(view)
    .map(({ trip }) => ({ load: trip.cargo.get(resource) ?? 0, ms: trip.roundTripMs }))
    .filter(({ load }) => load > 0)
    .sort((left, right) => left.ms / left.load - right.ms / right.load)
    .slice(0, Math.max(1, view.station.mining_rig_capacity))
  let fastest = Infinity
  let load = 0
  let slowestMs = 0
  for (const trip of trips) {
    load += trip.load
    slowestMs = Math.max(slowestMs, trip.ms)
    fastest = Math.min(fastest, Math.ceil(units / load) * slowestMs)
  }
  return fastest
}
