import { DomainError } from '../errors.js'
import { distanceUnits, type Point } from '../geometry/point.js'
import type { Quantity } from '../quantity.js'
import { allocateResourceBreakdown } from './cargo.js'
import { minedQuantityByElapsedMs, miningDurationMs, travelDurationMs } from './durations.js'
import type { MiningArrivalOutcome, MiningJournalEntry } from './journal.js'
import {
  assertMiningOperation,
  type MiningOperation,
  type MiningPhase,
  type MiningReturnReason,
  type MiningRig,
} from './operation.js'

/**
 * The state machine of a mining operation (roadmap item `P5-01`). Each transition is a pure
 * function of an operation and of what its caller read for it, and returns a `MiningTransition`:
 * the new operation and what the caller must write besides it.
 *
 * - `launchMiningOperation` creates an operation in phase `flying_to_destination`.
 * - `arriveAtAsteroid` ends the outbound flight: the rig starts `mining`, or turns home
 *   (`returning`) when the asteroid is occupied or depleted.
 * - `completeMining` ends the mining phase: the rig takes its units and flies home.
 * - `returnHome` ends the flight home: the operation completes and its cargo is credited.
 * - `recallMiningOperation`, a player's command, sends a rig that is flying out or mining home,
 *   or completes it at once just after its launch.
 *
 * The phase-ending transitions (`arriveAtAsteroid`, `completeMining`, `returnHome`) apply at the
 * end of a phase, `miningPhaseEndsAt`, which is the `due_at` of the phase's event today and
 * becomes the instant of a station term in roadmap item `P5-09`. The asteroid is shared by every
 * station, so arrival and completion still read it, as the caller saw it under its row lock: who
 * occupies it and how many units are left decide the outcome, until `P5-08` fixes the haul at
 * launch.
 */

/** Positions and rig of one operation: what its flight times depend on. */
export interface MiningRoute {
  /** The rig, for its speeds. */
  readonly rig: MiningRig
  /** Position of the station the rig belongs to. */
  readonly stationPosition: Point
  /** Position of the asteroid the rig is sent to. */
  readonly asteroidPosition: Point
}

/** Units a transition took from the asteroid. */
export interface AsteroidTake {
  /** Units taken, at least 1. */
  readonly units: number
  /** Units left on the asteroid after the take. The asteroid is depleted when this is 0 or less. */
  readonly remainingUnits: number
}

/** The result of a transition. */
export interface MiningTransition {
  /** The operation after the transition. */
  readonly operation: MiningOperation
  /** Journal entries of the transition, dated at its instant. Often empty. */
  readonly journal: readonly MiningJournalEntry[]
  /**
   * Units taken from the asteroid, which the caller writes to the asteroid row and to the player's
   * scan of it, or `null` when the transition took none.
   */
  readonly asteroidTake: AsteroidTake | null
  /**
   * Why the rig flies home, when the transition sent it home by itself. `null` otherwise, and
   * after a recall. The caller passes it on to `returnHome`.
   */
  readonly returnReason: MiningReturnReason | null
  /** Units to credit to the station's inventory, per resource key. Empty but for `returnHome`. */
  readonly cargo: ReadonlyMap<string, Quantity>
}

/** Why a launch is refused. */
export type MiningLaunchRefusal =
  /** The station has no rig slot, or every rig is out. */
  | { readonly code: 'no_available_mining_rig' }
  /** The asteroid does not exist or is depleted. */
  | { readonly code: 'asteroid_not_found' }
  /** The station is over capacity (ADR-0007, section 8). */
  | { readonly code: 'storage_full' }

/** A launch, or why it is refused. */
export type MiningLaunchResult =
  | { readonly ok: true; readonly operation: MiningOperation }
  | { readonly ok: false; readonly refusal: MiningLaunchRefusal }

/** The asteroid a launch aims at, as the caller read it. */
export interface MiningLaunchTarget {
  readonly id: string
  readonly position: Point
  readonly isDepleted: boolean
}

/** What `launchMiningOperation` needs. */
export interface MiningLaunchInput {
  /** Id of the new operation. */
  readonly id: string
  /** Instant of the launch: the instant the station was settled to. */
  readonly at: number
  /** The rig of the docks. */
  readonly rig: MiningRig
  /** Rigs the station can have out at once (`miningRigCapacityForLevel`), 0 without docks. */
  readonly rigSlots: number
  /** Operations of the station that are still active. */
  readonly activeOperations: number
  /** Position of the station. */
  readonly stationPosition: Point
  /** The asteroid, or `null` when it does not exist. */
  readonly asteroid: MiningLaunchTarget | null
  /** Units the player's last scan of the asteroid saw, or `null` without a scan. */
  readonly estimatedAsteroidRemainingUnits: number | null
  /** Whether the station is over capacity at the launch (`isStationOverCapacity`). */
  readonly stationOverCapacity: boolean
}

