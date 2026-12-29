import {
  arrivalAsteroidIds,
  nextChangeAt,
  nextWakeAt,
  removeUnrunnableFactoryJobs,
  runStartPass,
  simulateStation,
  waitingTripAsteroidIds,
  type StationJournalEntry,
  type StationRules,
  type StationState,
} from '@beltwork/domain'
import type { GameCatalog } from '@beltwork/game-config'
import { startStopwatch } from '../clock.js'
import {
  recordStationNetWorth,
  type RecordStationNetWorthDeps,
} from './leaderboard/station-net-worth.js'
import type { AsteroidLocks } from './ports/asteroid-locks.js'
import type { StationJournal } from './ports/station-journal.js'
import type { StationRepository } from './ports/station-repository.js'
import type { StationTransactions } from './ports/station-transactions.js'
import type { StationWakeSchedule } from './ports/station-wake-schedule.js'
import { toStationJournalRecord } from './station-journal-records.js'

/**
 * A pure function of the settled state (ADR-0003, step 4). It rejects by throwing, which rolls the
 * settle back. It may leave a new job `pending`, since the settle runs the start pass after it.
 */
export type StationCommand = (settled: StationState, at: number) => StationState

/**
 * For a command that needs rows outside the aggregate. It runs in the settle's transaction, may
 * take locks that come after the station's, and only reads. The caller writes those rows after the
 * settle (`andThen` of `settleStationOfPlayer`). An error it throws fails the settle, so a refusal
 * belongs in the returned command.
 */
export type StationCommandPreparation<TTx> = (
  tx: TTx,
  settled: StationState,
) => Promise<StationCommand>

/** A label of `beltwork_station_settle_duration_seconds`. */
type SettleTrigger = 'read' | 'command' | 'event'

/**
 * A label of `beltwork_station_settle_duration_seconds`: `rejected` when the command threw,
 * `failed` when anything else threw.
 */
type SettleResult = 'settled' | 'rejected' | 'missing' | 'failed'

export type SettleObservation = {
  readonly trigger: SettleTrigger
  readonly result: SettleResult
  /** From the request of the station lock to the end. */
  readonly seconds: number
}

/** `TTx` is the adapters' transaction. */
export type SettleStationDeps<TTx> = RecordStationNetWorthDeps<TTx> & {
  readonly transactions: StationTransactions<TTx>
  readonly stations: StationRepository<TTx>
  readonly asteroids: AsteroidLocks<TTx>
  readonly journal: StationJournal<TTx>
  readonly wakeSchedule: StationWakeSchedule<TTx>
  readonly stationRules: StationRules
  readonly catalog: GameCatalog
  readonly observeSettle: (observation: SettleObservation) => void
}

/** `TTx` is the adapters' transaction, which a command preparation receives. */
export type SettleStationRequest<TTx = never> = {
  readonly stationId: string
  /** The clock time read once for a request, or the event's `due_at` (ADR-0003, section 2). */
  readonly effectiveAt: number
  readonly trigger: SettleTrigger
  /** None for a read or a wake. */
  readonly command?: StationCommand
  /** A request has a `command` or a `prepareCommand`, not both. */
  readonly prepareCommand?: StationCommandPreparation<TTx>
  /**
   * The asteroids whose units the command may move, from the loaded state. The settle locks them
   * with those of the waiting trips and of the rigs that arrive, in one order.
   */
  readonly asteroidIds?: (loaded: StationState) => readonly string[]
}

export type SettledStation = {
  /** Its `lastSimulatedAt` is the settle instant. */
  readonly state: StationState
  /** The entries of the simulation, then those of the start pass after the command. */
  readonly journal: readonly StationJournalEntry[]
  /** `null` when nothing will change without a command. */
  readonly nextChangeAt: number | null
  /**
   * Never before `nextChangeAt`. Later when no one outside the station sees the changes before it.
   */
  readonly wakeAt: number | null
}

/** Lets `settleStation` record the settle as `rejected`. It never leaves this module. */
class CommandRejection extends Error {
  constructor(readonly rejection: unknown) {
    super('station command rejected')
  }
}

/**
 * The five steps of the settle sequence (ADR-0003, section 1), in the caller's transaction.
 *
 * Nothing writes between the load and the save, which `save` relies on. The caller may write rows
 * outside the aggregate afterwards, but nothing that `nextWakeAt` or the stored net worth reads. A
 * command that throws writes nothing, and the caller's transaction must roll back.
 */
