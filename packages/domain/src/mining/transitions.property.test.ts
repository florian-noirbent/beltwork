import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { Point } from '../geometry/point.js'
import type { MiningOperation, MiningRig } from './operation.js'
import {
  arriveAtAsteroid,
  completeMining,
  launchMiningOperation,
  recallMiningOperation,
  returnHome,
  type MiningTransition,
} from './transitions.js'

/**
 * Property tests of the haul fixed at launch (decision D15, ADR-0010). A small belt model plays
 * the role of the API: one asteroid shared by a few stations, launches and recalls as commands at
 * the clock time, and the phase ends applied at their own instant but whenever a "worker" gets to
 * them, in any order and with any delay.
 */

const rig: MiningRig = { cargoUnits: 40, moveSpeedUnitsPerMin: 60, miningSpeedUnitsPerMin: 30 }
const asteroidPosition: Point = { x: 0, y: 0 }
/** Three stations at different distances, so their rigs arrive and finish at different times. */
const stationPositions: readonly Point[] = [
  { x: 30, y: 40 },
  { x: -120, y: 0 },
  { x: 0, y: 7 },
]
const WINDOW_MS = 10_000
const composition = { iron_ore: 0.7, water_ice: 0.3 }

/** One step of a play session. */
type Step =
  /** The clock moves on by `ms`. */
  | { readonly kind: 'wait'; readonly ms: number }
  /** A station launches a rig at the clock time. */
  | { readonly kind: 'launch'; readonly station: number }
  /** The player recalls one of the operations (picked modulo their number) at the clock time. */
  | { readonly kind: 'recall'; readonly pick: number }
  /** The worker applies a due phase end of one operation (picked modulo their number). */
  | { readonly kind: 'work'; readonly pick: number }

const stepArbitrary: fc.Arbitrary<Step> = fc.oneof(
  fc.record({ kind: fc.constant('wait' as const), ms: fc.integer({ min: 0, max: 120_000 }) }),
  fc.record({
    kind: fc.constant('launch' as const),
    station: fc.integer({ min: 0, max: stationPositions.length - 1 }),
  }),
  fc.record({ kind: fc.constant('recall' as const), pick: fc.nat() }),
  fc.record({ kind: fc.constant('work' as const), pick: fc.nat() }),
)

/** The shared asteroid, the operations and the units credited to stations so far. */
interface Belt {
  remainingUnits: number
  readonly operations: MiningOperation[]
  /** The return reason carried to `returnHome`, per operation id, as the return event does. */
  readonly returnReasons: Map<string, MiningTransition['returnReason']>
  /** Units credited per operation id. */
  readonly credited: Map<string, number>
}

function applyTransition(belt: Belt, index: number, step: MiningTransition): void {
  const change = step.asteroidChange
  if (change !== null) {
    belt.remainingUnits += change.kind === 'reserve' ? -change.units : change.units
    expect(belt.remainingUnits).toBe(change.remainingUnits)
  }
  belt.operations[index] = step.operation
  if (step.returnReason !== null) {
    belt.returnReasons.set(step.operation.id, step.returnReason)
  }
  const units = [...step.cargo.values()].reduce((sum, amount) => sum + amount, 0)
  if (units > 0) {
    belt.credited.set(step.operation.id, units)
  }
}

/**
 * Applies the phase end of an operation at its own instant: the transition that ends its current
 * phase, at `phaseFinishAt`.
 */
function endPhase(operation: MiningOperation, returnReasons: Belt['returnReasons']) {
  const at = operation.phaseFinishAt!
  switch (operation.phase) {
    case 'flying_to_destination':
      return arriveAtAsteroid(operation, at, rig)
    case 'mining':
      return completeMining(operation, at)
    case 'returning':
      return returnHome(operation, at, composition, returnReasons.get(operation.id) ?? null)
  }
}

/** Units the operations hold, mined or not, and not yet credited. */
function heldUnits(belt: Belt): number {
  return belt.operations
    .filter((operation) => operation.completedAt === null)
    .reduce((sum, operation) => sum + operation.quantityTarget, 0)
}

function creditedUnits(belt: Belt): number {
  return [...belt.credited.values()].reduce((sum, units) => sum + units, 0)
}

/**
 * Plays the steps, then lets every rig come home, and checks after each step that the units of
 * the asteroid, of the operations and of the stations add up to the asteroid's first units.
 */
