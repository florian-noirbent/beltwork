import type { TradeTripCommitResponse } from '@beltwork/contracts'
import {
  commitTradeTrip,
  quoteTrip,
  saleCommissionRate,
  stationTradeDockLevel,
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
import type { TradeTripQueries } from '../ports/trade-trips.js'
import { requireConfiguredHub, type TradeConfig } from './trade-config.js'
import {
  commitRefusalError,
  hubRefusalError,
  requireTradeLines,
  TradeError,
} from './trade-errors.js'
import { readTripGuards } from './trade-guards.js'
import { tradeTripCommittedJournalRecord } from './trade-journal.js'
import { toTradeTripResponse } from './trade-responses.js'

/** What `commitTradeTripForPlayer` needs beside the settle ports and the key store. */
export type CommitTradeTripDeps<TTx> = IdempotentSettleDeps<TTx> & {
  readonly hubRepository: HubRepository<TTx>
  readonly ledger: Pick<Ledger<TTx>, 'findPlayerAccounts'>
  /** The station's purchases within the buy window, for the player's buy cap (ADR-0013). */
  readonly tradeTrips: Pick<TradeTripQueries<TTx>, 'purchasedUnitsSince'>
  readonly config: TradeConfig
  /** Gives the id of a new trip, a UUID. */
  readonly newTripId: () => string
  /**
   * Called once for each trip this call committed, after its transaction committed: never for a
   * refused trip or for a replayed idempotency key.
   */
  readonly observeCommittedTrip: (trip: HubTradeTrip) => void
}

/** A trip commit request. */
export type CommitTradeTripInput = {
  readonly playerId: string
  /** The instant of the commit, the clock time read once for the request. */
  readonly effectiveAt: number
  readonly hubId: string
  /**
   * The lines, each with its `limitTotalCredits`, each commodity at most once. A delivery line
   * refuses the trip with `trip_mixed_destination`.
   */
  readonly lines: readonly TripLine[]
  readonly idempotency: IdempotentRequest<TradeTripCommitResponse> | null
}

/**
 * `POST /v1/trade/trips` to a hub: commits a trip to a hub, in one transaction, in the order of
 * ADR-0009, section 8 and the lock order of ADR-0003. A request with a delivery line is refused
 * with `trip_mixed_destination` before anything is read (ADR-0011, section 7). Then it:
 *
 * 1. locks the player's station and settles it to the clock time (the settle sequence, with the
 *    idempotency key checked under the station lock, `settleStationOfPlayerIdempotently`);
 * 2. checks the settled station (`tradeTripStationRefusal`): Trade Dock, free freighter, cargo per
 *    leg, inventory and storage, and reads what the station bought at this hub within the buy
 *    window that ends at the commit (`readTripGuards`, ADR-0013), before the hub is locked: the
 *    trips are station-owned rows, so the station lock already covers them;
 * 3. locks the hub row (`HubRepository.lockHub`);
 * 4. reads the hub's commodity rows, in a statement that starts after the lock was granted, so it
 *    sees the stock the previous holder committed, and prices every line (`quoteTrip`, with the
 *    commission rate of the station's Trade Dock level and its floor, and the market guards): the
 *    commodity must be traded, the line cap, the player's buy cap and the stock limits must hold,
 *    no sale may pay nothing and no line may be worse than its limit;
 * 5. adds the trip to the station (`commitTradeTrip`, which checks the wallet), and the settle
 *    saves it: the goods sold leave the inventory, the trip and its lines are inserted and the
 *    ledger transaction of the commit is posted (`StationRepository.save`), and the wake row moves
 *    to the trip's arrival when that is the station's wake instant (`nextWakeAt`: the arrival is
 *    a change of a term that is not quiet);
 * 6. then, still under both locks, stores each commodity's new stock, appends one `hub_trades` row
 *    per line, dated at the commit, and writes the journal row of the commit.
 *
 * A refusal at any step throws, and the transaction rolls back with the settle: no row changes, and
 * the key is not stored. The price of each line is final at commit (D19): the stock moves now, so
 * the next quote or commit at this hub, by anyone, is priced on it, long before the freighter
 * arrives. A request repeated with the same key answers with the stored response of the first, and
 * commits nothing.
 *
 * @param deps Ports, config and the metrics callback.
 * @param input Player, instant, hub, lines and idempotency key.
 * @returns The trip as committed and the balances after the commit.
 * @throws TradeError `trip_mixed_destination`, `hub_not_found`, `station_not_found`, `wallet_not_found` (a player created
 *   before the ledger), a refusal of the station or of the wallet, or `commodity_not_traded`;
 *   ApiError `trade_size_limit`, `player_buy_limit`, `hub_stock_limit`, `zero_proceeds` or
 *   `price_moved` with their details; `IdempotencyKeyReusedError`.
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
      prepareCommand: prepareTripCommit(deps, hub, lines, input.effectiveAt, holder),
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

/** The trip a command committed and the quote it was priced with, kept for the writes after the settle. */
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
 * Steps 2 to 4 of the commit, in the settle's transaction: the checks of the station, then the hub
 * lock, the hub's stocks and the prices. It writes nothing; the command it returns decides, and
 * throws the first refusal.
 */
function prepareTripCommit<TTx>(
  deps: CommitTradeTripDeps<TTx>,
  hub: HubConfig,
  lines: readonly TradeLine[],
  effectiveAt: number,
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
    const guards = await readTripGuards(deps.tradeTrips, tx, deps.config.guards, {
      stationId: settled.id,
      hubId: hub.id,
      at: effectiveAt,
    })
    if (!(await deps.hubRepository.lockHub(tx, hub.id))) {
      // The hub is configured but the world bootstrap has not created it yet.
      return refuse(new TradeError('hub_not_found'))
    }
    const hubState = hubStateOf(hub, await deps.hubRepository.listCommodities(tx, hub.id))
    const commissionRate = saleCommissionRate(
      rules.tradeDock,
      stationTradeDockLevel(settled, rules.tradeDock),
    )
    const priced = quoteTrip(hubState, lines, commissionRate, guards)
    if (!priced.ok) {
      return refuse(hubRefusalError(priced.refusal, lines))
    }
    const legMs = tradeTripLegMs(settled.position, hub, rules.tradeDock.freighter)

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

/** A command that refuses: the settle records it as rejected and rolls back. */
function refuse(error: Error): StationCommand {
  return () => {
    throw error
  }
}

/** Step 6: the new stock of each commodity and one `hub_trades` row per line, under the hub lock. */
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
