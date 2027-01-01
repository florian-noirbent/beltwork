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

/** See ADR-0012, section 2. */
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

export type RecordStationNetWorthDeps<TTx> = {
  readonly netWorths: StationNetWorths<TTx>
  readonly netWorthValuation: NetWorthValuation
}

/**
 * Stores the net worth of a state that the caller just saved, so it reads no row (ADR-0012, section
 * 4).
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

const NET_WORTH_RECOUNT_BATCH_SIZE = 500

type RecountStationNetWorthsDeps<TTx> = {
  readonly recount: StationNetWorthRecount<TTx>
  readonly netWorths: StationNetWorths<TTx>
  readonly netWorthValuation: NetWorthValuation
  readonly batchSize?: number
}

export type StationNetWorthRecountReport = {
  /** Whether their row existed or not. */
  readonly counted: number
}

/**
 * Counts every stored net worth again from the stored rows, one batch of stations per transaction
 * (ADR-0012, section 6). A change of `base_value_credits` or of a building cost changes the value
 * of every station, and one of `score_per_point` that of every reputation. It settles nothing.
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
      await deps.recount.recountReputations(tx, locked.stationIds)
      return { lastStationId: locked.lastStationId, counted: stored.length }
    })
    after = batch.lastStationId
    counted += batch.counted
  } while (after !== null)
  return { counted }
}

export function describeStationNetWorthRecountReport(report: StationNetWorthRecountReport): string {
  return `Net worth: counted ${String(report.counted)} station${report.counted === 1 ? '' : 's'}.`
}
