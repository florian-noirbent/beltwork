import { describe, expect, it } from 'vitest'
import { expectDomainError } from '../test-support/expect-domain-error.js'
import { quantityMap } from '../test-support/quantity-map.js'
import type { MiningOperation, MiningRig } from './operation.js'
import {
  arriveAtAsteroid,
  completeMining,
  depletesAsteroid,
  launchMiningOperation,
  miningRecallRefusal,
  miningTravelMs,
  recallMiningOperation,
  returnHome,
  type MiningLaunchInput,
  type MiningRoute,
  type MiningTransition,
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
// 100 units at 60 per minute: 100 seconds.
const MINING_END = ARRIVAL + 100_000
const WINDOW_MS = 10_000
const composition = { iron_ore: 0.7, water_ice: 0.3 }

const launchInput: MiningLaunchInput = {
  id: 'op-1',
  at: LAUNCH,
  rig,
  rigSlots: 2,
  docksRateMultiplier: 1,
  activeOperations: 1,
  stationPosition: route.stationPosition,
  asteroid: {
    id: 'asteroid-1',
    templateId: 'metal_rich',
    yieldMultiplier: 1,
    position: route.asteroidPosition,
    remainingUnits: 1_000,
    isDepleted: false,
  },
  estimatedAsteroidRemainingUnits: 640,
  stationOverCapacity: false,
  launchUnderpowered: false,
}

function launchedWith(asteroidRemainingUnits = 1_000): MiningTransition {
  const result = launchMiningOperation({
    ...launchInput,
    asteroid: { ...launchInput.asteroid!, remainingUnits: asteroidRemainingUnits },
  })
  if (!result.ok) {
    throw new Error('launch refused')
  }
  return result.transition
}

/** An operation launched at `LAUNCH` at an asteroid with `asteroidRemainingUnits`. */
function launched(asteroidRemainingUnits = 1_000): MiningOperation {
  return launchedWith(asteroidRemainingUnits).operation
}

/** The same operation, arrived at `ARRIVAL` and mining. */
function mining(asteroidRemainingUnits = 1_000): MiningOperation {
  return arriveAtAsteroid(launched(asteroidRemainingUnits), ARRIVAL).operation
}

describe('miningTravelMs', () => {
  it('is the flight time over the distance at the rig speed', () => {
    expect(miningTravelMs(route)).toBe(TRAVEL_MS)
  })
})

describe('launchMiningOperation', () => {
  it('sends a rig flying to the asteroid and reserves its whole cargo there', () => {
    expect(launchMiningOperation(launchInput)).toEqual({
      ok: true,
      transition: {
        operation: {
          id: 'op-1',
          asteroidId: 'asteroid-1',
          asteroidTemplateId: 'metal_rich',
          phase: 'flying_to_destination',
          startedAt: LAUNCH,
          phaseStartedAt: LAUNCH,
          phaseFinishAt: ARRIVAL,
          completedAt: null,
          cargoCapacity: 100,
          travelMs: TRAVEL_MS,
          miningRateUnitsPerMin: 60,
          quantity: 0,
          quantityTarget: 100,
          returnReason: null,
          estimatedAsteroidRemainingUnits: 640,
          asteroidRemainingUnitsAtLaunch: 900,
        },
        journal: [],
        asteroidChange: { kind: 'reserve', units: 100, remainingUnits: 900 },
        cargo: new Map(),
      },
    })
  })

  it('reserves no more than the asteroid has left, which depletes it', () => {
    const { operation, asteroidChange } = launchedWith(30)
    expect(operation.quantityTarget).toBe(30)
    expect(operation.asteroidRemainingUnitsAtLaunch).toBe(0)
    expect(asteroidChange).toEqual({ kind: 'reserve', units: 30, remainingUnits: 0 })
  })

  it('gives two launches at the last units shares that sum to what was left', () => {
    const first = launchedWith(130)
    const second = launchedWith(first.asteroidChange!.remainingUnits)
    expect([first.operation.quantityTarget, second.operation.quantityTarget]).toEqual([100, 30])
    expect(second.asteroidChange?.remainingUnits).toBe(0)
    expect(
      launchMiningOperation({
        ...launchInput,
        asteroid: { ...launchInput.asteroid!, remainingUnits: 0, isDepleted: true },
      }),
    ).toEqual({ ok: false, refusal: { code: 'asteroid_exhausted' } })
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

  it('refuses a missing asteroid, after the rig check', () => {
    expect(launchMiningOperation({ ...launchInput, asteroid: null })).toEqual({
      ok: false,
      refusal: { code: 'asteroid_not_found' },
    })
    expect(launchMiningOperation({ ...launchInput, asteroid: null, rigSlots: 0 })).toEqual({
      ok: false,
      refusal: { code: 'no_available_mining_rig' },
    })
  })

  it('refuses an asteroid the player has never scanned, after the rig and existence checks', () => {
    const unscanned = { ...launchInput, estimatedAsteroidRemainingUnits: null }
    expect(launchMiningOperation(unscanned)).toEqual({
      ok: false,
      refusal: { code: 'scan_required' },
    })
    expect(launchMiningOperation({ ...unscanned, rigSlots: 0 })).toEqual({
      ok: false,
      refusal: { code: 'no_available_mining_rig' },
    })
    expect(launchMiningOperation({ ...unscanned, asteroid: null })).toEqual({
      ok: false,
      refusal: { code: 'asteroid_not_found' },
    })
    // Before the exhaustion and station checks: an unscanned asteroid shows the player nothing.
    expect(
      launchMiningOperation({
        ...unscanned,
        asteroid: { ...launchInput.asteroid!, remainingUnits: 0, isDepleted: true },
        stationOverCapacity: true,
      }),
    ).toEqual({ ok: false, refusal: { code: 'scan_required' } })
    // A scan that saw 0 units still counts: the launch is then decided on the asteroid's units.
    expect(launchMiningOperation({ ...launchInput, estimatedAsteroidRemainingUnits: 0 }).ok).toBe(
      true,
    )
  })

  it.each([
    ['a depleted asteroid', { remainingUnits: 50, isDepleted: true }],
    ['an asteroid with no units left', { remainingUnits: 0, isDepleted: false }],
  ])('refuses %s as exhausted', (_label, units) => {
    expect(
      launchMiningOperation({ ...launchInput, asteroid: { ...launchInput.asteroid!, ...units } }),
    ).toEqual({ ok: false, refusal: { code: 'asteroid_exhausted' } })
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
    expect(
      launchMiningOperation({
        ...overCapacity,
        asteroid: { ...launchInput.asteroid!, remainingUnits: 0 },
      }),
    ).toEqual({ ok: false, refusal: { code: 'asteroid_exhausted' } })
  })

  it('fixes the mining rate from the rig speed, the docks multiplier and the yield multiplier', () => {
    const result = launchMiningOperation({
      ...launchInput,
      docksRateMultiplier: 1.09,
      asteroid: { ...launchInput.asteroid!, yieldMultiplier: 1.15 },
    })
    expect(result.ok && result.transition.operation.miningRateUnitsPerMin).toBe(75.21)
    // The haul is the reservation, whatever the rate.
    expect(result.ok && result.transition.asteroidChange?.units).toBe(100)

    const retired = launchMiningOperation({
      ...launchInput,
      docksRateMultiplier: 1.09,
      asteroid: { ...launchInput.asteroid!, yieldMultiplier: null },
    })
    expect(retired.ok && retired.transition.operation.miningRateUnitsPerMin).toBe(65.4)
  })

  it('refuses with insufficient_power after every other check', () => {
    const underpowered = { ...launchInput, launchUnderpowered: true }
    expect(launchMiningOperation(underpowered)).toEqual({
      ok: false,
      refusal: { code: 'insufficient_power' },
    })
    expect(launchMiningOperation({ ...underpowered, stationOverCapacity: true })).toEqual({
      ok: false,
      refusal: { code: 'storage_full' },
    })
    expect(launchMiningOperation({ ...underpowered, rigSlots: 0 })).toEqual({
      ok: false,
      refusal: { code: 'no_available_mining_rig' },
    })
    expect(
      launchMiningOperation({
        ...underpowered,
        asteroid: { ...launchInput.asteroid!, remainingUnits: 0 },
      }),
    ).toEqual({ ok: false, refusal: { code: 'asteroid_exhausted' } })
  })
})

describe('arriveAtAsteroid', () => {
  it('starts mining the reserved haul for the mining duration, reading nothing else', () => {
    const operation = launched(30)
    const { operation: next, journal, asteroidChange, cargo } = arriveAtAsteroid(operation, ARRIVAL)

    // 30 units at 60 per minute: 30 seconds.
    expect(next).toEqual({
      ...operation,
      phase: 'mining',
      phaseStartedAt: ARRIVAL,
      phaseFinishAt: ARRIVAL + 30_000,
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
    expect(asteroidChange).toBeNull()
    expect(cargo.size).toBe(0)
  })

  it('turns an operation that holds nothing, launched before the reservation, home', () => {
    const legacy: MiningOperation = {
      ...launched(),
      quantityTarget: 0,
      asteroidRemainingUnitsAtLaunch: null,
    }
    const result = arriveAtAsteroid(legacy, ARRIVAL)

    expect(result.operation).toEqual({
      ...legacy,
      phase: 'returning',
      phaseStartedAt: ARRIVAL,
      phaseFinishAt: ARRIVAL + TRAVEL_MS,
      returnReason: 'destination_depleted',
    })
    expect(result.journal).toEqual([
      expect.objectContaining({ kind: 'mining_rig_arrived', outcome: 'depleted_destination' }),
    ])
  })

  it('refuses an operation that is not flying out', () => {
    expectDomainError(() => arriveAtAsteroid(mining(), ARRIVAL), 'invalid_mining_operation')
  })
})

describe('completeMining', () => {
  it('holds the whole haul and flies home with full cargo', () => {
    const operation = mining()
    const result = completeMining(operation, MINING_END)

    expect(result.operation).toEqual({
      ...operation,
      phase: 'returning',
      quantity: 100,
      phaseStartedAt: MINING_END,
      phaseFinishAt: MINING_END + TRAVEL_MS,
      returnReason: 'cargo_full',
    })
    expect(result.asteroidChange).toBeNull()
    expect(result.journal).toEqual([])
  })

  it.each([
    ['the last units, short of the cargo', 40, 40],
    ['exactly the last units', 100, 100],
  ])('reports a depleted asteroid when the launch reserved %s', (_label, units, quantity) => {
    const result = completeMining(mining(units), MINING_END)
    expect(result.operation.quantity).toBe(quantity)
    expect(result.operation.returnReason).toBe('asteroid_depleted')
  })

  it('reports full cargo for an operation launched before the reservation', () => {
    const legacy = { ...mining(), asteroidRemainingUnitsAtLaunch: null }
    expect(completeMining(legacy, MINING_END).operation.returnReason).toBe('cargo_full')
  })

  it('refuses an operation that is not mining', () => {
    expectDomainError(() => completeMining(launched(), MINING_END), 'invalid_mining_operation')
  })
})

describe('returnHome', () => {
  const HOME = MINING_END + TRAVEL_MS

  function flyingHomeWith(asteroidRemainingUnits: number): MiningOperation {
    return completeMining(mining(asteroidRemainingUnits), MINING_END).operation
  }

  it('completes the operation, splits the cargo by the composition and journals its reason', () => {
    const operation = flyingHomeWith(1_000)
    const result = returnHome(operation, HOME, composition)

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
    expect(result.asteroidChange).toBeNull()
  })

  it('journals no reason for a rig that was recalled', () => {
    const recalled = { ...flyingHomeWith(1_000), returnReason: null }
    expect(returnHome(recalled, HOME, composition).journal).toEqual([
      expect.objectContaining({ kind: 'mining_rig_returned', returnReason: null }),
    ])
  })

  it('credits nothing and writes no entry for an empty rig or a lost composition', () => {
    const empty = { ...flyingHomeWith(1_000), quantity: 0, quantityTarget: 0 }
    for (const [operation, rigComposition] of [
      [empty, composition],
      [flyingHomeWith(1_000), null],
    ] as const) {
      const result = returnHome(operation, HOME, rigComposition)
      expect(result.operation.completedAt).toBe(HOME)
      expect(result.cargo.size).toBe(0)
      expect(result.journal).toEqual([])
    }
  })

  it('refuses an operation that is not flying home, or that is complete', () => {
    expectDomainError(() => returnHome(mining(), HOME, composition), 'invalid_mining_operation')
    const completed = returnHome(flyingHomeWith(1_000), HOME, composition).operation
    expectDomainError(
      () => returnHome(completed, HOME + 1, composition),
      'invalid_mining_operation',
    )
  })
})

describe('recallMiningOperation', () => {
  // The asteroid as the launch of `launched()` left it.
  const recall = (operation: MiningOperation, at: number, asteroidRemainingUnits = 900) =>
    recallMiningOperation(operation, {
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
            quantityTarget: 0,
            completedAt: at,
            phaseStartedAt: at,
            phaseFinishAt: at,
          },
          journal: [],
          asteroidChange: { kind: 'release', units: 100, remainingUnits: 1_000 },
          cargo: new Map(),
        },
      })
    }
  })

  it('flies a rig home for as long as it flew out, after the window, and releases its haul', () => {
    const at = LAUNCH + WINDOW_MS + 1
    const result = recall(launched(), at)

    expect(result.ok && result.transition).toMatchObject({
      operation: {
        phase: 'returning',
        completedAt: null,
        quantity: 0,
        quantityTarget: 0,
        phaseStartedAt: at,
        phaseFinishAt: at + WINDOW_MS + 1,
      },
      asteroidChange: { kind: 'release', units: 100, remainingUnits: 1_000 },
    })
  })

  it('caps the flight home at the outbound flight, or the stored flight time without a finish', () => {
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

  it('keeps the whole units mined so far, releases the rest and flies home', () => {
    // 30.5 seconds at 60 per minute: 30 whole units.
    const at = ARRIVAL + 30_500
    const result = recall(mining(), at)

    expect(result.ok && result.transition).toMatchObject({
      operation: {
        phase: 'returning',
        completedAt: null,
        quantity: 30,
        quantityTarget: 30,
        phaseStartedAt: at,
        phaseFinishAt: at + TRAVEL_MS,
        returnReason: null,
      },
      asteroidChange: { kind: 'release', units: 70, remainingUnits: 970 },
    })
  })

  it('counts the units mined at the rate the launch fixed, not at the rig speed', () => {
    // 120 units per minute: 100 units in 50 seconds, so 61 units after 30.5 seconds.
    const fast = arriveAtAsteroid({ ...launched(), miningRateUnitsPerMin: 120 }, ARRIVAL).operation
    expect(fast.phaseFinishAt).toBe(ARRIVAL + 50_000)
    const result = recall(fast, ARRIVAL + 30_500)
    expect(result.ok && result.transition.operation.quantity).toBe(61)
    expect(result.ok && result.transition.asteroidChange?.units).toBe(39)
  })

  it('releases the whole haul before a whole unit is mined, and nothing once all is mined', () => {
    const early = recall(mining(), ARRIVAL + 999)
    expect(early.ok && early.transition.asteroidChange).toEqual({
      kind: 'release',
      units: 100,
      remainingUnits: 1_000,
    })
    expect(early.ok && early.transition.operation.quantity).toBe(0)

    // Recalled after the end of mining but before the completion was applied.
    const done = recall(mining(), MINING_END + 1)
    expect(done.ok && done.transition.asteroidChange).toBeNull()
    expect(done.ok && done.transition.operation.quantity).toBe(100)
  })

  it('releases the unmined part once: the recalled rig holds only its cargo', () => {
    const first = recall(mining(), ARRIVAL + 30_500)
    if (!first.ok) {
      throw new Error('recall refused')
    }
    const { operation } = first.transition
    expect(operation.quantityTarget - operation.quantity).toBe(0)
    expect(recall(operation, ARRIVAL + 31_000, 970)).toEqual({
      ok: false,
      refusal: { code: 'operation_not_recallable' },
    })
  })

  it('refuses a rig that is already flying home', () => {
    const returning = completeMining(mining(), MINING_END).operation
    expect(recall(returning, MINING_END + 20_000)).toEqual({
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

describe('miningRecallRefusal', () => {
  it('refuses only a rig that is flying home', () => {
    expect(miningRecallRefusal(launched())).toBeNull()
    expect(miningRecallRefusal(mining())).toBeNull()
    const returning = completeMining(mining(), MINING_END).operation
    expect(miningRecallRefusal(returning)).toEqual({ code: 'operation_not_recallable' })
  })
})

describe('depletesAsteroid', () => {
  it('is true only for a reservation that leaves no unit', () => {
    expect(depletesAsteroid({ kind: 'reserve', units: 600, remainingUnits: 0 })).toBe(true)
    expect(depletesAsteroid({ kind: 'reserve', units: 600, remainingUnits: 1 })).toBe(false)
    expect(depletesAsteroid({ kind: 'release', units: 5, remainingUnits: 5 })).toBe(false)
  })
})
