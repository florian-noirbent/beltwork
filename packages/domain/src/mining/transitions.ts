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

export interface MiningRoute {
  readonly rig: Pick<MiningRig, 'moveSpeedUnitsPerMin'>
  readonly stationPosition: Point
  readonly asteroidPosition: Point
}

export interface AsteroidUnitsChange {
  readonly kind: 'reserve' | 'release'
  readonly units: number
  readonly remainingUnits: number
}

export interface MiningTransition {
  readonly operation: MiningOperation
  /** Often empty. */
  readonly journal: readonly MiningJournalEntry[]
  /**
   * What the caller writes to the asteroid row, or `null`. Only a launch, a recall and an arrival at
   * an occupied asteroid move units.
   */
  readonly asteroidChange: AsteroidUnitsChange | null
  readonly cargo: ReadonlyMap<string, Quantity>
}

export type MiningLaunchRefusal =
  | { readonly code: 'no_available_mining_rig' }
  | { readonly code: 'asteroid_not_found' }
  | { readonly code: 'scan_required' }
  | { readonly code: 'asteroid_exhausted' }
  /** Another rig of the station flies there or mines there (ADR-0017). */
  | { readonly code: 'asteroid_has_rig' }
  /** Over capacity (ADR-0007, section 8). */
  | { readonly code: 'storage_full' }
  /** The power cannot carry the dock with the new rig away (ADR-0007, section 10). */
  | { readonly code: 'insufficient_power' }

export type MiningLaunchResult =
  | { readonly ok: true; readonly transition: MiningTransition }
  | { readonly ok: false; readonly refusal: MiningLaunchRefusal }

export interface MiningLaunchTarget {
  readonly id: string
  readonly templateId: string
  /** `null` when the config no longer has the template. */
  readonly yieldMultiplier: number | null
  readonly position: Point
  /** Units that no operation holds. */
  readonly remainingUnits: number
  readonly isDepleted: boolean
}

export interface MiningLaunchInput {
  readonly id: string
  readonly at: number
  readonly rig: MiningRig
  /** 0 without docks. */
  readonly rigSlots: number
  /** Not read without a rig slot. */
  readonly docksRateMultiplier: number
  readonly activeOperations: number
  readonly stationPosition: Point
  readonly asteroid: MiningLaunchTarget | null
  /** `null` without a scan, which refuses the launch. */
  readonly estimatedAsteroidRemainingUnits: number | null
  /** From `hasRigAtAsteroid`. */
  readonly stationRigAtAsteroid: boolean
  readonly stationOverCapacity: boolean
  /** From `isLaunchUnderpowered`. */
  readonly launchUnderpowered: boolean
}

type MiningRecallRefusal = { readonly code: 'operation_not_recallable' }

type MiningRecallResult =
  | { readonly ok: true; readonly transition: MiningTransition }
  | { readonly ok: false; readonly refusal: MiningRecallRefusal }

const NO_CARGO: ReadonlyMap<string, Quantity> = new Map()

export function miningTravelMs(route: MiningRoute): number {
  return travelDurationMs(
    distanceUnits(route.stationPosition, route.asteroidPosition),
    route.rig.moveSpeedUnitsPerMin,
  )
}

function assertPhase(operation: MiningOperation, phase: MiningPhase, transition: string): void {
  assertMiningOperation(operation)
  if (operation.completedAt !== null || operation.phase !== phase) {
    throw new DomainError(
      'invalid_mining_operation',
      `mining operation ${operation.id}: ${transition} needs an active operation in phase ${phase}, got ${operation.completedAt === null ? operation.phase : 'a completed one'}`,
    )
  }
}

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

function release(units: number, asteroidRemainingUnits: number): AsteroidUnitsChange | null {
  return units > 0
    ? { kind: 'release', units, remainingUnits: asteroidRemainingUnits + units }
    : null
}

/**
 * Launches a rig and fixes its haul: it reserves `min(rig cargo, units left)`, which leave the
 * asteroid at once. The mining rate sets how long the rig mines, not how much. The asteroid is
 * checked before the storage and the power, so a launch that could never give a haul is refused for
 * that reason.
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
  if (input.stationRigAtAsteroid) {
    return { ok: false, refusal: { code: 'asteroid_has_rig' } }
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

interface MiningArrivalInput {
  /** From `findsAsteroidOccupied`. */
  readonly occupied: boolean
  /** Only read when the asteroid is occupied. */
  readonly asteroidRemainingUnits: number
}

/**
 * Ends the outbound flight. The rig mines its own reservation, or gives it back and turns home when
 * another rig is mining the asteroid.
 */
export function arriveAtAsteroid(
  operation: MiningOperation,
  at: number,
  { occupied, asteroidRemainingUnits }: MiningArrivalInput,
): MiningTransition {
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
  if (occupied) {
    return transition(
      flyingHome(operation, at, operation.travelMs, operation.quantity, 'destination_occupied'),
      {
        journal: [journalEntry('occupied_destination')],
        asteroidChange: release(
          operation.quantityTarget - operation.quantity,
          asteroidRemainingUnits,
        ),
      },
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

/** Ends the mining phase. */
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

/** Ends the flight home and splits the cargo by the asteroid's composition. */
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

export function miningRecallRefusal(operation: MiningOperation): MiningRecallRefusal | null {
  return operation.phase === 'returning' ? { code: 'operation_not_recallable' } : null
}

interface MiningRecallInput {
  /** The instant to which the station was settled. */
  readonly at: number
  readonly asteroidRemainingUnits: number
  /** Within this time after the launch, a recalled rig is home at once. */
  readonly instantRecallWindowMs: number
}

/**
 * Turns a rig home and gives the units it has not mined back to the asteroid. A rig that was mining
 * keeps what it mined. One that was flying out flies back as long as it has flown, or is home at
 * once within `instantRecallWindowMs`.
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
