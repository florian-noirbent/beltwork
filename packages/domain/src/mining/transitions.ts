import { DomainError } from '../errors.js'
import { distanceUnits, type Point } from '../geometry/point.js'
import type { Quantity } from '../quantity.js'
import { allocateResourceBreakdown } from './cargo.js'
import { minedQuantityByElapsedMs, miningDurationMs, travelDurationMs } from './durations.js'
import { miningHaulUnits } from './haul.js'
import type { MiningArrivalOutcome, MiningJournalEntry } from './journal.js'
import { miningRateUnitsPerMin } from './rate.js'
import {
  assertMiningOperation,
  type MiningOperation,
  type MiningPhase,
  type MiningReturnReason,
  type MiningRig,
} from './operation.js'

/**
 * The state machine of a mining operation (roadmap items `P5-01` and `P5-08`). Each transition is
 * a pure function of an operation and of what its caller read for it, and returns a
 * `MiningTransition`: the new operation and what the caller must write besides it.
 *
 * - `launchMiningOperation` creates an operation in phase `flying_to_destination` and reserves its
 *   haul on the asteroid.
 * - `arriveAtAsteroid` ends the outbound flight: the rig starts `mining` its reserved haul.
 * - `completeMining` ends the mining phase: the rig holds its whole haul and flies home.
 * - `returnHome` ends the flight home: the operation completes and its cargo is credited.
 * - `recallMiningOperation`, a player's command, sends a rig that is flying out or mining home,
 *   or completes it at once just after its launch, and gives the units it has not mined back to
 *   the asteroid.
 *
 * Decision D15 (ADR-0010) fixes the haul at launch. The asteroid is shared by every station, so
 * only the two commands read it, under its row lock: the launch takes
 * `min(cargo capacity, units left)` off it, and a recall gives back the part not yet mined. The
 * launch also fixes the mining rate (`miningRateUnitsPerMin`, roadmap item `P5-02`), which the
 * arrival and the recall read from the operation. The phase-ending transitions
 * (`arriveAtAsteroid`, `completeMining`, `returnHome`) read only the operation and the
 * composition of the asteroid's template, which never changes, so
 * their outcome does not depend on when, or in which order, they are applied. They apply at the
 * end of a phase, `miningPhaseEndsAt`: the mining term of the station simulation applies them
 * there, through `endDueMiningPhases` (roadmap item `P5-09`), at whichever settle comes first.
 */

/** Positions and rig of one operation: what its flight time depends on. */
export interface MiningRoute {
  /** The rig, for its speed. */
  readonly rig: Pick<MiningRig, 'moveSpeedUnitsPerMin'>
  /** Position of the station the rig belongs to. */
  readonly stationPosition: Point
  /** Position of the asteroid the rig is sent to. */
  readonly asteroidPosition: Point
}

/**
 * A change a command makes to an asteroid's units: a launch reserves units, which leave the
 * asteroid, and a recall releases the units its rig has not mined, which go back to it.
 */
export interface AsteroidUnitsChange {
  /** `reserve` for a launch, `release` for a recall. */
  readonly kind: 'reserve' | 'release'
  /** Units moved, at least 1. */
  readonly units: number
  /** Units on the asteroid after the change. The asteroid is depleted when this is 0. */
  readonly remainingUnits: number
}

/**
 * Whether a change leaves its asteroid depleted: a launch that reserved the last units. A recall
 * never does, since it gives at least one unit back. The mining launch asks the belt for a top-up
 * when this is true (roadmap item `P5-04`).
 *
 * @param change What a launch or a recall moved.
 * @returns `true` for a reservation that left no unit on the asteroid.
 */
export function depletesAsteroid(change: AsteroidUnitsChange): boolean {
  return change.kind === 'reserve' && change.remainingUnits === 0
}

/** The result of a transition. */
export interface MiningTransition {
  /** The operation after the transition. */
  readonly operation: MiningOperation
  /** Journal entries of the transition, dated at its instant. Often empty. */
  readonly journal: readonly MiningJournalEntry[]
  /**
   * Units the transition moved between the asteroid and the operation, which the caller writes
   * to the asteroid row and to the player's scan of it, or `null` when it moved none. Only a
   * launch and a recall move units.
   */
  readonly asteroidChange: AsteroidUnitsChange | null
  /** Units to credit to the station's inventory, per resource key. Empty but for `returnHome`. */
  readonly cargo: ReadonlyMap<string, Quantity>
}