/** Why a recall is refused. */
export type MiningRecallRefusal =
  /** The rig is already flying home. */
  { readonly code: 'operation_not_recallable' }

/** A recall, or why it is refused. */
export type MiningRecallResult =
  | { readonly ok: true; readonly transition: MiningTransition }
  | { readonly ok: false; readonly refusal: MiningRecallRefusal }

const NO_CARGO: ReadonlyMap<string, Quantity> = new Map()

/**
 * One-way flight time between the station and the asteroid of a route.
 *
 * @param route Positions and rig.
 * @returns Whole milliseconds (`travelDurationMs`).
 */
export function miningTravelMs(route: MiningRoute): number {
  return travelDurationMs(
    distanceUnits(route.stationPosition, route.asteroidPosition),
    route.rig.moveSpeedUnitsPerMin,
  )
}

/**
 * Takes up to `wanted` units from an asteroid that has `remainingUnits` left.
 *
 * @param wanted Units the rig would take.
 * @param remainingUnits Units on the asteroid.
 * @returns The take, or `null` when nothing is taken (nothing wanted or nothing left).
 */
function takeFromAsteroid(wanted: number, remainingUnits: number): AsteroidTake | null {
  const units = Math.max(0, Math.min(wanted, remainingUnits))
  return units > 0 ? { units, remainingUnits: remainingUnits - units } : null
}

/**
 * Refuses a transition that a caller applies to an operation in another phase: a bug, since the
 * caller checks the phase first.
 *
 * @throws DomainError `invalid_mining_operation` unless the operation is active and in `phase`.
 */
function assertPhase(operation: MiningOperation, phase: MiningPhase, transition: string): void {
  assertMiningOperation(operation)
  if (operation.completedAt !== null || operation.phase !== phase) {
    throw new DomainError(
      'invalid_mining_operation',
      `mining operation ${operation.id}: ${transition} needs an active operation in phase ${phase}, got ${operation.completedAt === null ? operation.phase : 'a completed one'}`,
    )
  }
}

/**
 * The operation flying home from `at` for `durationMs`.
 */
function flyingHome(
  operation: MiningOperation,
  at: number,
  durationMs: number,
  quantity: number,
): MiningOperation {
  return {
    ...operation,
    phase: 'returning',
    quantity,
    phaseStartedAt: at,
    phaseFinishAt: at + durationMs,
  }
}

function transition(
  operation: MiningOperation,
  changes: Partial<Omit<MiningTransition, 'operation'>> = {},
): MiningTransition {
  return {
    operation,
    journal: changes.journal ?? [],
    asteroidTake: changes.asteroidTake ?? null,
    returnReason: changes.returnReason ?? null,
    cargo: changes.cargo ?? NO_CARGO,
  }
}

/**
 * Launches a rig from a station to an asteroid. The rig flies out from `at` and reaches the
 * asteroid after the one-way flight time.
 *
 * The checks, in this order: the station has a rig slot and fewer active operations than slots
 * (`no_available_mining_rig`), the asteroid exists and is not depleted (`asteroid_not_found`), and
 * the station is not over capacity (`storage_full`, ADR-0007, section 8). A rig that is already
 * out is never stopped by the capacity: its cargo arrives in full.
 *
 * @param input The launch.
 * @returns The new operation in phase `flying_to_destination`, or the refusal.
 */
export function launchMiningOperation(input: MiningLaunchInput): MiningLaunchResult {
  if (input.rigSlots <= 0 || input.activeOperations >= input.rigSlots) {
    return { ok: false, refusal: { code: 'no_available_mining_rig' } }
  }
  if (input.asteroid === null || input.asteroid.isDepleted) {
    return { ok: false, refusal: { code: 'asteroid_not_found' } }
  }
  if (input.stationOverCapacity) {
    return { ok: false, refusal: { code: 'storage_full' } }
  }

  const travelMs = miningTravelMs({
    rig: input.rig,
    stationPosition: input.stationPosition,
    asteroidPosition: input.asteroid.position,
  })
  const operation: MiningOperation = {
    id: input.id,
    asteroidId: input.asteroid.id,
    phase: 'flying_to_destination',
    startedAt: input.at,
    phaseStartedAt: input.at,
    phaseFinishAt: input.at + travelMs,
    completedAt: null,
    cargoCapacity: input.rig.cargoUnits,
    quantity: 0,
    quantityTarget: 0,
    estimatedAsteroidRemainingUnits: input.estimatedAsteroidRemainingUnits,
    asteroidRemainingUnitsAtMiningStart: null,
  }
  assertMiningOperation(operation)
  return { ok: true, operation }
}

