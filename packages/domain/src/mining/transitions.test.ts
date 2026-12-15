import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { expectDomainError } from '../test-support/expect-domain-error.js'
import { quantityMap } from '../test-support/quantity-map.js'
import type { MiningOperation, MiningRig } from './operation.js'
import {
  arriveAtAsteroid,
  completeMining,
  launchMiningOperation,
  miningRecallRefusal,
  miningTravelMs,
  recallMiningOperation,
  returnHome,
  type MiningLaunchInput,
  type MiningRoute,
} from './transitions.js'

const rig: MiningRig = { cargoUnits: 100, moveSpeedUnitsPerMin: 60, miningSpeedUnitsPerMin: 60 }
// 50 map units apart: 50 seconds of flight at 60 units per minute.
const route: MiningRoute = {
  rig,
  stationPosition: { x: 0, y: 0 },
  asteroidPosition: { x: 30, y: 40 },
}
const TRAVEL_MS = 50_000
const LAUNCH = 1_000_000
const ARRIVAL = LAUNCH + TRAVEL_MS
const WINDOW_MS = 10_000
const composition = { iron_ore: 0.7, water_ice: 0.3 }

const launchInput: MiningLaunchInput = {
  id: 'op-1',
  at: LAUNCH,
  rig,
  rigSlots: 2,
  activeOperations: 1,
  stationPosition: route.stationPosition,
  asteroid: { id: 'asteroid-1', position: route.asteroidPosition, isDepleted: false },
  estimatedAsteroidRemainingUnits: 640,
  stationOverCapacity: false,
}

function launched(): MiningOperation {
  const result = launchMiningOperation(launchInput)
  if (!result.ok) {
    throw new Error('launch refused')
  }
  return result.operation
}

/** An operation that arrived at `ARRIVAL` at an asteroid with `remainingUnits` and is mining. */
function mining(remainingUnits = 1_000): MiningOperation {
  return arriveAtAsteroid(launched(), ARRIVAL, route, {
    remainingUnits,
    isDepleted: false,
    occupied: false,
  }).operation
}

describe('miningTravelMs', () => {
  it('is the flight time over the distance at the rig speed', () => {
    expect(miningTravelMs(route)).toBe(TRAVEL_MS)
  })
})

describe('launchMiningOperation', () => {
  it('sends a rig flying to the asteroid for the one-way flight time', () => {
    expect(launchMiningOperation(launchInput)).toEqual({
      ok: true,
      operation: {
        id: 'op-1',
        asteroidId: 'asteroid-1',
        phase: 'flying_to_destination',
        startedAt: LAUNCH,
        phaseStartedAt: LAUNCH,
        phaseFinishAt: ARRIVAL,
        completedAt: null,
        cargoCapacity: 100,
        quantity: 0,
        quantityTarget: 0,
        estimatedAsteroidRemainingUnits: 640,
        asteroidRemainingUnitsAtMiningStart: null,
      },
    })
  })

  it('refuses a station without a rig slot or with every rig out', () => {
    for (const slots of [
      { rigSlots: 0, activeOperations: 0 },
      { rigSlots: 2, activeOperations: 2 },
    ]) {
      expect(launchMiningOperation({ ...launchInput, ...slots })).toEqual({
        ok: false,
        refusal: { code: 'no_available_mining_rig' },
      })
    }
  })

  it('refuses a missing or depleted asteroid, after the rig check', () => {
    const depleted = { ...launchInput, asteroid: { ...launchInput.asteroid!, isDepleted: true } }
    for (const input of [{ ...launchInput, asteroid: null }, depleted]) {
      expect(launchMiningOperation(input)).toEqual({
        ok: false,
        refusal: { code: 'asteroid_not_found' },
      })
    }
    expect(launchMiningOperation({ ...depleted, rigSlots: 0 })).toEqual({
      ok: false,
      refusal: { code: 'no_available_mining_rig' },
    })
  })

  it('refuses a station over capacity, after the rig and asteroid checks', () => {
    const overCapacity = { ...launchInput, stationOverCapacity: true }
    expect(launchMiningOperation(overCapacity)).toEqual({
      ok: false,
      refusal: { code: 'storage_full' },
    })
    expect(launchMiningOperation({ ...overCapacity, rigSlots: 0 })).toEqual({
      ok: false,
      refusal: { code: 'no_available_mining_rig' },
    })
    expect(launchMiningOperation({ ...overCapacity, asteroid: null })).toEqual({
      ok: false,
      refusal: { code: 'asteroid_not_found' },
    })
  })
})

