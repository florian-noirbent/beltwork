import { describe, expect, it } from 'vitest'
import { quantityMap } from '../test-support/quantity-map.js'
import type { MiningOperation, MiningRig } from './operation.js'
import { endDueMiningPhases, type MiningRules } from './phase-ends.js'
import { launchMiningOperation } from './transitions.js'

const rig: MiningRig = { cargoUnits: 100, moveSpeedUnitsPerMin: 60, miningSpeedUnitsPerMin: 60 }
const rules: MiningRules = {
  compositions: new Map([['metal_rich', { iron_ore: 0.7, water_ice: 0.3 }]]),
}
const LAUNCH = 1_000_000
// 50 map units at 60 per minute: 50 seconds each way. 100 units at 60 per minute: 100 seconds.
const ARRIVAL = LAUNCH + 50_000
const MINING_END = ARRIVAL + 100_000
const HOME = MINING_END + 50_000

function launched(templateId = 'metal_rich', remainingUnits = 1_000): MiningOperation {
  const launch = launchMiningOperation({
    id: 'op-1',
    at: LAUNCH,
    rig,
    rigSlots: 1,
    docksRateMultiplier: 1,
    activeOperations: 0,
    stationPosition: { x: 0, y: 0 },
    asteroid: {
      id: 'asteroid-1',
      templateId,
      yieldMultiplier: 1,
      position: { x: 30, y: 40 },
      remainingUnits,
      isDepleted: false,
    },
    estimatedAsteroidRemainingUnits: remainingUnits,
    stationRigAtAsteroid: false,
    stationOverCapacity: false,
    launchUnderpowered: false,
  })
  if (!launch.ok) {
    throw new Error('launch refused')
  }
  return launch.transition.operation
}

describe('endDueMiningPhases', () => {
  it('changes nothing before the end of the phase', () => {
    const operation = launched()
    const result = endDueMiningPhases(operation, ARRIVAL - 1, rules, null)
    expect(result.operation).toBe(operation)
    expect(result.journal).toEqual([])
    expect(result.cargo.size).toBe(0)
  })

  it('applies every phase end up to the instant, each at its own time, however late', () => {
    const result = endDueMiningPhases(launched(), HOME + 3_600_000, rules, null)

    expect(result.operation).toMatchObject({
      phase: 'returning',
      completedAt: HOME,
      phaseFinishAt: HOME,
      quantity: 100,
      returnReason: 'cargo_full',
    })
    const cargo = quantityMap([
      ['iron_ore', 70],
      ['water_ice', 30],
    ])
    expect(result.cargo).toEqual(cargo)
    expect(result.journal).toEqual([
      {
        kind: 'mining_rig_arrived',
        occurredAt: ARRIVAL,
        operationId: 'op-1',
        asteroidId: 'asteroid-1',
        outcome: 'started_mining',
      },
      {
        kind: 'mining_rig_returned',
        occurredAt: HOME,
        operationId: 'op-1',
        asteroidId: 'asteroid-1',
        returnReason: 'cargo_full',
        cargo,
      },
    ])
  })

  it('gives the same operation when applied in several steps as in one', () => {
    const once = endDueMiningPhases(launched(), HOME, rules, null)
    let operation = launched()
    const journal = []
    for (const at of [ARRIVAL, ARRIVAL + 10, MINING_END, HOME - 1, HOME]) {
      const step = endDueMiningPhases(operation, at, rules, null)
      operation = step.operation
      journal.push(...step.journal)
    }
    expect(operation).toEqual(once.operation)
    expect(journal).toEqual(once.journal)
  })

  it('stops at the instant: a rig whose return is not due yet is still flying home', () => {
    // 40 units take 40 seconds to mine; the rig is home 50 seconds later.
    const result = endDueMiningPhases(
      launched('metal_rich', 40),
      ARRIVAL + 40_000 + 49_999,
      rules,
      null,
    )
    expect(result.operation).toMatchObject({
      phase: 'returning',
      completedAt: null,
      quantity: 40,
      returnReason: 'asteroid_depleted',
    })
    expect(result.cargo.size).toBe(0)
  })

  it('loses the cargo of an asteroid whose template the config no longer has', () => {
    const result = endDueMiningPhases(launched('retired_template'), HOME, rules, null)
    expect(result.operation.completedAt).toBe(HOME)
    expect(result.cargo.size).toBe(0)
    expect(result.journal.map((entry) => entry.kind)).toEqual(['mining_rig_arrived'])
  })

  it('returns a completed operation as it is', () => {
    const completed = endDueMiningPhases(launched(), HOME, rules, null).operation
    expect(endDueMiningPhases(completed, HOME + 1, rules, null).operation).toBe(completed)
  })
})