function play(initialUnits: number, steps: readonly Step[]): Belt {
  const belt: Belt = {
    remainingUnits: initialUnits,
    operations: [],
    returnReasons: new Map(),
    credited: new Map(),
  }
  let clock = 0
  const conserved = () => {
    expect(belt.remainingUnits).toBeGreaterThanOrEqual(0)
    expect(belt.remainingUnits + heldUnits(belt) + creditedUnits(belt)).toBe(initialUnits)
  }

  for (const step of steps) {
    const index = 'pick' in step ? step.pick % Math.max(1, belt.operations.length) : 0
    const operation = belt.operations[index]
    switch (step.kind) {
      case 'wait':
        clock += step.ms
        break
      case 'launch': {
        const launch = launchMiningOperation({
          id: `op-${belt.operations.length}`,
          at: clock,
          rig,
          rigSlots: 1_000,
          activeOperations: 0,
          stationPosition: stationPositions[step.station]!,
          asteroid: {
            id: 'asteroid-1',
            position: asteroidPosition,
            remainingUnits: belt.remainingUnits,
            isDepleted: belt.remainingUnits === 0,
          },
          estimatedAsteroidRemainingUnits: null,
          stationOverCapacity: false,
          launchUnderpowered: false,
        })
        if (launch.ok) {
          belt.operations.push(launch.transition.operation)
          applyTransition(belt, belt.operations.length - 1, launch.transition)
        } else {
          expect(launch.refusal.code).toBe('asteroid_exhausted')
          expect(belt.remainingUnits).toBe(0)
        }
        break
      }
      case 'recall': {
        if (operation === undefined || operation.completedAt !== null) {
          break
        }
        const recall = recallMiningOperation(operation, rig, {
          at: Math.max(clock, operation.phaseStartedAt),
          asteroidRemainingUnits: belt.remainingUnits,
          instantRecallWindowMs: WINDOW_MS,
        })
        if (recall.ok) {
          applyTransition(belt, index, recall.transition)
        }
        break
      }
      case 'work':
        if (
          operation !== undefined &&
          operation.completedAt === null &&
          operation.phaseFinishAt !== null &&
          operation.phaseFinishAt <= clock
        ) {
          applyTransition(belt, index, endPhase(operation, belt.returnReasons))
        }
        break
    }
    conserved()
  }

  for (const [index] of belt.operations.entries()) {
    while (belt.operations[index]!.completedAt === null) {
      applyTransition(belt, index, endPhase(belt.operations[index]!, belt.returnReasons))
      conserved()
    }
  }
  return belt
}

describe('mining with the haul fixed at launch', () => {
  it('conserves units across launches, recalls and late phase ends of several stations', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 300 }),
        fc.array(stepArbitrary, { maxLength: 60 }),
        (initialUnits, steps) => {
          const belt = play(initialUnits, steps)
          expect(heldUnits(belt)).toBe(0)
          expect(belt.remainingUnits + creditedUnits(belt)).toBe(initialUnits)
          for (const operation of belt.operations) {
            expect(belt.credited.get(operation.id) ?? 0).toBe(operation.quantity)
            expect(operation.quantity).toBeLessThanOrEqual(rig.cargoUnits)
          }
        },
      ),
    )
  })

  it('gives the same cargo whatever the order and delay of the phase ends', () => {
    const launchesOnly = fc.array(
      fc.oneof(
        fc.record({ kind: fc.constant('wait' as const), ms: fc.integer({ min: 0, max: 60_000 }) }),
        fc.record({
          kind: fc.constant('launch' as const),
          station: fc.integer({ min: 0, max: stationPositions.length - 1 }),
        }),
      ),
      { maxLength: 20 },
    )
    const workOnly = fc.array(
      fc.oneof(
        fc.record({ kind: fc.constant('wait' as const), ms: fc.integer({ min: 0, max: 200_000 }) }),
        fc.record({ kind: fc.constant('work' as const), pick: fc.nat() }),
      ),
      { maxLength: 60 },
    )
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 300 }),
        launchesOnly,
        workOnly,
        (initialUnits, launches, work) => {
          // The worker on time: nothing but the launches, then every phase end in turn.
          const onTime = play(initialUnits, launches)
          // A late, unordered worker: phase ends picked at random once due, after a delay.
          const late = play(initialUnits, [...launches, ...work])

          expect(late.credited).toEqual(onTime.credited)
          expect(late.operations).toEqual(onTime.operations)
          expect(late.returnReasons).toEqual(onTime.returnReasons)
        },
      ),
    )
  })
})