describe('arriveAtAsteroid', () => {
  const site = { remainingUnits: 1_000, isDepleted: false, occupied: false }

  it('starts mining the cargo capacity for the mining duration', () => {
    const operation = launched()
    const {
      operation: next,
      journal,
      asteroidTake,
      returnReason,
      cargo,
    } = arriveAtAsteroid(operation, ARRIVAL, route, site)

    // 100 units at 60 per minute: 100 seconds.
    expect(next).toEqual({
      ...operation,
      phase: 'mining',
      quantityTarget: 100,
      asteroidRemainingUnitsAtMiningStart: 1_000,
      phaseStartedAt: ARRIVAL,
      phaseFinishAt: ARRIVAL + 100_000,
    })
    expect(journal).toEqual([
      {
        kind: 'mining_rig_arrived',
        occurredAt: ARRIVAL,
        operationId: 'op-1',
        asteroidId: 'asteroid-1',
        outcome: 'started_mining',
      },
    ])
    expect(asteroidTake).toBeNull()
    expect(returnReason).toBeNull()
    expect(cargo.size).toBe(0)
  })

  it('mines no more than the asteroid has left', () => {
    const { operation } = arriveAtAsteroid(launched(), ARRIVAL, route, {
      ...site,
      remainingUnits: 30,
    })
    expect(operation.quantityTarget).toBe(30)
    expect(operation.asteroidRemainingUnitsAtMiningStart).toBe(30)
    expect(operation.phaseFinishAt).toBe(ARRIVAL + 30_000)
  })

  it('turns home at an occupied asteroid, before it looks at the units left', () => {
    const operation = launched()
    const result = arriveAtAsteroid(operation, ARRIVAL, route, {
      ...site,
      remainingUnits: 0,
      occupied: true,
    })

    expect(result.operation).toEqual({
      ...operation,
      phase: 'returning',
      phaseStartedAt: ARRIVAL,
      phaseFinishAt: ARRIVAL + TRAVEL_MS,
    })
    expect(result.returnReason).toBe('destination_occupied')
    expect(
      result.journal.map((entry) => entry.kind === 'mining_rig_arrived' && entry.outcome),
    ).toEqual(['occupied_destination'])
  })

  it.each([
    ['a depleted asteroid', { remainingUnits: 50, isDepleted: true }, rig.cargoUnits],
    ['an asteroid with no units left', { remainingUnits: 0, isDepleted: false }, rig.cargoUnits],
    ['a rig with no cargo space', { remainingUnits: 50, isDepleted: false }, 0],
  ])('turns home at %s', (_label, asteroid, cargoCapacity) => {
    const operation = { ...launched(), cargoCapacity }
    const result = arriveAtAsteroid(operation, ARRIVAL, route, { ...asteroid, occupied: false })

    expect(result.operation.phase).toBe('returning')
    expect(result.operation.quantityTarget).toBe(0)
    expect(result.operation.phaseFinishAt).toBe(ARRIVAL + TRAVEL_MS)
    expect(result.returnReason).toBe('destination_depleted')
    expect(result.journal).toEqual([
      expect.objectContaining({ kind: 'mining_rig_arrived', outcome: 'depleted_destination' }),
    ])
  })

  it('refuses an operation that is not flying out', () => {
    expectDomainError(
      () => arriveAtAsteroid(mining(), ARRIVAL, route, site),
      'invalid_mining_operation',
    )
  })
})

