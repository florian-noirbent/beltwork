import { DomainError } from '../errors.js'

/**
 * The phases of a mining operation, in the order a rig goes through them: it flies to the
 * asteroid, mines, and flies home. An operation that returned home keeps the phase `returning` and
 * has a `completedAt`.
 */
export const MINING_PHASES = ['flying_to_destination', 'mining', 'returning'] as const

/** A phase from `MINING_PHASES`. */
export type MiningPhase = (typeof MINING_PHASES)[number]

/**
 * Why a rig flies home by itself, without a recall:
 *
 * - `cargo_full`: it mined its whole target.
 * - `asteroid_depleted`: its mining took the asteroid's last units.
 * - `destination_occupied`: it arrived while another rig was mining the asteroid.
 * - `destination_depleted`: it arrived at an asteroid with nothing left to mine.
 */
export const MINING_RETURN_REASONS = [
  'cargo_full',
  'asteroid_depleted',
  'destination_occupied',
  'destination_depleted',
] as const

/** A reason from `MINING_RETURN_REASONS`. */
export type MiningReturnReason = (typeof MINING_RETURN_REASONS)[number]

/**
 * The rig of the mining docks, as the mining rules read it. Speeds are per minute, as in the
 * config (`buildings.json`, the docks' `operational_rules.rig`), and greater than zero.
 */
export interface MiningRig {
  /** Units a rig carries home at most. */
  readonly cargoUnits: number
  /** Map units a rig flies in one minute. */
  readonly moveSpeedUnitsPerMin: number
  /** Units a rig mines in one minute. */
  readonly miningSpeedUnitsPerMin: number
}

/**
 * One mining operation: one rig sent from a station to an asteroid, from its launch until it is
 * back home. Instants are whole milliseconds since the Unix epoch, and quantities whole units.
 *
 * The operation changes only through the transitions of `transitions.ts`, each a pure function
 * that returns a new operation: `launchMiningOperation` creates it, `arriveAtAsteroid`,
 * `completeMining` and `returnHome` end its phases at their finish, and `recallMiningOperation`
 * turns it home on a player's command.
 */
export interface MiningOperation {
  /** Operation id. The launch receives it from its caller. */
  readonly id: string
  /** Asteroid the rig is sent to. */
  readonly asteroidId: string
  /** Current phase. */
  readonly phase: MiningPhase
  /** Instant of the launch. */
  readonly startedAt: number
  /** Instant the current phase started. */
  readonly phaseStartedAt: number
  /**
   * Instant the current phase ends by itself, or, once the operation is complete, the instant it
   * completed. `null` only in a row stored without one: every transition sets it.
   */
  readonly phaseFinishAt: number | null
  /** Instant the rig was back home, or `null` while the operation is active. */
  readonly completedAt: number | null
  /** Units the rig can carry, copied from the rig at launch. */
  readonly cargoCapacity: number
  /** Units mined so far: the cargo the rig brings home. */
  readonly quantity: number
  /** Units the mining phase set out to mine. Zero before the rig starts mining. */
  readonly quantityTarget: number
  /** Units the player's last scan saw on the asteroid at launch, or `null` without a scan. */
  readonly estimatedAsteroidRemainingUnits: number | null
  /** Units on the asteroid when the rig started mining, or `null` before it did. */
  readonly asteroidRemainingUnitsAtMiningStart: number | null
}

/**
 * Checks whether an operation is still under way: its rig has not come back home.
 *
 * @param operation A mining operation.
 * @returns `true` until the operation has a `completedAt`.
 */
export function isMiningOperationActive(operation: MiningOperation): boolean {
  return operation.completedAt === null
}

/**
 * The instant at which an operation changes by itself: the end of its current phase, at which
 * `arriveAtAsteroid`, `completeMining` or `returnHome` (for the phases in that order) applies.
 * Roadmap item `P5-09` makes mining a term of the station simulation, whose `nextChangeAt` is the
 * earliest of these instants over the station's operations.
 *
 * @param operation A mining operation.
 * @returns The phase's `phaseFinishAt`, or `null` for a completed operation or one stored without
 *   a finish.
 */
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

/**
 * Checks the invariants of a mining operation. The API calls it on every operation it loads, and
 * every transition returns an operation that keeps them.
 *
 * The invariants: the phase is one of `MINING_PHASES`; the instants are whole milliseconds; the
 * quantities are whole numbers of at least zero; the units mined never exceed the target; and a
 * completed operation is in the phase `returning`.
 *
 * @param operation The operation to check.
 * @throws DomainError `invalid_mining_operation` naming the first invariant that does not hold.
 */
export function assertMiningOperation(operation: MiningOperation): void {
  if (!(MINING_PHASES as readonly string[]).includes(operation.phase)) {
    throw invalidOperation(operation, `unknown phase ${String(operation.phase)}`)
  }
  assertInstant(operation, operation.startedAt, 'startedAt')
  assertInstant(operation, operation.phaseStartedAt, 'phaseStartedAt')
  assertInstant(operation, operation.phaseFinishAt, 'phaseFinishAt')
  assertInstant(operation, operation.completedAt, 'completedAt')
  assertUnits(operation, operation.cargoCapacity, 'cargoCapacity')
  assertUnits(operation, operation.quantity, 'quantity')
  assertUnits(operation, operation.quantityTarget, 'quantityTarget')
  assertUnits(
    operation,
    operation.estimatedAsteroidRemainingUnits,
    'estimatedAsteroidRemainingUnits',
  )
  assertUnits(
    operation,
    operation.asteroidRemainingUnitsAtMiningStart,
    'asteroidRemainingUnitsAtMiningStart',
  )
  if (operation.quantity > operation.quantityTarget) {
    throw invalidOperation(
      operation,
      `quantity ${operation.quantity} is above its target ${operation.quantityTarget}`,
    )
  }
  if (operation.completedAt !== null && operation.phase !== 'returning') {
    throw invalidOperation(operation, `completed in phase ${operation.phase}, not returning`)
  }
}
