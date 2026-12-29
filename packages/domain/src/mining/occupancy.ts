import { miningDurationMs } from './durations.js'
import type { MiningOperation } from './operation.js'

/** What says when a rig of any station is at its asteroid: a part of its operation. */
export type AsteroidVisit = Pick<
  MiningOperation,
  | 'id'
  | 'phase'
  | 'startedAt'
  | 'phaseStartedAt'
  | 'phaseFinishAt'
  | 'travelMs'
  | 'quantityTarget'
  | 'miningRateUnitsPerMin'
  | 'returnReason'
>

/** The time in which a rig mines, its end not included. */
interface Stay {
  readonly from: number
  readonly until: number
}

/** `null` for a stay that takes no time, which keeps no other rig away. */
function stayBetween(from: number, until: number | null): Stay | null {
  return until === null || until <= from ? null : { from, until }
}

/** `null` for a rig that still flies out, and for one that turned back before it mined. */
function recordedStay(visit: AsteroidVisit): Stay | null {
  switch (visit.phase) {
    case 'flying_to_destination':
      return null
    case 'mining':
      return stayBetween(visit.phaseStartedAt, visit.phaseFinishAt)
    case 'returning':
      return visit.returnReason === 'destination_occupied'
        ? null
        : stayBetween(visit.startedAt + visit.travelMs, visit.phaseStartedAt)
  }
}

function overlaps(left: Stay, right: Stay): boolean {
  return left.from < right.until && right.from < left.until
}

/** The stay of a rig that flies out, if it finds the asteroid free. */
function expectedStay(visit: AsteroidVisit): Stay | null {
  if (visit.phase !== 'flying_to_destination' || visit.phaseFinishAt === null) {
    return null
  }
  const miningMs = miningDurationMs(visit.quantityTarget, visit.miningRateUnitsPerMin)
  return stayBetween(visit.phaseFinishAt, visit.phaseFinishAt + miningMs)
}

function compareArrivals(
  left: { readonly visit: AsteroidVisit; readonly stay: Stay },
  right: { readonly visit: AsteroidVisit; readonly stay: Stay },
): number {
  return (
    left.stay.from - right.stay.from ||
    left.visit.startedAt - right.visit.startedAt ||
    (left.visit.id < right.visit.id ? -1 : 1)
  )
}

/**
 * The stays at one asteroid by rig, of the rigs that mine there, mined there or will: one rig mines
 * at a time, the first to arrive, and a rig that arrives meanwhile turns back (ADR-0017). At the
 * same instant the rig launched first wins, then the one with the lower id.
 *
 * The stations are settled in any order, so a stored rig may still fly out although it arrived. Its
 * outcome follows from the others, hence the replay of the arrivals in time order.
 */
function asteroidStays(visits: readonly AsteroidVisit[]): ReadonlyMap<string, Stay> {
  const stays = new Map<string, Stay>()
  for (const visit of visits) {
    const stay = recordedStay(visit)
    if (stay !== null) {
      stays.set(visit.id, stay)
    }
  }
  const arrivals = visits
    .flatMap((visit) => {
      const stay = expectedStay(visit)
      return stay === null ? [] : [{ visit, stay }]
    })
    .sort(compareArrivals)
  for (const { visit, stay } of arrivals) {
    if (![...stays.values()].some((other) => overlaps(stay, other))) {
      stays.set(visit.id, stay)
    }
  }
  return stays
}

/** Whether a rig that flies out finds another one mining when it arrives. */
export function findsAsteroidOccupied(
  operation: AsteroidVisit,
  visits: readonly AsteroidVisit[],
): boolean {
  const others = visits.filter(({ id }) => id !== operation.id)
  return (
    expectedStay(operation) !== null && !asteroidStays([...others, operation]).has(operation.id)
  )
}

/** When the rig that mines at `at` will leave if nothing recalls it, or `null` without one. */
export function asteroidOccupiedUntil(visits: readonly AsteroidVisit[], at: number): number | null {
  for (const stay of asteroidStays(visits).values()) {
    if (stay.from <= at && at < stay.until) {
      return stay.until
    }
  }
  return null
}