describe('completeMining', () => {
  const MINING_END = ARRIVAL + 100_000

  it('takes the whole target and flies home with full cargo', () => {
    const operation = mining()
    const result = completeMining(operation, MINING_END, route, 1_000)

    expect(result.operation).toEqual({
      ...operation,
      phase: 'returning',
      quantity: 100,
      phaseStartedAt: MINING_END,
      phaseFinishAt: MINING_END + TRAVEL_MS,
    })
    expect(result.asteroidTake).toEqual({ units: 100, remainingUnits: 900 })
    expect(result.returnReason).toBe('cargo_full')
    expect(result.journal).toEqual([])
  })

  it('takes what is left when another rig took units since mining started', () => {
    const result = completeMining(mining(), MINING_END, route, 40)

    expect(result.operation.quantity).toBe(40)
    expect(result.asteroidTake).toEqual({ units: 40, remainingUnits: 0 })
    expect(result.returnReason).toBe('asteroid_depleted')
  })

  it('reports a depleted asteroid when the take is exactly what was left', () => {
    const result = completeMining(mining(), MINING_END, route, 100)
    expect(result.asteroidTake).toEqual({ units: 100, remainingUnits: 0 })
    expect(result.returnReason).toBe('asteroid_depleted')
  })

  it('takes nothing from an asteroid with nothing left', () => {
    const result = completeMining(mining(), MINING_END, route, 0)
    expect(result.operation.quantity).toBe(0)
    expect(result.asteroidTake).toBeNull()
    expect(result.returnReason).toBe('asteroid_depleted')
  })

  it('takes nothing and reports full cargo when the rig already holds its target', () => {
    const operation = { ...mining(), quantity: 100 }
    const result = completeMining(operation, MINING_END, route, 0)
    expect(result.operation.quantity).toBe(100)
    expect(result.asteroidTake).toBeNull()
    expect(result.returnReason).toBe('cargo_full')
  })

  it('refuses an operation that is not mining', () => {
    expectDomainError(
      () => completeMining(launched(), MINING_END, route, 1_000),
      'invalid_mining_operation',
    )
  })
})

describe('returnHome', () => {
  const HOME = ARRIVAL + 100_000 + TRAVEL_MS

  function flyingHomeWith(quantity: number): MiningOperation {
    return completeMining(mining(), ARRIVAL + 100_000, route, quantity).operation
  }

  it('completes the operation and splits the cargo by the composition', () => {
    const operation = flyingHomeWith(100)
    const result = returnHome(operation, HOME, composition, 'cargo_full')

    const cargo = quantityMap([
      ['iron_ore', 70],
      ['water_ice', 30],
    ])
    expect(result.operation).toEqual({ ...operation, completedAt: HOME, phaseFinishAt: HOME })
    expect(result.cargo).toEqual(cargo)
    expect(result.journal).toEqual([
      {
        kind: 'mining_rig_returned',
        occurredAt: HOME,
        operationId: 'op-1',
        asteroidId: 'asteroid-1',
        returnReason: 'cargo_full',
        cargo,
      },
    ])
    expect(result.asteroidTake).toBeNull()
    expect(result.returnReason).toBeNull()
  })

  it('credits nothing and writes no entry for an empty rig or a lost composition', () => {
    for (const [operation, rigComposition] of [
      [flyingHomeWith(0), composition],
      [flyingHomeWith(100), null],
    ] as const) {
      const result = returnHome(operation, HOME, rigComposition, null)
      expect(result.operation.completedAt).toBe(HOME)
      expect(result.cargo.size).toBe(0)
      expect(result.journal).toEqual([])
    }
  })

  it('refuses an operation that is not flying home, or that is complete', () => {
    expectDomainError(
      () => returnHome(mining(), HOME, composition, null),
      'invalid_mining_operation',
    )
    const completed = returnHome(flyingHomeWith(100), HOME, composition, null).operation
    expectDomainError(
      () => returnHome(completed, HOME + 1, composition, null),
      'invalid_mining_operation',
    )
  })
})

