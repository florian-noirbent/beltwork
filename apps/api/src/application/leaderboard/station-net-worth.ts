import {
  netWorthCalculator,
  stationNetWorthHoldings,
  type ConstructionCurve,
  type NetWorthValuation,
  type StationState,
} from '@beltwork/domain'
import type { GameCatalog } from '@beltwork/game-config'
import type {
  StationNetWorthRecount,
  StationNetWorthRow,
  StationNetWorths,
} from '../ports/station-net-worths.js'

/**
 * The values of the net worth from the game config (ADR-0012, section 2): the `base_value_credits`
 * of every resource and the cost curve of every building.
 *
 * @param catalog The validated game config.
 * @returns The valuation.
 */
export function netWorthValuationFromCatalog(catalog: GameCatalog): NetWorthValuation {
  return {
    resourceValues: new Map(
      [...catalog.resourcesById.values()].map((resource) => [
        resource.id,
        resource.base_value_credits,
      ]),
    ),
    buildingCurves: new Map<string, ConstructionCurve>(
      [...catalog.buildingsById.values()].map((building) => [building.id, building]),
    ),
  }
}

/** What {@link recordStationNetWorth} runs on. */
export type RecordStationNetWorthDeps<TTx> = {
  readonly netWorths: StationNetWorths<TTx>
  /** The base values and building costs of the config the process started with. */
  readonly netWorthValuation: NetWorthValuation
}

/**
 * Counts the net worth of a station from its aggregate (`stationNetWorthHoldings`,
 * `netWorthCalculator`) and stores it as the station's row of the board (ADR-0012, section 4). The
 * settle calls it at the end of step 5 with the state it saved, and the creation of a station with
 * the state it created, so it reads no row.
 *
 * @param deps The store and the valuation.
 * @param tx Transaction that saved `state`, holding the station lock.
 * @param state The station as saved.
 * @returns The stored row.
 */
export async function recordStationNetWorth<TTx>(
  deps: RecordStationNetWorthDeps<TTx>,
  tx: TTx,
  state: StationState,
): Promise<StationNetWorthRow> {
  const row: StationNetWorthRow = {
    stationId: state.id,
    playerId: state.playerId,
    netWorth: netWorthCalculator(deps.netWorthValuation)(stationNetWorthHoldings(state)),
    updatedAt: state.lastSimulatedAt,
  }
  await deps.netWorths.save(tx, [row])
  return row
}

/** Stations per transaction of {@link recountStationNetWorths}. */
export const NET_WORTH_RECOUNT_BATCH_SIZE = 500

/** What {@link recountStationNetWorths} runs on. */
export type RecountStationNetWorthsDeps<TTx> = {
  readonly recount: StationNetWorthRecount<TTx>
  readonly netWorths: StationNetWorths<TTx>
  /** The base values and building costs of the config to count with. */
  readonly netWorthValuation: NetWorthValuation
  /** Stations per transaction, at least 1. Defaults to {@link NET_WORTH_RECOUNT_BATCH_SIZE}. */
  readonly batchSize?: number
}

/** Outcome of {@link recountStationNetWorths}. */
export type StationNetWorthRecountReport = {
  /** Stations whose row the run counted, created or not. */
  readonly counted: number
}

/**
 * Counts the stored net worth of every station again from its stored rows, the net worth step of
 * the world bootstrap (ADR-0012, section 6). A change of `base_value_credits` or of a building cost
 * changes the value of every station, and a station that the previous release created or changed
 * has no row or an old one; after the run every station has a row counted at the config given.
 *
 * It settles nothing: each station counts as its last settle saved it, as a settle would count it
 * at that instant. It works in batches of stations in ascending id, one transaction each, which
 * creates the missing rows, locks the batch's rows, reads the holdings of its stations and stores
 * the new values (`StationNetWorthRecount` explains why a settle that runs at the same time loses
 * nothing). Running it twice with the same config changes nothing.
 *
 * @param deps The recount port, the store and the valuation.
 * @returns How many stations it counted.
 */
export async function recountStationNetWorths<TTx>(
  deps: RecountStationNetWorthsDeps<TTx>,
): Promise<StationNetWorthRecountReport> {
  const netWorth = netWorthCalculator(deps.netWorthValuation)
  const batchSize = deps.batchSize ?? NET_WORTH_RECOUNT_BATCH_SIZE
  let after: string | null = null
  let counted = 0
  do {
    const batch = await deps.recount.run(async (tx) => {
      const locked = await deps.recount.lockNextBatch(tx, after, batchSize)
      if (locked.stationIds.length === 0) {
        return { lastStationId: locked.lastStationId, counted: 0 }
      }
      const stored = await deps.recount.readHoldings(tx, locked.stationIds)
      await deps.netWorths.save(
        tx,
        stored.map((station) => ({
          stationId: station.stationId,
          playerId: station.playerId,
          netWorth: netWorth(station.holdings),
          updatedAt: station.lastSimulatedAt,
        })),
      )
      return { lastStationId: locked.lastStationId, counted: stored.length }
    })
    after = batch.lastStationId
    counted += batch.counted
  } while (after !== null)
  return { counted }
}

/**
 * Summary of a recount for command-line output.
 *
 * @param report Outcome of {@link recountStationNetWorths}.
 * @returns One line.
 */
export function describeStationNetWorthRecountReport(report: StationNetWorthRecountReport): string {
  return `Net worth: counted ${String(report.counted)} station${report.counted === 1 ? '' : 's'}.`
}
