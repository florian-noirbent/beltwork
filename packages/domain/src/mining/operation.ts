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
 * - `cargo_full`: it mined its whole haul, and the asteroid kept units after its launch.
 * - `asteroid_depleted`: it mined its whole haul, and its launch reserved the asteroid's last
 *   units.
 * - `destination_occupied`: it arrived while another rig was mining the asteroid. No transition
 *   gives this reason since roadmap item `P5-08` let several rigs work one asteroid. It stays in
 *   the list because a rig sent home before that change may still carry it: the migration of
 *   roadmap item `P5-09` copied the reason of each queued return event onto its operation.
 * - `destination_depleted`: it arrived with nothing to mine. Since `P5-08` only an operation
 *   launched before that change, which reserved nothing, can arrive so.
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
 * The rig of the mining docks, as the launch reads it. Speeds are per minute, as in the config
 * (`buildings.json`, the docks' `operational_rules.rig`), and greater than zero. The cargo is the one
 * of the docks' level (`miningRigCargoForLevel`).
 */
export interface MiningRig {
  /** Units a rig carries home at most. */
  readonly cargoUnits: number
  /** Map units a rig flies in one minute. */
  readonly moveSpeedUnitsPerMin: number
  /**
   * Units a rig mines in one minute before the docks' and the asteroid's multipliers
   * (`miningRateUnitsPerMin`).
   */
  readonly miningSpeedUnitsPerMin: number
}

/**
 * One mining operation: one rig sent from a station to an asteroid, from its launch until it is
 * back home. Instants are whole milliseconds since the Unix epoch, durations whole milliseconds,
 * and quantities whole units.
 *
 * The haul is fixed at launch (decision D15, ADR-0010): the launch reserves `quantityTarget` units
 * on the asteroid, which leave the asteroid at once, and stores the one-way flight time and the
 * mining rate. Every later phase time and the cargo are then functions of the operation alone, so
 * arrival, the end of mining and the return read nothing shared. Only a recall gives units back to
 * the asteroid.
 *
 * The operation changes only through the transitions of `transitions.ts`, each a pure function
 * that returns a new operation: `launchMiningOperation` creates it, `arriveAtAsteroid`,
 * `completeMining` and `returnHome` end its phases at their finish (`endDueMiningPhases` applies
 * them for the station simulation), and `recallMiningOperation` turns it home on a player's
 * command.
 */
export interface MiningOperation {
  /** Operation id. The launch receives it from its caller. */
  readonly id: string
  /** Asteroid the rig is sent to. */
  readonly asteroidId: string
  /**
   * Template of the asteroid (`asteroids.json`), whose composition splits the cargo into resources
   * at the return. An asteroid never changes its template, so it is read with the operation, and
   * the return reads no shared row.
   */
  readonly asteroidTemplateId: string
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
  /**
   * One-way flight time between the station and the asteroid, fixed at launch. Arrival and the
   * end of mining time the flights from it, without reading the station's or asteroid's
   * position. Zero for an operation launched before roadmap item `P5-08` that was already flying
   * home or complete when its migration ran, since nothing reads it then.
   */
  readonly travelMs: number
  /**
   * Units the rig mines in one minute, fixed at launch (`miningRateUnitsPerMin`: the rig's speed
   * times the docks' rate multiplier at their level times the asteroid's yield multiplier, roadmap
   * item `P5-02`). The arrival times the mining phase from it and a recall counts the units mined
   * with it, so an upgrade of the docks while the rig is away does not change the trip. Greater
   * than zero. An operation launched before `P5-02` has the rig speed of that time, 60, with no
   * multiplier, which is the rate the code applied to it then.
   */
  readonly miningRateUnitsPerMin: number
  /** Units mined so far: the cargo the rig brings home. */
  readonly quantity: number
  /**
   * Units the operation holds on the asteroid: reserved at launch, `min(cargoCapacity, units the
   * asteroid had)`, and mined in the mining phase. A recall gives back the part not yet mined and
   * lowers this to `quantity`, so the units an operation holds are always `quantityTarget`.
   */
  readonly quantityTarget: number
  /**
   * Why the rig flies home by itself, set by the transition that sent it home (`arriveAtAsteroid`
   * or `completeMining`) and read by `returnHome` for the journal. `null` while the rig flies out
   * or mines, and after a recall. It lives on the operation, not on an event, so that the return
   * can be applied by the station simulation at any later settle (roadmap item `P5-09`).
   */
  readonly returnReason: MiningReturnReason | null
  /** Units the player's last scan saw on the asteroid at launch, or `null` without a scan. */
  readonly estimatedAsteroidRemainingUnits: number | null
  /**
   * Units left on the asteroid just after this launch's reservation, or `null` for an operation
   * launched before roadmap item `P5-08`. Zero means the launch took the asteroid's last units.
   */
  readonly asteroidRemainingUnitsAtLaunch: number | null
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
 * The mining term of the station simulation reports the earliest of these instants over the
 * station's operations.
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
 * flight time and the quantities are whole numbers of at least zero; the mining rate is a finite
 * number greater than zero; the units mined never exceed
 * the target; a completed operation is in the phase `returning`; and the return reason is one of
 * `MINING_RETURN_REASONS`, or `null`, and only an operation in the phase `returning` has one.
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
