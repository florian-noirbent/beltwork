import type { TradeTripCommitResponse } from '@beltwork/contracts'
import {
  commitTradeTrip,
  launchedCraft,
  quoteTrip,
  saleCommissionRate,
  stationTradeDockLevel,
  stationPositionAt,
  tradeTripLegMs,
  tradeTripStationRefusal,
  type StationState,
  type TradeLine,
  type HubTradeTrip,
  type TradeTripRules,
  type TripLine,
  type TripQuote,
} from '@beltwork/domain'
import {
  settleStationOfPlayerIdempotently,
  type IdempotentRequest,
  type IdempotentSettleDeps,
} from '../idempotent-command.js'
import { hubStateOf, type HubConfig } from '../hub/hub-commodities.js'
import type { HubRepository } from '../ports/hub-repository.js'
import type { Ledger } from '../ports/ledger.js'
import type { StationCommand, StationCommandPreparation } from '../settle-station.js'
import { requireConfiguredHub, type TradeConfig } from './trade-config.js'
import {
  commitRefusalError,
  hubRefusalError,
  requireTradeLines,
  TradeError,
} from './trade-errors.js'
import { tradeTripCommittedJournalRecord } from './trade-journal.js'
import { toTradeTripResponse } from './trade-responses.js'

type CommitTradeTripDeps<TTx> = IdempotentSettleDeps<TTx> & {
  readonly hubRepository: HubRepository<TTx>
  readonly ledger: Pick<Ledger<TTx>, 'findPlayerAccounts'>
  readonly config: TradeConfig
  readonly newTripId: () => string
  /** Called after the transaction committed, never for a refused trip or a replayed key. */
  readonly observeCommittedTrip: (trip: HubTradeTrip) => void
}

type CommitTradeTripInput = {
  readonly playerId: string
  readonly effectiveAt: number
  readonly hubId: string
  /** Each commodity at most once. */
  readonly lines: readonly TripLine[]
  readonly idempotency: IdempotentRequest<TradeTripCommitResponse> | null
}

/**
 * Commits a trip to a hub in one transaction, in the order of ADR-0009, section 8. The stock moves
 * at the commit, so the next trade at this hub is priced on it long before the freighter arrives.
 */
export async function commitTradeTripForPlayer<TTx>(
  deps: CommitTradeTripDeps<TTx>,
  input: CommitTradeTripInput,
): Promise<TradeTripCommitResponse> {
  const lines = requireTradeLines(input.lines)
  const hub = requireConfiguredHub(deps.config, input.hubId)
  const holder = commitHolder()

  const response = await settleStationOfPlayerIdempotently(
    deps,
    {
      playerId: input.playerId,
      effectiveAt: input.effectiveAt,
      trigger: 'command',
      prepareCommand: prepareTripCommit(deps, hub, lines, holder),
      idempotency: input.idempotency,
    },
    async (tx, settled) => {
      const { trip, quote } = holder.committed()
      await writeHubTrades(deps.hubRepository, tx, hub.id, quote, new Date(trip.launchedAt))
      await deps.journal.append(tx, settled.state, [
        tradeTripCommittedJournalRecord(trip, deps.catalog),
      ])
      return {
        trip: toTradeTripResponse(trip),
        wallet: {
          balance_credits: settled.state.walletCredits,
          in_transit_credits: settled.state.transitCredits,
        },
      }
    },
  )
  if (response === null) {
    throw new TradeError('station_not_found')
  }
  const committed = holder.committedIfAny()
  if (committed !== null) {
    deps.observeCommittedTrip(committed.trip)
  }
  return response
}

/** Kept for the writes after the settle. */
type Commit = { readonly trip: HubTradeTrip; readonly quote: TripQuote }

function commitHolder() {
  let held: Commit | null = null
  return {
    commit: (commit: Commit) => {
      held = commit
    },
    committed: (): Commit => {
      if (held === null) {
        throw new Error('the trip commit has not run')
      }
      return held
    },
    committedIfAny: (): Commit | null => held,
  }
}

/**
 * The checks of the station, then the hub lock, the stocks and the prices. It writes nothing. A
 * refusal is returned as a command that throws it.
 */
function prepareTripCommit<TTx>(
  deps: CommitTradeTripDeps<TTx>,
  hub: HubConfig,
  lines: readonly TradeLine[],
  holder: ReturnType<typeof commitHolder>,
): StationCommandPreparation<TTx> {
  const rules: TradeTripRules = { tradeDock: deps.config.tradeDock, storage: deps.config.storage }
  return async (tx, settled) => {
    if ((await deps.ledger.findPlayerAccounts(tx, settled.playerId)) === null) {
      return refuse(new TradeError('wallet_not_found'))
    }
    const stationRefusal = tradeTripStationRefusal(settled, lines, rules)
    if (stationRefusal !== null) {
      return refuse(commitRefusalError(stationRefusal))
    }
    if (!(await deps.hubRepository.lockHub(tx, hub.id))) {
      // The hub is configured but the world bootstrap has not created it yet.
      return refuse(new TradeError('hub_not_found'))
    }
    const hubState = hubStateOf(hub, await deps.hubRepository.listCommodities(tx, hub.id))
    const commissionRate = saleCommissionRate(
      rules.tradeDock,
      stationTradeDockLevel(settled, rules.tradeDock),
    )
    const priced = quoteTrip(hubState, lines, commissionRate)
    if (!priced.ok) {
      return refuse(hubRefusalError(priced.refusal, lines))
    }
    const legMs = tradeTripLegMs(
      stationPositionAt(settled, settled.lastSimulatedAt),
      hub,
      launchedCraft(rules.tradeDock.freighter, settled, settled.lastSimulatedAt, deps.config.vip),
    )

    return (station: StationState, at: number) => {
      const result = commitTradeTrip(
        station,
        at,
        { id: deps.newTripId(), hubId: hub.id, legMs, quote: priced.quote },
        rules,
      )
      if (!result.ok) {
        throw commitRefusalError(result.refusal)
      }
      holder.commit({ trip: result.trip, quote: priced.quote })
      return result.state
    }
  }
}

/** The settle records it as rejected and rolls back. */
function refuse(error: Error): StationCommand {
  return () => {
    throw error
  }
}

/** Runs under the hub lock. */
async function writeHubTrades<TTx>(
  hubRepository: HubRepository<TTx>,
  tx: TTx,
  hubId: string,
  quote: TripQuote,
  occurredAt: Date,
): Promise<void> {
  for (const line of quote.lines) {
    await hubRepository.updateStock(tx, hubId, line.resourceId, line.stockAfter)
  }
  await hubRepository.appendTrades(
    tx,
    quote.lines.map((line) => ({
      hubId,
      resourceId: line.resourceId,
      kind: line.side,
      quantity: line.quantity,
      totalCredits: line.totalCredits,
      stockAfter: line.stockAfter,
      spotPriceBefore: null,
      spotPriceAfter: line.spotPriceAfter,
      previousParameters: null,
      occurredAt,
    })),
  )
}