export async function settleStation<TTx>(
  deps: SettleStationDeps<TTx>,
  tx: TTx,
  request: SettleStationRequest<TTx>,
): Promise<SettledStation | null> {
  const elapsedSeconds = startStopwatch()
  const observe = (result: SettleResult) =>
    deps.observeSettle({ trigger: request.trigger, result, seconds: elapsedSeconds() })

  try {
    const settled = await runSettleSteps(deps, tx, request)
    observe(settled === null ? 'missing' : 'settled')
    return settled
  } catch (error) {
    if (error instanceof CommandRejection) {
      observe('rejected')
      throw error.rejection
    }
    observe('failed')
    throw error
  }
}

async function runSettleSteps<TTx>(
  deps: SettleStationDeps<TTx>,
  tx: TTx,
  request: SettleStationRequest<TTx>,
): Promise<SettledStation | null> {
  if (request.command && request.prepareCommand) {
    throw new Error('a settle request has a command or a command preparation, not both')
  }
  if (!(await deps.transactions.lockStation(tx, request.stationId))) {
    return null
  }
  const loaded = await deps.stations.load(tx, request.stationId)
  if (loaded === null) {
    return null
  }

  const runnable = removeUnrunnableFactoryJobs(loaded, deps.stationRules)
  const settleAt = Math.max(loaded.lastSimulatedAt, request.effectiveAt)
  const asteroidIds = [
    ...arrivalAsteroidIds(runnable, settleAt),
    ...waitingTripAsteroidIds(runnable, settleAt, deps.stationRules),
    ...(request.asteroidIds?.(runnable) ?? []),
  ]
  const asteroids: StationState['asteroids'] =
    asteroidIds.length === 0
      ? new Map()
      : await deps.asteroids.lock(tx, loaded.playerId, asteroidIds)
  const simulation = simulateStation(
    { ...runnable, asteroids },
    loaded.lastSimulatedAt,
    settleAt,
    deps.stationRules,
  )
  const command = request.prepareCommand
    ? await request.prepareCommand(tx, simulation.state)
    : request.command
  const commanded = command
    ? applyCommand(command, simulation.state, settleAt, deps.stationRules)
    : { state: simulation.state, journal: [] }
  const next = commanded.state
  const journal = [...simulation.journal, ...commanded.journal]
  const wakeAt = nextWakeAt(next, deps.stationRules)

  await deps.stations.save(tx, loaded, next)
  await deps.asteroids.save(tx, next.playerId, asteroids, next.asteroids)
  await deps.journal.append(
    tx,
    next,
    journal.map((entry) => toStationJournalRecord(entry, deps.catalog)),
  )
  await deps.wakeSchedule.schedule(tx, next.id, wakeAt)
  await recordStationNetWorth(deps, tx, next)

  return {
    state: next,
    journal,
    nextChangeAt: nextChangeAt(next, deps.stationRules),
    wakeAt,
  }
}

/** The command, then the start pass at the settle instant. */
function applyCommand(
  command: StationCommand,
  settled: StationState,
  at: number,
  rules: StationRules,
): { readonly state: StationState; readonly journal: readonly StationJournalEntry[] } {
  let next: StationState
  try {
    next = command(settled, at)
  } catch (error) {
    throw new CommandRejection(error)
  }
  if (next.lastSimulatedAt !== at) {
    // A command never moves the station in time: a bug, not a rejection.
    throw new Error(`a station command moved lastSimulatedAt from ${at} to ${next.lastSimulatedAt}`)
  }
  return runStartPass(next, rules)
}

/**
 * Settles a player's station in a transaction of its own. `andThen` runs in it while the station
 * lock is still held, so what it writes commits or rolls back with the settle.
 */
export async function settleStationOfPlayer<TTx, T>(
  deps: SettleStationDeps<TTx>,
  request: Omit<SettleStationRequest<TTx>, 'stationId'> & { readonly playerId: string },
  andThen: (tx: TTx, settled: SettledStation) => Promise<T>,
): Promise<T | null> {
  const { playerId, ...settle } = request
  return deps.transactions.run(async (tx) => {
    const stationId = await deps.stations.findStationIdOfPlayer(tx, playerId)
    if (stationId === null) {
      return null
    }
    const settled = await settleStation(deps, tx, { ...settle, stationId })
    return settled === null ? null : andThen(tx, settled)
  })
}
