import {
  nextChangeAt,
  nextWakeAt,
  removeUnrunnableFactoryJobs,
  runStartPass,
  simulateStation,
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
import type { StationJournal } from './ports/station-journal.js'
import type { StationRepository } from './ports/station-repository.js'
import type { StationTransactions } from './ports/station-transactions.js'
import type { StationWakeSchedule } from './ports/station-wake-schedule.js'
import { toStationJournalRecord } from './station-journal-records.js'

/**
 * Step 4 of the settle sequence: a command applied to the settled station. It is a pure function
 * of the settled state and of the settle instant, and returns the new state; it never changes the
 * state it receives and leaves `lastSimulatedAt` as it is. It rejects the command by throwing, a
 * typed error with a stable code, and the transaction then rolls back with the settle.
 *
 * A command does not run the factory start pass itself: the settle runs it after every command
 * (ADR-0006, section 6), so a command may leave a new job `pending`.
 */
export type StationCommand = (settled: StationState, at: number) => StationState

/**
 * Step 4 for a command that needs rows outside the station aggregate to decide: a mining launch
 * reads and locks its asteroid, and a recall the asteroid of its operation (ADR-0010). It runs
 * after step 3, in the settle's transaction, so it sees the settled station and may lock rows
 * that come after the station in the lock order of ADR-0003, section 5. It only reads: it returns
 * the pure command that decides, and writes nothing itself. Rows outside the aggregate that the
 * command's decision changes are written by the caller after the settle (the `andThen` of
 * `settleStationOfPlayer`). An error it throws fails the settle; a refusal belongs in the command.
 *
 * @param tx Transaction of the settle, holding the station lock.
 * @param settled The station, simulated to the settle instant.
 * @returns The command to apply to `settled`.
 */
export type StationCommandPreparation<TTx> = (
  tx: TTx,
  settled: StationState,
) => Promise<StationCommand>

/**
 * What started a settle, a label of `beltwork_station_settle_duration_seconds`: `read` for
 * `GET /v1/station` and `GET /v1/wallet`, `command` for a station, mining or scan command, `event` for
 * an event handler.
 */
export type SettleTrigger = 'read' | 'command' | 'event'

/**
 * How a settle ended, a label of `beltwork_station_settle_duration_seconds`: `settled` when it
 * saved, `rejected` when its command threw, `missing` when the station does not exist, and
 * `failed` when anything else threw (the load, the simulation or a write).
 */
export type SettleResult = 'settled' | 'rejected' | 'missing' | 'failed'

/** One settle, for the metrics. */
export type SettleObservation = {
  readonly trigger: SettleTrigger
  readonly result: SettleResult
  /** Time from the request of the station lock to the end of step 5, or to the throw. */
  readonly seconds: number
}

/**
 * The ports and settings the settle sequence runs on. `TTx` is the adapters' transaction. The
 * net worth store and valuation (`netWorths`, `netWorthValuation`) count the stored net worth of
 * the station at the end of step 5 (ADR-0012, section 4).
 */
export type SettleStationDeps<TTx> = RecordStationNetWorthDeps<TTx> & {
  readonly transactions: StationTransactions<TTx>
  readonly stations: StationRepository<TTx>
  readonly journal: StationJournal<TTx>
  readonly wakeSchedule: StationWakeSchedule<TTx>
  /**
   * The game config that the simulation reads, built once at boot (`stationRulesFromCatalog`). The
   * settle also removes with it the factory jobs that the config no longer runs.
   */
  readonly stationRules: StationRules
  /** Game catalog, for the text of journal entries. */
  readonly catalog: GameCatalog
  /** Records the duration of each settle, whatever its result. */
  readonly observeSettle: (observation: SettleObservation) => void
}

/**
 * One settle of one station. `TTx` is the adapters' transaction, which a command preparation
 * receives; a request without one leaves it out.
 */
export type SettleStationRequest<TTx = never> = {
  readonly stationId: string
  /**
   * The instant the settle is for (ADR-0003, section 2), in whole milliseconds since the Unix
   * epoch: the clock time read once for a request, the event's `due_at` for a handler.
   */
  readonly effectiveAt: number
  readonly trigger: SettleTrigger
  /** The command of step 4, or none for a read or a wake. */
  readonly command?: StationCommand
  /**
   * The command of step 4 when it needs to read rows outside the aggregate first. A request has a
   * `command` or a `prepareCommand`, not both.
   */
  readonly prepareCommand?: StationCommandPreparation<TTx>
}

/** The outcome of a settle, as saved. */
export type SettledStation = {
  /**
   * The station as saved: simulated to the settle instant and changed by the command. Its
   * `lastSimulatedAt` is the settle instant, `max(lastSimulatedAt as loaded, effectiveAt)`.
   */
  readonly state: StationState
  /**
   * The journal entries of steps 3 and 4 that were written, in the order they were applied: those
   * of the simulation, then those of the start pass after the command.
   */
  readonly journal: readonly StationJournalEntry[]
  /**
   * The instant at which the saved state changes next (`nextChangeAt`), or `null` when nothing
   * will change without a command. The station snapshot sends it as `next_change_at`.
   */
  readonly nextChangeAt: number | null
  /**
   * The instant the wake row is now due at (`nextWakeAt`), or `null` when the station has none.
   * It is never before `nextChangeAt`, and later when the changes before it are seen by no one
   * outside the station (ADR-0003, section 3).
   */
  readonly wakeAt: number | null
}

/**
 * Carries an error thrown by the command up to `settleStation`, which records the settle as
 * `rejected` and throws the original error again. It never leaves this module.
 */
class CommandRejection extends Error {
  constructor(readonly rejection: unknown) {
    super('station command rejected')
  }
}

/**
 * The five steps of the settle sequence (ADR-0003, section 1), in a transaction that the caller
 * opened:
 *
 * 1. locks the station with `transactions.lockStation`;
 * 2. loads it with `stations.load`;
 * 3. removes every factory job that the config no longer runs (`removeUnrunnableFactoryJobs`,
 *    ADR-0006, Known gaps), then simulates the station in the domain from its `lastSimulatedAt` to
 *    the settle instant, `max(lastSimulatedAt, effectiveAt)`, so a station never moves back in
 *    time;
 * 4. applies the command, if any, at the settle instant, after its preparation read what it needs
 *    (`prepareCommand`), then the factory start pass (`runStartPass`, ADR-0006, section 6), so a
 *    job the command placed starts or is blocked, and a blocked job that the command let start
 *    starts;
 * 5. saves the difference with `stations.save` between the state as loaded and the new one, so
 *    the rows of a removed job are deleted, appends the journal entries of steps 3 and 4, and keeps
 *    the station's one wake row due at `nextWakeAt` of the new state, or deletes it, and last
 *    stores the station's net worth counted from the new state (`recordStationNetWorth`, ADR-0012,
 *    section 4), so every settle and every command keeps the leaderboard's row of the station
 *    current. The one other writer of that row, the recount of the world bootstrap, holds it at
 *    most for one batch of its own (ADR-0012, section 6).
 *
 * Between the load and the save, nothing writes: only pure code and the reads of a command
 * preparation run, which is what the repository's `save` relies on. The caller may write rows
 * outside the aggregate after this function returns, in the same transaction; a mining command
 * writes its asteroid, for example. Such a write must not change anything `nextWakeAt` reads,
 * since the wake row would then be due at the wrong instant: since roadmap item `P5-09` the
 * mining operations are part of the aggregate, so no caller writes them directly. Nor may it change
 * what the station holds, which the stored net worth would then miss: every holding is a row of
 * the aggregate, so no caller writes one directly.
 *
 * A command that throws rejects the settle: nothing is written here, and the error is thrown
 * again so that the caller's transaction rolls back. Every call is recorded with
 * `observeSettle`.
 *
 * @param deps Ports and settings.
 * @param tx Transaction of the caller. An event handler passes the processor's transaction, which
 *   holds the station lock already.
 * @param request Station, effective time, trigger and command.
 * @returns The settled station, or `null` when there is no such station.
 * @throws What the command throws, and any error of the ports or of the domain.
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
  const simulation = simulateStation(runnable, loaded.lastSimulatedAt, settleAt, deps.stationRules)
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

/**
 * Step 4: the command, then the start pass at the settle instant. Returns the state and the
 * journal entries of the start pass: a `factory_blocked` entry for each job it blocked, such as a
 * job the command placed without its inputs.
 */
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
    // A command acts at the settle instant and never moves the station in time. This is a bug of
    // the command, not a rejection.
    throw new Error(`a station command moved lastSimulatedAt from ${at} to ${next.lastSimulatedAt}`)
  }
  return runStartPass(next, rules)
}

/**
 * The settle sequence for a player's station, in a transaction of its own: it finds the
 * player's station, runs {@link settleStation}, then `andThen` in the same transaction, while the
 * station lock is still held, and commits. The rows outside the aggregate that `andThen` writes
 * (the asteroid that a mining launch reserves on) therefore commit or roll back together with the
 * settle, and so does the read of a snapshot.
 *
 * The station of a player never changes, so it is found before the lock without one; a station
 * deleted in between is reported like a missing one.
 *
 * @param deps Ports and settings.
 * @param request Player, effective time, trigger and command.
 * @param andThen Work to run after the settle, in its transaction.
 * @returns What `andThen` returned, or `null` when the player has no station.
 * @throws What the command or `andThen` throws, after the transaction rolled back.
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