describe('recallMiningOperation', () => {
  const recall = (operation: MiningOperation, at: number, asteroidRemainingUnits = 1_000) =>
    recallMiningOperation(operation, route, {
      at,
      asteroidRemainingUnits,
      instantRecallWindowMs: WINDOW_MS,
    })

  it('brings a rig home at once within the window after its departure, boundary included', () => {
    const operation = launched()
    for (const at of [LAUNCH, LAUNCH + WINDOW_MS]) {
      expect(recall(operation, at)).toEqual({
        ok: true,
        transition: {
          operation: {
            ...operation,
            phase: 'returning',
            completedAt: at,
            phaseStartedAt: at,
            phaseFinishAt: at,
          },
          journal: [],
          asteroidTake: null,
          returnReason: null,
          cargo: new Map(),
        },
      })
    }
  })

  it('flies a rig home for as long as it flew out, after the window', () => {
    const at = LAUNCH + WINDOW_MS + 1
    const result = recall(launched(), at)

    expect(result.ok && result.transition.operation).toMatchObject({
      phase: 'returning',
      completedAt: null,
      quantity: 0,
      phaseStartedAt: at,
      phaseFinishAt: at + WINDOW_MS + 1,
    })
  })

  it('caps the flight home at the outbound flight, or the full flight without a stored finish', () => {
    // Recalled after its arrival instant but before the arrival was applied.
    const late = ARRIVAL + 5_000
    const result = recall(launched(), late)
    expect(result.ok && result.transition.operation.phaseFinishAt).toBe(late + TRAVEL_MS)

    const shortOutbound = { ...launched(), phaseFinishAt: LAUNCH + 20_000 }
    const capped = recall(shortOutbound, late)
    expect(capped.ok && capped.transition.operation.phaseFinishAt).toBe(late + 20_000)

    const noFinish = { ...launched(), phaseFinishAt: null }
    const full = recall(noFinish, late + 100_000)
    expect(full.ok && full.transition.operation.phaseFinishAt).toBe(late + 100_000 + TRAVEL_MS)
  })

  it('keeps the whole units mined so far and flies home for the full flight', () => {
    // 30.5 seconds at 60 per minute: 30 whole units.
    const at = ARRIVAL + 30_500
    const result = recall(mining(), at)

    expect(result.ok && result.transition).toMatchObject({
      operation: {
        phase: 'returning',
        completedAt: null,
        quantity: 30,
        quantityTarget: 100,
        phaseStartedAt: at,
        phaseFinishAt: at + TRAVEL_MS,
      },
      asteroidTake: { units: 30, remainingUnits: 970 },
      returnReason: null,
    })
  })

  it('takes no more than the asteroid has left, and nothing before a whole unit is mined', () => {
    const scarce = recall(mining(), ARRIVAL + 30_500, 12)
    expect(scarce.ok && scarce.transition.asteroidTake).toEqual({ units: 12, remainingUnits: 0 })
    expect(scarce.ok && scarce.transition.operation.quantity).toBe(12)

    const early = recall(mining(), ARRIVAL + 999)
    expect(early.ok && early.transition.asteroidTake).toBeNull()
    expect(early.ok && early.transition.operation.quantity).toBe(0)
  })

  it('refuses a rig that is already flying home', () => {
    const returning = completeMining(mining(), ARRIVAL + 100_000, route, 1_000).operation
    expect(recall(returning, ARRIVAL + 120_000)).toEqual({
      ok: false,
      refusal: { code: 'operation_not_recallable' },
    })
  })

  it('throws for a completed operation', () => {
    const recalled = recall(launched(), LAUNCH)
    if (!recalled.ok) {
      throw new Error('recall refused')
    }
    expectDomainError(
      () => recall(recalled.transition.operation, LAUNCH),
      'invalid_mining_operation',
    )
  })
})

describe('a whole trip', () => {
  it('conserves units: the cargo plus what is left is what the asteroid had for the rig', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 500 }),
        fc.integer({ min: 0, max: 500 }),
        fc.option(fc.integer({ min: 0, max: 200_000 }), { nil: null }),
        (startUnits, takenByOthers, recallAfterMs) => {
          let operation = arriveAtAsteroid(launched(), ARRIVAL, route, {
            remainingUnits: startUnits,
            isDepleted: startUnits === 0,
            occupied: false,
          }).operation
          // Units on the asteroid once other rigs have taken theirs during the mining phase.
          const available = Math.max(0, startUnits - takenByOthers)
          let left = available
          if (operation.phase === 'mining') {
            const end = operation.phaseFinishAt ?? ARRIVAL
            const recalled =
              recallAfterMs !== null && ARRIVAL + recallAfterMs < end
                ? recallMiningOperation(operation, route, {
                    at: ARRIVAL + recallAfterMs,
                    asteroidRemainingUnits: left,
                    instantRecallWindowMs: WINDOW_MS,
                  })
                : null
            const step =
              recalled?.ok === true
                ? recalled.transition
                : completeMining(operation, end, route, left)
            left -= step.asteroidTake?.units ?? 0
            operation = step.operation
          }
          const home = returnHome(operation, (operation.phaseFinishAt ?? 0) + 1, composition, null)
          const credited = [...home.cargo.values()].reduce((sum, units) => sum + units, 0)

          expect(left).toBeGreaterThanOrEqual(0)
          expect(credited).toBe(operation.quantity)
          expect(credited + left).toBe(available)
          expect(credited).toBeLessThanOrEqual(rig.cargoUnits)
        },
      ),
    )
  })
})

describe('miningRecallRefusal', () => {
  it('refuses only a rig that is flying home', () => {
    expect(miningRecallRefusal(launched())).toBeNull()
    expect(miningRecallRefusal(mining())).toBeNull()
    const returning = completeMining(mining(), ARRIVAL + 100_000, route, 1_000).operation
    expect(miningRecallRefusal(returning)).toEqual({ code: 'operation_not_recallable' })
  })
})
