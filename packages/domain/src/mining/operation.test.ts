import { describe, expect, it } from 'vitest'
import { expectDomainError } from '../test-support/expect-domain-error.js'
import {
  assertMiningOperation,
  isMiningOperationActive,
  miningPhaseEndsAt,
  type MiningOperation,
} from './operation.js'

const operation: MiningOperation = {
  id: 'op-1',
  asteroidId: 'asteroid-1',
  asteroidTemplateId: 'metal_rich',
  phase: 'mining',
  startedAt: 1_000,
  phaseStartedAt: 51_000,
  phaseFinishAt: 151_000,
  completedAt: null,
  cargoCapacity: 100,
  travelMs: 50_000,
  miningRateUnitsPerMin: 60,
  quantity: 0,
  quantityTarget: 100,
  returnReason: null,
  estimatedAsteroidRemainingUnits: null,
  asteroidRemainingUnitsAtLaunch: 900,
}

const completed: MiningOperation = {
  ...operation,
  phase: 'returning',
  completedAt: 200_000,
  phaseFinishAt: 200_000,
  returnReason: 'cargo_full',
}

describe('isMiningOperationActive and miningPhaseEndsAt', () => {
  it('report the end of the phase of an active operation', () => {
    expect(isMiningOperationActive(operation)).toBe(true)
    expect(miningPhaseEndsAt(operation)).toBe(151_000)
  })

  it('report no change for a completed operation or one stored without a finish', () => {
    expect(isMiningOperationActive(completed)).toBe(false)
    expect(miningPhaseEndsAt(completed)).toBeNull()
    expect(miningPhaseEndsAt({ ...operation, phaseFinishAt: null })).toBeNull()
  })
})

describe('assertMiningOperation', () => {
  it('accepts a valid operation, active or completed', () => {
    expect(() => assertMiningOperation(operation)).not.toThrow()
    expect(() => assertMiningOperation(completed)).not.toThrow()
  })

  it.each<[string, Partial<MiningOperation>]>([
    ['an unknown phase', { phase: 'docked' as MiningOperation['phase'] }],
    ['a fractional instant', { phaseStartedAt: 1.5 }],
    ['a fractional finish', { phaseFinishAt: 2.5 }],
    ['a fractional completion', { phase: 'returning', completedAt: 3.5 }],
    ['a negative cargo capacity', { cargoCapacity: -1 }],
    ['a fractional quantity', { quantity: 0.5 }],
    ['a negative target', { quantityTarget: -1, quantity: -1 }],
    ['a negative estimate', { estimatedAsteroidRemainingUnits: -3 }],
    ['a fractional units at launch', { asteroidRemainingUnitsAtLaunch: 0.1 }],
    ['a negative flight time', { travelMs: -1 }],
    ['a mining rate of zero', { miningRateUnitsPerMin: 0 }],
    ['a mining rate that is not a number', { miningRateUnitsPerMin: Number.NaN }],
    ['an infinite mining rate', { miningRateUnitsPerMin: Number.POSITIVE_INFINITY }],
    ['units mined above the target', { quantity: 101 }],
    ['a completed operation that is not returning', { completedAt: 200_000 }],
    [
      'an unknown return reason',
      { phase: 'returning', returnReason: 'bored' as MiningOperation['returnReason'] },
    ],
    ['a return reason before the rig flies home', { returnReason: 'cargo_full' }],
  ])('refuses %s', (_label, change) => {
    expectDomainError(
      () => assertMiningOperation({ ...operation, ...change }),
      'invalid_mining_operation',
    )
  })
})
