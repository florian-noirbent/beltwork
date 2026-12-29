import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { Point } from '../geometry/point.js'
import type { MiningOperation, MiningRig } from './operation.js'
import { endDueMiningPhases, type MiningRules } from './phase-ends.js'
import {
  arriveAtAsteroid,
  completeMining,
  launchMiningOperation,
  recallMiningOperation,
  returnHome,
  type MiningTransition,
} from './transitions.js'

/**
 * The haul is fixed at launch (ADR-0010). A small belt model plays the role of the API: one
 * asteroid shared by a few stations, commands at the clock time, and the phase ends applied at
 * their own instant but in any order and with any delay. A recall settles its operation first, as
 * the recall command does.
 */

const rig: MiningRig = { cargoUnits: 40, moveSpeedUnitsPerMin: 60, miningSpeedUnitsPerMin: 30 }
const asteroidPosition: Point = { x: 0, y: 0 }
/** At different distances, so their rigs arrive and finish at different times. */
const stationPositions: readonly Point[] = [
  { x: 30, y: 40 },
  { x: -120, y: 0 },
  { x: 0, y: 7 },
]
/** Levels 1, 2 and 5, so their rigs also mine at different rates. */
const docksRateMultipliers: readonly number[] = [1, 1.09, 1.09 ** 4]
/** A metal-rich fragment. */
const YIELD_MULTIPLIER = 1.15
const WINDOW_MS = 10_000
const composition = { iron_ore: 0.7, water_ice: 0.3 }
const miningRules: MiningRules = { compositions: new Map([['metal_rich', composition]]) }

type Step =
  | { readonly kind: 'wait'; readonly ms: number }
  | { readonly kind: 'launch'; readonly station: number }
  /** The operation is picked modulo their number. */
  | { readonly kind: 'recall'; readonly pick: number }
  /** A settle applies a due phase end of one operation (picked modulo their number). */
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

/** With the units credited to stations so far. */
interface Belt {
  remainingUnits: number
  readonly operations: MiningOperation[]
  /** Per operation id. */
  readonly credited: Map<string, number>
}

function applyTransition(belt: Belt, index: number, step: MiningTransition): void {
  const change = step.asteroidChange
  if (change !== null) {
    belt.remainingUnits += change.kind === 'reserve' ? -change.units : change.units
    expect(belt.remainingUnits).toBe(change.remainingUnits)
  }
  belt.operations[index] = step.operation
  const units = [...step.cargo.values()].reduce((sum, amount) => sum + amount, 0)
  if (units > 0) {
    belt.credited.set(step.operation.id, units)
  }
}

/** At its own instant, `phaseFinishAt`. */
function endPhase(operation: MiningOperation) {
  const at = operation.phaseFinishAt!
  switch (operation.phase) {
    case 'flying_to_destination':
      return arriveAtAsteroid(operation, at, { occupied: false, asteroidRemainingUnits: 0 })
    case 'mining':
      return completeMining(operation, at)
    case 'returning':
      return returnHome(operation, at, composition)
  }
}

/** Mined or not, and not yet credited. */
function heldUnits(belt: Belt): number {
  return belt.operations
    .filter((operation) => operation.completedAt === null)
    .reduce((sum, operation) => sum + operation.quantityTarget, 0)
}

function creditedUnits(belt: Belt): number {
  return [...belt.credited.values()].reduce((sum, units) => sum + units, 0)
}

/**
 * Then lets every rig come home. After each step, the units of the asteroid, the operations and the
 * stations must add up to the asteroid's first units.
 */
function play(initialUnits: number, steps: readonly Step[]): Belt {
  const belt: Belt = {
    remainingUnits: initialUnits,
    operations: [],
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
          docksRateMultiplier: docksRateMultipliers[step.station]!,
          activeOperations: 0,
          stationPosition: stationPositions[step.station]!,
          asteroid: {
            id: 'asteroid-1',
            templateId: 'metal_rich',
            yieldMultiplier: YIELD_MULTIPLIER,
            position: asteroidPosition,
            remainingUnits: belt.remainingUnits,
            isDepleted: belt.remainingUnits === 0,
          },
          estimatedAsteroidRemainingUnits: belt.remainingUnits,
          stationRigAtAsteroid: false,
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
        const settled = endDueMiningPhases(operation, clock, miningRules, null)
        const units = [...settled.cargo.values()].reduce((sum, amount) => sum + amount, 0)
        belt.operations[index] = settled.operation
        if (units > 0) {
          belt.credited.set(operation.id, units)
        }
        if (settled.operation.completedAt !== null) {
          break
        }
        const recall = recallMiningOperation(settled.operation, {
          at: clock,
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
          applyTransition(belt, index, endPhase(operation))
        }
        break
    }
    conserved()
  }

  for (const [index] of belt.operations.entries()) {
    while (belt.operations[index]!.completedAt === null) {
      applyTransition(belt, index, endPhase(belt.operations[index]!))
      conserved()
    }
  }
  return belt
}

describe('mining with the haul fixed at launch', () => {
  it('conserves units across launches, recalls and late phase ends of several stations', async () => {
    await fc.assert(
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

  it('gives the same cargo whatever the order and delay of the phase ends', async () => {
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
    await fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 300 }),
        launchesOnly,
        workOnly,
        (initialUnits, launches, work) => {
          // Settles on time: nothing but the launches, then every phase end in turn.
          const onTime = play(initialUnits, launches)
          // Late, unordered settles: phase ends picked at random once due, after a delay.
          const late = play(initialUnits, [...launches, ...work])

          expect(late.credited).toEqual(onTime.credited)
          // The operations, with their return reasons.
          expect(late.operations).toEqual(onTime.operations)
        },
      ),
    )
  })
})
