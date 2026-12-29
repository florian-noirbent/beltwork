import { describe, expect, it } from 'vitest'
import { asteroidOccupiedUntil, findsAsteroidOccupied, type AsteroidVisit } from './occupancy.js'

const MINUTE = 60_000

/** Launched at 0, arrives at `arrival` and mines for `minutes`, in minutes. */
function flying(
  id: string,
  arrival: number,
  minutes: number,
  change: Partial<AsteroidVisit> = {},
): AsteroidVisit {
  return {
    id,
    phase: 'flying_to_destination',
    startedAt: 0,
    phaseStartedAt: 0,
    phaseFinishAt: arrival * MINUTE,
    travelMs: arrival * MINUTE,
    quantityTarget: minutes * 60,
    miningRateUnitsPerMin: 60,
    returnReason: null,
    ...change,
  }
}

function mining(id: string, arrival: number, minutes: number): AsteroidVisit {
  return flying(id, arrival, minutes, {
    phase: 'mining',
    phaseStartedAt: arrival * MINUTE,
    phaseFinishAt: (arrival + minutes) * MINUTE,
  })
}

/** Left the asteroid, or turned round, at `leftAt`. */
function returning(
  id: string,
  arrival: number,
  leftAt: number,
  returnReason: AsteroidVisit['returnReason'] = 'cargo_full',
): AsteroidVisit {
  return flying(id, arrival, 0, {
    phase: 'returning',
    phaseStartedAt: leftAt * MINUTE,
    phaseFinishAt: (leftAt + arrival) * MINUTE,
    returnReason,
  })
}

const rig = flying('rig', 10, 5)

describe('findsAsteroidOccupied', () => {
  it.each([
    ['nobody else', []],
    ['only its own row', [rig]],
    ['a rig that leaves as it arrives', [mining('a', 5, 5)]],
    ['a rig that left before', [returning('a', 5, 9)]],
    ['a rig recalled on its way out', [returning('a', 9, 4, null)]],
    ['a rig that turned back there', [returning('a', 10, 10, 'destination_occupied')]],
    ['a rig that arrives later', [flying('a', 11, 5)]],
    ['a rig that arrives with nothing to mine', [flying('a', 9, 0)]],
  ])('finds it free with %s', (_, others) => {
    expect(findsAsteroidOccupied(rig, others)).toBe(false)
  })

  it.each([
    ['a rig that mines', [mining('a', 5, 6)]],
    ['a rig that mined then and has left since', [returning('a', 5, 11)]],
    ['a rig that arrived before, whose station is not settled yet', [flying('a', 9, 5)]],
    ['a rig whose stay is already stored, although it arrived later', [mining('a', 12, 5)]],
  ])('finds it occupied with %s', (_, others) => {
    expect(findsAsteroidOccupied(rig, others)).toBe(true)
  })

  it('does not count a rig that itself turns back', () => {
    // `a` keeps `b` away, so the asteroid is free again when `a` leaves.
    const others = [flying('b', 6, 20), mining('a', 5, 4)]
    expect(findsAsteroidOccupied(rig, others)).toBe(false)
    expect(findsAsteroidOccupied(flying('b', 6, 20), [others[1]!, rig])).toBe(true)
  })

  it('gives a tie to the rig launched first, then to the lower id', () => {
    const later = flying('a', 10, 5, { startedAt: MINUTE })
    expect(findsAsteroidOccupied(rig, [later])).toBe(false)
    expect(findsAsteroidOccupied(later, [rig])).toBe(true)
    const twin = flying('twin', 10, 5)
    expect(findsAsteroidOccupied(rig, [twin])).toBe(false)
    expect(findsAsteroidOccupied(twin, [rig])).toBe(true)
  })
})

describe('asteroidOccupiedUntil', () => {
  it('gives the end of the stay at the instant, settled or not', () => {
    for (const visit of [mining('a', 5, 5), flying('a', 5, 5)]) {
      expect(asteroidOccupiedUntil([visit], 5 * MINUTE - 1)).toBeNull()
      expect(asteroidOccupiedUntil([visit], 5 * MINUTE)).toBe(10 * MINUTE)
      expect(asteroidOccupiedUntil([visit], 10 * MINUTE)).toBeNull()
    }
  })
})