/** The asteroid as a rig finds it on arrival, read under its row lock. */
export interface MiningArrivalSite {
  /** Units left on the asteroid. */
  readonly remainingUnits: number
  readonly isDepleted: boolean
  /** Whether another operation is mining the asteroid. */
  readonly occupied: boolean
}

/**
 * Ends the outbound flight at `at`. The rig turns home at once when another rig is mining the
 * asteroid (`destination_occupied`), or when the asteroid is depleted or the rig could take
 * nothing (`destination_depleted`). Otherwise it starts mining
 * `min(cargoCapacity, remainingUnits)` units, which takes `miningDurationMs` at the rig's mining
 * speed. Arrival takes nothing from the asteroid yet: `completeMining` and a recall do.
 *
 * @param operation An active operation in phase `flying_to_destination`.
 * @param at Instant of the arrival: the end of the flight.
 * @param route Positions and rig, for the flight home and the mining speed.
 * @param site The asteroid as the rig finds it.
 * @returns The operation mining or flying home, with a `mining_rig_arrived` journal entry.
 * @throws DomainError `invalid_mining_operation` for an operation in another phase.
 */
export function arriveAtAsteroid(
  operation: MiningOperation,
  at: number,
  route: MiningRoute,
  site: MiningArrivalSite,
): MiningTransition {
  assertPhase(operation, 'flying_to_destination', 'arriveAtAsteroid')

  const journalEntry = (outcome: MiningArrivalOutcome): MiningJournalEntry => ({
    kind: 'mining_rig_arrived',
    occurredAt: at,
    operationId: operation.id,
    asteroidId: operation.asteroidId,
    outcome,
  })
  const turnHome = (
    returnReason: MiningReturnReason,
    outcome: MiningArrivalOutcome,
  ): MiningTransition =>
    transition(flyingHome(operation, at, miningTravelMs(route), operation.quantity), {
      journal: [journalEntry(outcome)],
      returnReason,
    })

  if (site.occupied) {
    return turnHome('destination_occupied', 'occupied_destination')
  }
  const quantityTarget = Math.min(operation.cargoCapacity, site.remainingUnits)
  if (site.isDepleted || quantityTarget <= 0) {
    return turnHome('destination_depleted', 'depleted_destination')
  }

  return transition(
    {
      ...operation,
      phase: 'mining',
      quantityTarget,
      asteroidRemainingUnitsAtMiningStart: site.remainingUnits,
      phaseStartedAt: at,
      phaseFinishAt: at + miningDurationMs(quantityTarget, route.rig.miningSpeedUnitsPerMin),
    },
    { journal: [journalEntry('started_mining')] },
  )
}

/**
 * Ends the mining phase at `at`. The rig takes the units it still lacks to reach its target, as
 * many as the asteroid has left (another rig may have taken some since it started), and flies
 * home. The return reason is `asteroid_depleted` when the take leaves the asteroid with nothing,
 * and `cargo_full` otherwise, also when the rig wanted nothing more.
 *
 * @param operation An active operation in phase `mining`.
 * @param at Instant the mining ends.
 * @param route Positions and rig, for the flight home.
 * @param asteroidRemainingUnits Units left on the asteroid, read under its row lock.
 * @returns The operation flying home, with the take and the return reason.
 * @throws DomainError `invalid_mining_operation` for an operation in another phase.
 */
export function completeMining(
  operation: MiningOperation,
  at: number,
  route: MiningRoute,
  asteroidRemainingUnits: number,
): MiningTransition {
  assertPhase(operation, 'mining', 'completeMining')

  const wanted = Math.max(0, operation.quantityTarget - operation.quantity)
  const take = wanted > 0 ? takeFromAsteroid(wanted, asteroidRemainingUnits) : null
  const remainingAfter = asteroidRemainingUnits - (take?.units ?? 0)
  const returnReason: MiningReturnReason =
    wanted > 0 && remainingAfter <= 0 ? 'asteroid_depleted' : 'cargo_full'

  return transition(
    flyingHome(operation, at, miningTravelMs(route), operation.quantity + (take?.units ?? 0)),
    { asteroidTake: take, returnReason },
  )
}

/**
 * Ends the flight home at `at`: the operation completes and its cargo is split into resources by
 * the asteroid's composition (`allocateResourceBreakdown`), to be credited to the station.
 *
 * @param operation An active operation in phase `returning`.
 * @param at Instant the rig is home.
 * @param composition Composition of the asteroid's template, or `null` when the asteroid or its
 *   template is gone, in which case the cargo is lost.
 * @param returnReason Why the rig flew home, as the transition that sent it home gave it, or
 *   `null` after a recall. It goes to the journal entry only.
 * @returns The completed operation, the cargo, and a `mining_rig_returned` entry when the cargo
 *   is not empty.
 * @throws DomainError `invalid_mining_operation` for an operation in another phase.
 */
