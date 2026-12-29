import { DomainError } from '../errors.js'

/**
 * In order. An operation that returned home keeps the phase `returning` and has a `completedAt`.
 */
const MINING_PHASES = ['flying_to_destination', 'mining', 'returning'] as const

export type MiningPhase = (typeof MINING_PHASES)[number]

/**
 * Why a rig flies home without a recall:
 *
 * - `cargo_full`: it mined its haul, and the asteroid kept units after the launch.
 * - `asteroid_depleted`: it mined its haul, which was the asteroid's last units.
 * - `destination_occupied`: another rig was mining the asteroid when it arrived (ADR-0017).
 * - `destination_depleted`: it arrived with nothing to mine.
 */
export const MINING_RETURN_REASONS = [
  'cargo_full',
  'asteroid_depleted',
  'destination_occupied',
  'destination_depleted',
] as const

export type MiningReturnReason = (typeof MINING_RETURN_REASONS)[number]

export interface MiningRig {
  readonly cargoUnits: number
  readonly moveSpeedUnitsPerMin: number
  /** Before the multipliers of the docks and the asteroid. */
  readonly miningSpeedUnitsPerMin: number
}

/**
 * One rig's trip from launch to return. The launch reserves the haul and fixes the flight time and
 * the mining rate, so every later phase is a function of the operation alone (ADR-0010). Instants
 * and durations are whole milliseconds.
 */
export interface MiningOperation {
  readonly id: string
  readonly asteroidId: string
  readonly asteroidTemplateId: string
  readonly phase: MiningPhase
  readonly startedAt: number
  readonly phaseStartedAt: number
  /**
   * The end of the current phase, or the completion instant once complete. `null` only in a row
   * stored without one.
   */
  readonly phaseFinishAt: number | null
  readonly completedAt: number | null
  readonly cargoCapacity: number
  /** One-way flight time, fixed at launch. */
  readonly travelMs: number
  /** Fixed at launch, so an upgrade of the docks while the rig is away does not change the trip. */
  readonly miningRateUnitsPerMin: number
  readonly quantity: number
  /**
   * Units reserved at launch. A recall gives back the part not mined and lowers this to `quantity`.
   */
  readonly quantityTarget: number
  /** `null` while the rig flies out or mines, and after a recall. */
  readonly returnReason: MiningReturnReason | null
  /** From the player's last scan, `null` without one. */
  readonly estimatedAsteroidRemainingUnits: number | null
  /** Zero means the launch took the asteroid's last units. `null` on old rows. */
  readonly asteroidRemainingUnitsAtLaunch: number | null
}

export function isMiningOperationActive(operation: MiningOperation): boolean {
  return operation.completedAt === null
}

/** The end of the current phase. */
export function miningPhaseEndsAt(operation: MiningOperation): number | null {
  return isMiningOperationActive(operation) ? operation.phaseFinishAt : null
}

function invalidOperation(
  operation: MiningOperation,
  message: string,
): DomainError<'invalid_mining_operation'> {
  return new DomainError('invalid_mining_operation', `mining operation ${operation.id}: ${message}`)
}

function assertInstant(operation: MiningOperation, value: number | null, name: string): void {
  if (value !== null && !Number.isSafeInteger(value)) {
    throw invalidOperation(
      operation,
      `${name} must be a whole number of milliseconds, got ${value}`,
    )
  }
}

function assertUnits(operation: MiningOperation, value: number | null, name: string): void {
  if (value !== null && (!Number.isSafeInteger(value) || value < 0)) {
    throw invalidOperation(operation, `${name} must be a whole number of at least 0, got ${value}`)
  }
}

export function assertMiningOperation(operation: MiningOperation): void {
  if (!(MINING_PHASES as readonly string[]).includes(operation.phase)) {
    throw invalidOperation(operation, `unknown phase ${String(operation.phase)}`)
  }
  assertInstant(operation, operation.startedAt, 'startedAt')
  assertInstant(operation, operation.phaseStartedAt, 'phaseStartedAt')
  assertInstant(operation, operation.phaseFinishAt, 'phaseFinishAt')
  assertInstant(operation, operation.completedAt, 'completedAt')
  assertUnits(operation, operation.cargoCapacity, 'cargoCapacity')
  assertUnits(operation, operation.travelMs, 'travelMs')
  assertUnits(operation, operation.quantity, 'quantity')
  assertUnits(operation, operation.quantityTarget, 'quantityTarget')
  assertUnits(
    operation,
    operation.estimatedAsteroidRemainingUnits,
    'estimatedAsteroidRemainingUnits',
  )
  assertUnits(operation, operation.asteroidRemainingUnitsAtLaunch, 'asteroidRemainingUnitsAtLaunch')
  if (!Number.isFinite(operation.miningRateUnitsPerMin) || operation.miningRateUnitsPerMin <= 0) {
    throw invalidOperation(
      operation,
      `miningRateUnitsPerMin must be a finite number above 0, got ${operation.miningRateUnitsPerMin}`,
    )
  }
  if (operation.quantity > operation.quantityTarget) {
    throw invalidOperation(
      operation,
      `quantity ${operation.quantity} is above its target ${operation.quantityTarget}`,
    )
  }
  if (operation.completedAt !== null && operation.phase !== 'returning') {
    throw invalidOperation(operation, `completed in phase ${operation.phase}, not returning`)
  }
  if (operation.returnReason !== null) {
    if (!(MINING_RETURN_REASONS as readonly string[]).includes(operation.returnReason)) {
      throw invalidOperation(operation, `unknown return reason ${String(operation.returnReason)}`)
    }
    if (operation.phase !== 'returning') {
      throw invalidOperation(
        operation,
        `has the return reason ${operation.returnReason} in phase ${operation.phase}`,
      )
    }
  }
}
