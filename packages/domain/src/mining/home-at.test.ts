import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { miningOperationHomeAt } from './home-at.js'
import type { MiningOperation } from './operation.js'
import {
  arriveAtAsteroid,
  completeMining,
  launchMiningOperation,
  recallMiningOperation,
  type MiningLaunchInput,
} from './transitions.js'

const LAUNCH = 1_000_000

function launchInput(overrides: Partial<MiningLaunchInput> = {}): MiningLaunchInput {
  return {
    id: 'op-1',
    at: LAUNCH,
    // 50 map units apart: 50 seconds of flight at 60 units per minute.
    rig: { cargoUnits: 100, moveSpeedUnitsPerMin: 60, miningSpeedUnitsPerMin: 60 },
    rigSlots: 1,
    docksRateMultiplier: 1,
    activeOperations: 0,
    stationPosition: { x: 0, y: 0 },
    asteroid: {
      id: 'asteroid-1',
      templateId: 'metal_rich',
      yieldMultiplier: 1,
      position: { x: 30, y: 40 },
      remainingUnits: 1_000,
      isDepleted: false,
    },
    estimatedAsteroidRemainingUnits: 1_000,
    stationRigAtAsteroid: false,
    stationOverCapacity: false,
    launchUnderpowered: false,
    ...overrides,
  }
}

function launch(input: MiningLaunchInput): MiningOperation {
  const result = launchMiningOperation(input)
  if (!result.ok) {
    throw new Error(`launch refused: ${result.refusal.code}`)
  }
  return result.transition.operation
}

/** By applying the transitions that end each phase. */
function homeByTransitions(operation: MiningOperation): number {
  let current = operation
  if (current.phase === 'flying_to_destination') {
    current = arriveAtAsteroid(current, current.phaseFinishAt!, {
      occupied: false,
      asteroidRemainingUnits: 0,
    }).operation
  }
  if (current.phase === 'mining') {
    current = completeMining(current, current.phaseFinishAt!).operation
  }
  return current.phaseFinishAt!
}

describe('miningOperationHomeAt', () => {
  it('adds the mining and the flight home to the end of the outbound flight', () => {
    // 50 s out, 100 units at 60 per minute (100 s), 50 s back.
    expect(miningOperationHomeAt(launch(launchInput()))).toBe(LAUNCH + 200_000)
  })

  it('adds the flight home to the end of the mining', () => {
    const launched = launch(launchInput())
    const mining = arriveAtAsteroid(launched, launched.phaseFinishAt!, {
      occupied: false,
      asteroidRemainingUnits: 0,
    }).operation

    expect(miningOperationHomeAt(mining)).toBe(LAUNCH + 200_000)
  })

  it('is the end of the phase while flying home, also after a recall', () => {
    const launched = launch(launchInput())
    const mining = arriveAtAsteroid(launched, launched.phaseFinishAt!, {
      occupied: false,
      asteroidRemainingUnits: 0,
    }).operation
    const recall = recallMiningOperation(mining, {
      at: mining.phaseStartedAt + 30_000,
      asteroidRemainingUnits: 900,
      instantRecallWindowMs: 0,
    })
    if (!recall.ok) {
      throw new Error('recall refused')
    }

    expect(miningOperationHomeAt(recall.transition.operation)).toBe(
      recall.transition.operation.phaseFinishAt,
    )
  })

  it('does not count a mining phase for an operation that holds nothing', () => {
    const empty: MiningOperation = { ...launch(launchInput()), quantityTarget: 0 }

    expect(miningOperationHomeAt(empty)).toBe(LAUNCH + 100_000)
    expect(miningOperationHomeAt(empty)).toBe(homeByTransitions(empty))
  })

  it('is null for an operation stored without a phase finish', () => {
    expect(miningOperationHomeAt({ ...launch(launchInput()), phaseFinishAt: null })).toBeNull()
  })

  it('equals the instant the transitions bring the rig home, in every phase', async () => {
    const point = fc.record({
      x: fc.integer({ min: -20_000, max: 20_000 }),
      y: fc.integer({ min: -20_000, max: 20_000 }),
    })
    await fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 5_000 }),
        fc.integer({ min: 1, max: 2_000 }),
        fc.integer({ min: 1, max: 500 }),
        fc.double({ min: 0.5, max: 3, noNaN: true }),
        point,
        point,
        fc.integer({ min: 1, max: 100_000 }),
        (cargoUnits, moveSpeed, miningSpeed, docksRateMultiplier, station, asteroid, remaining) => {
          const input = launchInput({
            rig: {
              cargoUnits,
              moveSpeedUnitsPerMin: moveSpeed,
              miningSpeedUnitsPerMin: miningSpeed,
            },
            docksRateMultiplier,
            stationPosition: station,
            asteroid: { ...launchInput().asteroid!, position: asteroid, remainingUnits: remaining },
          })
          const launched = launch(input)
          const mining = arriveAtAsteroid(launched, launched.phaseFinishAt!, {
            occupied: false,
            asteroidRemainingUnits: 0,
          }).operation
          const returning = completeMining(mining, mining.phaseFinishAt!).operation
          const home = homeByTransitions(launched)

          expect(miningOperationHomeAt(launched)).toBe(home)
          expect(miningOperationHomeAt(mining)).toBe(home)
          expect(miningOperationHomeAt(returning)).toBe(home)
        },
      ),
    )
  })
})