/** Why a launch is refused. */
export type MiningLaunchRefusal =
  /** The station has no rig slot, or every rig is out. */
  | { readonly code: 'no_available_mining_rig' }
  /** The asteroid does not exist. */
  | { readonly code: 'asteroid_not_found' }
  /** The player has never scanned the asteroid (decision D18). */
  | { readonly code: 'scan_required' }
  /** The asteroid has no unreserved unit left. */
  | { readonly code: 'asteroid_exhausted' }
  /** The station is over capacity (ADR-0007, section 8). */
  | { readonly code: 'storage_full' }
  /** The station's generation cannot carry the rig dock with the new rig away (ADR-0007, section 10). */
  | { readonly code: 'insufficient_power' }

/** A launch, or why it is refused. */
export type MiningLaunchResult =
  | { readonly ok: true; readonly transition: MiningTransition }
  | { readonly ok: false; readonly refusal: MiningLaunchRefusal }

/** The asteroid a launch aims at, as the caller read it under its row lock. */
export interface MiningLaunchTarget {
  readonly id: string
  /** Template of the asteroid, which the operation keeps for the composition of its cargo. */
  readonly templateId: string
  /**
   * The `yield_multiplier` of the asteroid's template, or `null` when the config no longer has
   * the template (`MiningRateFactors.yieldMultiplier`).
   */
  readonly yieldMultiplier: number | null
  readonly position: Point
  /** Units on the asteroid that no operation holds. */
  readonly remainingUnits: number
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
  /**
   * The docks' rate multiplier at their level (`miningRateMultiplierForLevel`). Not read when the
   * station has no rig slot, since the launch is then refused.
   */
  readonly docksRateMultiplier: number
  /** Operations of the station that are still active. */
  readonly activeOperations: number
  /** Position of the station. */
  readonly stationPosition: Point
  /** The asteroid, or `null` when it does not exist. */
  readonly asteroid: MiningLaunchTarget | null
  /**
   * Units the player's last scan of the asteroid saw, or `null` without a scan, in which case the
   * launch is refused with `scan_required`.
   */
  readonly estimatedAsteroidRemainingUnits: number | null
  /** Whether the station is over capacity at the launch (`isStationOverCapacity`). */
  readonly stationOverCapacity: boolean
  /**
   * Whether the station's power refuses the launch (`isLaunchUnderpowered`): the config check of
   * D34 is on and generation is below the essential demand with the new rig away.
   */
  readonly launchUnderpowered: boolean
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
 * The operation flying home from `at` for `durationMs`, holding `quantity` units, all mined, for
 * `returnReason` (`null` after a recall).
 */
function flyingHome(
  operation: MiningOperation,
  at: number,
  durationMs: number,
  quantity: number,
  returnReason: MiningReturnReason | null,
): MiningOperation {
  return {
    ...operation,
    phase: 'returning',
    quantity,
    quantityTarget: quantity,
    phaseStartedAt: at,
    phaseFinishAt: at + durationMs,
    returnReason,
  }
}

function transition(
  operation: MiningOperation,
  changes: Partial<Omit<MiningTransition, 'operation'>> = {},
): MiningTransition {
  return {
    operation,
    journal: changes.journal ?? [],
    asteroidChange: changes.asteroidChange ?? null,
    cargo: changes.cargo ?? NO_CARGO,
  }
}

/**
 * Gives an asteroid back the units an operation held but did not mine.
 *
 * @param units Units to give back.
 * @param asteroidRemainingUnits Units on the asteroid before, read under its row lock.
 * @returns The release, or `null` when there is nothing to give back.
 */
function release(units: number, asteroidRemainingUnits: number): AsteroidUnitsChange | null {
  return units > 0
    ? { kind: 'release', units, remainingUnits: asteroidRemainingUnits + units }
    : null
}

/**
 * Launches a rig from a station to an asteroid and fixes its haul. The rig flies out from `at`
 * and reaches the asteroid after the one-way flight time, which the operation stores. It reserves
 * `min(rig cargo, units left on the asteroid)`, which leave the asteroid at once: the asteroid is
 * depleted when that takes its last units, and a later launch at it is refused. The operation
 * also stores its mining rate: the rig's speed times the docks' rate multiplier times the
 * asteroid's yield multiplier (`miningRateUnitsPerMin`). The rate sets how long the rig mines,
 * not how much: the haul is the reservation.
 *
 * The checks, in this order: the station has a rig slot and fewer active operations than slots
 * (`no_available_mining_rig`), the asteroid exists (`asteroid_not_found`), the player has scanned
 * it (`scan_required`, decision D18: a rig is sent only where a scan has looked, and the scan
 * needs a scanner and range, `scanRefusal`), it has units left to reserve (`asteroid_exhausted`), the station is not over capacity (`storage_full`, ADR-0007,
 * section 8), and its power carries the new rig (`insufficient_power`, ADR-0007, section 10, while
 * the config check of D34 is on). The asteroid checks come before the station checks, so a launch
 * at an asteroid that could never give a haul is refused for that reason whatever the station
 * holds. A rig that is already out is never stopped by the capacity or the power: its cargo arrives
 * in full.
 *
 * @param input The launch, with the asteroid as read under its row lock.
 * @returns The new operation in phase `flying_to_destination` with the reservation to write, or
 *   the refusal.
 */
export function launchMiningOperation(input: MiningLaunchInput): MiningLaunchResult {
  if (input.rigSlots <= 0 || input.activeOperations >= input.rigSlots) {
    return { ok: false, refusal: { code: 'no_available_mining_rig' } }
  }
  if (input.asteroid === null) {
    return { ok: false, refusal: { code: 'asteroid_not_found' } }
  }
  if (input.estimatedAsteroidRemainingUnits === null) {
    return { ok: false, refusal: { code: 'scan_required' } }
  }
  const available = input.asteroid.isDepleted ? 0 : Math.max(0, input.asteroid.remainingUnits)
  const reserved = miningHaulUnits(input.rig.cargoUnits, available)
  if (reserved <= 0) {
    return { ok: false, refusal: { code: 'asteroid_exhausted' } }
  }
  if (input.stationOverCapacity) {
    return { ok: false, refusal: { code: 'storage_full' } }
  }
  if (input.launchUnderpowered) {
    return { ok: false, refusal: { code: 'insufficient_power' } }
  }

  const travelMs = miningTravelMs({
    rig: input.rig,
    stationPosition: input.stationPosition,
    asteroidPosition: input.asteroid.position,
  })
  const remainingUnits = available - reserved
  const operation: MiningOperation = {
    id: input.id,
    asteroidId: input.asteroid.id,
    asteroidTemplateId: input.asteroid.templateId,
    phase: 'flying_to_destination',
    startedAt: input.at,
    phaseStartedAt: input.at,
    phaseFinishAt: input.at + travelMs,
    completedAt: null,
    cargoCapacity: input.rig.cargoUnits,
    travelMs,
    miningRateUnitsPerMin: miningRateUnitsPerMin({
      rigSpeedUnitsPerMin: input.rig.miningSpeedUnitsPerMin,
      docksRateMultiplier: input.docksRateMultiplier,
      yieldMultiplier: input.asteroid.yieldMultiplier,
    }),
    quantity: 0,
    quantityTarget: reserved,
    returnReason: null,
    estimatedAsteroidRemainingUnits: input.estimatedAsteroidRemainingUnits,
    asteroidRemainingUnitsAtLaunch: remainingUnits,
  }
  assertMiningOperation(operation)
  return {
    ok: true,
    transition: transition(operation, {
      asteroidChange: { kind: 'reserve', units: reserved, remainingUnits },
    }),
  }
}

/**
 * Ends the outbound flight at `at`. The rig starts mining the haul its launch reserved, which
 * takes `miningDurationMs` at the mining rate the launch fixed. It reads nothing but the
 * operation: other rigs at the same asteroid do not matter, since each mines its own reservation.
 *
 * An operation that holds nothing, which only one launched before roadmap item `P5-08` can do,
 * turns home at once with the reason `destination_depleted`.
 *
 * @param operation An active operation in phase `flying_to_destination`.
 * @param at Instant of the arrival: the end of the flight.
 * @returns The operation mining or flying home, with a `mining_rig_arrived` journal entry.
 * @throws DomainError `invalid_mining_operation` for an operation in another phase.
 */
export function arriveAtAsteroid(operation: MiningOperation, at: number): MiningTransition {
  assertPhase(operation, 'flying_to_destination', 'arriveAtAsteroid')

  const journalEntry = (outcome: MiningArrivalOutcome): MiningJournalEntry => ({
    kind: 'mining_rig_arrived',
    occurredAt: at,
    operationId: operation.id,
    asteroidId: operation.asteroidId,
    outcome,
  })

  if (operation.quantityTarget <= 0) {
    return transition(
      flyingHome(operation, at, operation.travelMs, operation.quantity, 'destination_depleted'),
      { journal: [journalEntry('depleted_destination')] },
    )
  }

  return transition(
    {
      ...operation,
      phase: 'mining',
      phaseStartedAt: at,
      phaseFinishAt:
        at + miningDurationMs(operation.quantityTarget, operation.miningRateUnitsPerMin),
    },
    { journal: [journalEntry('started_mining')] },
  )
}

/**
 * Ends the mining phase at `at`: the rig has mined its whole haul and flies home for the one-way
 * flight time. The operation keeps the return reason: `asteroid_depleted` when its launch reserved
 * the asteroid's last units, and `cargo_full` otherwise.
 *
 * @param operation An active operation in phase `mining`.
 * @param at Instant the mining ends.
 * @returns The operation flying home with its haul and its return reason.
 * @throws DomainError `invalid_mining_operation` for an operation in another phase.
 */
export function completeMining(operation: MiningOperation, at: number): MiningTransition {
  assertPhase(operation, 'mining', 'completeMining')

  return transition(
    flyingHome(
      operation,
      at,
      operation.travelMs,
      operation.quantityTarget,
      operation.asteroidRemainingUnitsAtLaunch === 0 ? 'asteroid_depleted' : 'cargo_full',
    ),
  )
}

/**
 * Ends the flight home at `at`: the operation completes and its cargo is split into resources by
 * the asteroid's composition (`allocateResourceBreakdown`), to be credited to the station. The
 * journal entry carries the operation's `returnReason`.
 *
 * @param operation An active operation in phase `returning`.
 * @param at Instant the rig is home.
 * @param composition Composition of the asteroid's template, or `null` when the config no longer
 *   has the template, in which case the cargo is lost.
 * @returns The completed operation, the cargo, and a `mining_rig_returned` entry when the cargo
 *   is not empty.
 * @throws DomainError `invalid_mining_operation` for an operation in another phase.
 */
export function returnHome(
  operation: MiningOperation,
  at: number,
  composition: Readonly<Record<string, number>> | null,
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
                returnReason: operation.returnReason,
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

/** What a recall needs besides the operation. */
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
 * Recalls a rig on the player's command, at `input.at`. The units the operation holds but has not
 * mined go back to the asteroid, and the operation keeps only what it mined, so a recall gives
 * them back once: the operation then holds nothing more to release, and a second recall is
 * refused since the rig is flying home.
 *
 * - While mining, the rig keeps the whole units it mined so far (`minedQuantityByElapsedMs` of
 *   its haul at the operation's mining rate) and flies home for the one-way flight time.
 * - While flying out, within `instantRecallWindowMs` of its departure, the rig is home at once:
 *   the operation completes at `at` with nothing mined.
 * - While flying out after that window, it flies home for as long as it has flown out, at most
 *   the length of the outbound flight.
 * - While flying home, the recall is refused with `operation_not_recallable`.
 *
 * @param operation An active operation.
 * @param input Instant, asteroid units and instant window.
 * @returns The recalled operation with the units released to the asteroid, or the refusal.
 * @throws DomainError `invalid_mining_operation` for a completed operation.
 */
export function recallMiningOperation(
  operation: MiningOperation,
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

  if (operation.phase === 'mining') {
    const mined = Math.max(
      operation.quantity,
      minedQuantityByElapsedMs(
        elapsedMs,
        operation.quantityTarget,
        operation.miningRateUnitsPerMin,
      ),
    )
    return {
      ok: true,
      transition: transition(flyingHome(operation, at, operation.travelMs, mined, null), {
        asteroidChange: release(operation.quantityTarget - mined, input.asteroidRemainingUnits),
      }),
    }
  }

  const asteroidChange = release(
    operation.quantityTarget - operation.quantity,
    input.asteroidRemainingUnits,
  )
  if (elapsedMs <= input.instantRecallWindowMs) {
    return {
      ok: true,
      transition: transition(
        {
          ...flyingHome(operation, at, 0, operation.quantity, null),
          completedAt: at,
        },
        { asteroidChange },
      ),
    }
  }

  const outboundMs =
    operation.phaseFinishAt === null
      ? operation.travelMs
      : Math.max(0, operation.phaseFinishAt - operation.phaseStartedAt)
  return {
    ok: true,
    transition: transition(
      flyingHome(operation, at, Math.min(elapsedMs, outboundMs), operation.quantity, null),
      { asteroidChange },
    ),
  }
}