export function returnHome(
  operation: MiningOperation,
  at: number,
  composition: Readonly<Record<string, number>> | null,
  returnReason: MiningReturnReason | null,
): MiningTransition {
  assertPhase(operation, 'returning', 'returnHome')

  const cargo =
    composition !== null && operation.quantity > 0
      ? allocateResourceBreakdown(operation.quantity, composition)
      : NO_CARGO
  return transition(
    { ...operation, completedAt: at, phaseFinishAt: at },
    {
      cargo,
      journal:
        cargo.size === 0
          ? []
          : [
              {
                kind: 'mining_rig_returned',
                occurredAt: at,
                operationId: operation.id,
                asteroidId: operation.asteroidId,
                returnReason,
                cargo,
              },
            ],
    },
  )
}

/**
 * Why a recall of an active operation would be refused, before anything else is read for it: a
 * rig that is already flying home cannot be recalled.
 *
 * @param operation An active operation.
 * @returns The refusal, or `null` when the rig can be recalled.
 */
export function miningRecallRefusal(operation: MiningOperation): MiningRecallRefusal | null {
  return operation.phase === 'returning' ? { code: 'operation_not_recallable' } : null
}

/** What a recall needs besides the operation and its route. */
export interface MiningRecallInput {
  /** Instant of the recall: the instant the station was settled to. */
  readonly at: number
  /** Units left on the asteroid, read under its row lock. */
  readonly asteroidRemainingUnits: number
  /**
   * Time after the launch within which a recalled rig is home at once, with nothing mined
   * (`IMMEDIATE_OUTBOUND_RECALL_WINDOW_MS` of the API).
   */
  readonly instantRecallWindowMs: number
}

/**
 * Recalls a rig on the player's command, at `input.at`:
 *
 * - While mining, the rig keeps the whole units it mined so far (`minedQuantityByElapsedMs`), as
 *   many as the asteroid has left, and flies home for the full flight time.
 * - While flying out, within `instantRecallWindowMs` of its departure, the rig is home at once:
 *   the operation completes at `at` with nothing mined.
 * - While flying out after that window, it flies home for as long as it has flown out, at most
 *   the length of the outbound flight.
 * - While flying home, the recall is refused with `operation_not_recallable`.
 *
 * @param operation An active operation.
 * @param route Positions and rig, for the flight home and the mining speed.
 * @param input Instant, asteroid units and instant window.
 * @returns The recalled operation, or the refusal.
 * @throws DomainError `invalid_mining_operation` for a completed operation.
 */
export function recallMiningOperation(
  operation: MiningOperation,
  route: MiningRoute,
  input: MiningRecallInput,
): MiningRecallResult {
  assertMiningOperation(operation)
  if (operation.completedAt !== null) {
    throw new DomainError(
      'invalid_mining_operation',
      `mining operation ${operation.id}: a completed operation cannot be recalled`,
    )
  }
  const refusal = miningRecallRefusal(operation)
  if (refusal !== null) {
    return { ok: false, refusal }
  }

  const { at } = input
  const elapsedMs = Math.max(0, at - operation.phaseStartedAt)
  const fullTravelMs = miningTravelMs(route)

  if (operation.phase === 'mining') {
    const mined = minedQuantityByElapsedMs(
      elapsedMs,
      operation.quantityTarget,
      route.rig.miningSpeedUnitsPerMin,
    )
    const take = takeFromAsteroid(
      Math.max(operation.quantity, mined) - operation.quantity,
      input.asteroidRemainingUnits,
    )
    return {
      ok: true,
      transition: transition(
        flyingHome(operation, at, fullTravelMs, operation.quantity + (take?.units ?? 0)),
        { asteroidTake: take },
      ),
    }
  }

  if (elapsedMs <= input.instantRecallWindowMs) {
    return {
      ok: true,
      transition: transition({
        ...operation,
        phase: 'returning',
        completedAt: at,
        phaseStartedAt: at,
        phaseFinishAt: at,
      }),
    }
  }

  const outboundMs =
    operation.phaseFinishAt === null
      ? fullTravelMs
      : Math.max(0, operation.phaseFinishAt - operation.phaseStartedAt)
  return {
    ok: true,
    transition: transition(
      flyingHome(operation, at, Math.min(elapsedMs, outboundMs), operation.quantity),
    ),
  }
}
