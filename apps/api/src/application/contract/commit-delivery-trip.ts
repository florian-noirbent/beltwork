import type { TradeTripCommitResponse } from '@beltwork/contracts'
import {
  commitDeliveryTrip,
  deliveryTripStationRefusal,
  type DeliveryLine,
  type DeliveryTrip,
  type DeliveryTripQuote,
  type StationState,
  type TripLine,
} from '@beltwork/domain'
import { ApiError } from '../../errors/api-error.js'
import {
  settleStationOfPlayerIdempotently,
  type IdempotentRequest,
  type IdempotentSettleDeps,
} from '../idempotent-command.js'
import type { ContractRepository } from '../ports/contract-repository.js'
import type { Ledger } from '../ports/ledger.js'
import type { StationCommand, StationCommandPreparation } from '../settle-station.js'
import { toDeliveryTripResponse } from '../trade/trade-responses.js'
import { deliveryTripRules, type DeliveryConfig } from './delivery-config.js'
import { ContractError, deliveryStationRefusalError } from './delivery-errors.js'
import { deliveryTripCommittedJournalRecord } from './delivery-journal.js'
import {
  quoteDeliveryFor,
  readDeliveryTarget,
  requireDeliveryLines,
  type DeliveryTarget,
} from './delivery-target.js'

/** What `commitDeliveryTripForPlayer` needs beside the settle ports and the key store. */
export type CommitDeliveryTripDeps<TTx> = IdempotentSettleDeps<TTx> & {
  readonly contractRepository: ContractRepository<TTx>
  readonly ledger: Pick<Ledger<TTx>, 'findPlayerAccounts'>
  readonly config: DeliveryConfig
  /** Gives the id of a new trip, a UUID. */
  readonly newTripId: () => string
}

/** A delivery commit request. */
export type CommitDeliveryTripInput = {
  readonly playerId: string
  /** The instant of the commit, the clock time read once for the request. */
  readonly effectiveAt: number
  /** The lines of the request: delivery lines only, each contract at most once. */
  readonly lines: readonly TripLine[]
  readonly idempotency: IdempotentRequest<TradeTripCommitResponse> | null
}

/**
 * `POST /v1/trade/trips` with the destination `cycler`: commits a delivery trip to the week's
 * Aldrin Cycler, in one transaction, in the order of ADR-0011, section 11 and the lock order of
 * ADR-0003:
 *
 * 1. refuses a request with a sale or a purchase line (`trip_mixed_destination`) before anything
 *    is read;
 * 2. locks the player's station and settles it to the clock time (the settle sequence, with the
 *    idempotency key checked under the station lock, `settleStationOfPlayerIdempotently`). The
 *    commit time is the settle instant;
 * 3. reads, without a lock, the contracts named and their week (`readDeliveryTarget`): a contract's
 *    week and resource never change;
 * 4. checks the settled station (`deliveryTripStationRefusal`): the Trade Dock gate, a free
 *    freighter, the cargo and the inventory; then computes the meeting with the cycler from the
 *    week's stored path and quotes the trip on the progress read so far, which refuses a trip that
 *    comes too late (`cycler_out_of_reach`) before any shared row is locked. The progress only
 *    rises and the next week only appears, so any refusal of this early quote stands;
 * 5. takes the cycler lock of the week (`ContractRepository.lockWeek`), reads the contracts' progress
 *    and the next week again, in statements that start after the lock was granted, and quotes the
 *    trip on them (`quoteDeliveryTrip`): the week must be open at the commit time and have no
 *    successor (`contract_closed`), and every line must fit in what its contract can still take
 *    (`contract_demand_limit`);
 * 6. adds the trip to the station (`commitDeliveryTrip`), and the settle saves it: the goods leave
 *    the inventory, the trip and its lines are inserted with the meeting point and the times, and
 *    the ledger transaction of the commit, one `contract_reward` per line from the contract account
 *    of the contract's issuer to transit, is posted (`StationRepository.save`, which locks those
 *    accounts in ascending id); the wake row moves to the meeting when that is the station's wake
 *    instant;
 * 7. then, still under both locks, writes each contract's progress and, when the delivery reaches
 *    the demand, its `filled_at` (the commit time), adds the units to the player's contribution
 *    with the commit time as its `reached_at`, and writes the journal row of the commit.
 *
 * A refusal at any step throws, and the transaction rolls back with the settle: no row changes, and
 * the key is not stored. The progress counts the delivery at commit, so the next quote or commit by
 * anyone sees it long before the freighter meets the cycler, and the demand is never oversubscribed.
 * No hub row is read or locked, so a delivery and a trade at a hub never wait for each other. A
 * request repeated with the same key answers with the stored response of the first, and commits
 * nothing.
 *
 * @param deps Ports and config.
 * @param input Player, instant, lines and idempotency key.
 * @returns The trip as committed and the balances after the commit.
 * @throws ContractError `trip_mixed_destination`, `station_not_found`, `wallet_not_found` (a player
 *   created before the ledger), `contract_not_found`, a refusal of the station (`contract_locked`,
 *   `no_free_freighter`, `cargo_capacity_exceeded`, `insufficient_inventory`) or `contract_closed`;
 *   ApiError `invalid_payload` for two contracts of one resource, and `cycler_out_of_reach` or
 *   `contract_demand_limit` with their details; `IdempotencyKeyReusedError`.
 */
export async function commitDeliveryTripForPlayer<TTx>(
  deps: CommitDeliveryTripDeps<TTx>,
  input: CommitDeliveryTripInput,
): Promise<TradeTripCommitResponse> {
  const lines = requireDeliveryLines(input.lines)
  const holder = commitHolder()

  const response = await settleStationOfPlayerIdempotently(
    deps,
    {
      playerId: input.playerId,
      effectiveAt: input.effectiveAt,
      trigger: 'command',
      prepareCommand: prepareDeliveryCommit(deps, lines, holder),
      idempotency: input.idempotency,
    },
    async (tx, settled) => {
      const { trip, quote } = holder.committed()
      for (const line of quote.lines) {
        await deps.contractRepository.recordDelivery(tx, {
          contractId: line.contractId,
          committedBefore: line.committedBefore,
          committedAfter: line.committedAfter,
          filledAt: line.fills ? trip.launchedAt : null,
        })
        await deps.contractRepository.addContribution(tx, {
          contractId: line.contractId,
          playerId: settled.state.playerId,
          units: line.quantity,
          reachedAt: trip.launchedAt,
        })
      }
      await deps.journal.append(tx, settled.state, [
        deliveryTripCommittedJournalRecord(trip, deps.catalog),
      ])
      return {
        trip: toDeliveryTripResponse(trip),
        wallet: {
          balance_credits: settled.state.walletCredits,
          in_transit_credits: settled.state.transitCredits,
        },
      }
    },
  )
  if (response === null) {
    throw new ContractError('station_not_found')
  }
  return response
}

/** The trip a command committed and the quote it was counted with, kept for the writes after the settle. */
type Commit = { readonly trip: DeliveryTrip; readonly quote: DeliveryTripQuote }

function commitHolder() {
  let held: Commit | null = null
  return {
    commit: (commit: Commit) => {
      held = commit
    },
    committed: (): Commit => {
      if (held === null) {
        throw new Error('the delivery commit has not run')
      }
      return held
    },
  }
}

/**
 * Steps 3 to 5 of the commit, in the settle's transaction: the contracts, the checks of the
 * station, the meeting, then the cycler lock and the progress. It writes nothing; the command it
 * returns decides, and throws the first refusal. A refusal found here is returned as a command that
 * throws it, so the settle counts it as rejected.
 */
function prepareDeliveryCommit<TTx>(
  deps: CommitDeliveryTripDeps<TTx>,
  lines: readonly DeliveryLine[],
  holder: ReturnType<typeof commitHolder>,
): StationCommandPreparation<TTx> {
  const rules = deliveryTripRules(deps.config)
  const repository = deps.contractRepository

  const decide = async (tx: TTx, settled: StationState): Promise<StationCommand> => {
    if ((await deps.ledger.findPlayerAccounts(tx, settled.playerId)) === null) {
      throw new ContractError('wallet_not_found')
    }
    const departAt = settled.lastSimulatedAt
    const target = await readDeliveryTarget(repository, tx, lines)
    const stationRefusal = deliveryTripStationRefusal(settled, target.cargo, rules)
    if (stationRefusal !== null) {
      throw deliveryStationRefusalError(stationRefusal)
    }
    quoteDeliveryFor(
      target,
      await repository.hasWeekAfter(tx, target.week.opensAt),
      lines,
      settled.position,
      deps.config,
      departAt,
    )

    if (!(await repository.lockWeek(tx, target.week.id))) {
      throw new Error(`contract week ${target.week.id} of a stored contract has no row`)
    }
    const locked: DeliveryTarget = {
      ...target,
      contracts: await repository.findContracts(
        tx,
        lines.map((line) => line.contractId),
      ),
    }
    const quote = quoteDeliveryFor(
      locked,
      await repository.hasWeekAfter(tx, target.week.opensAt),
      lines,
      settled.position,
      deps.config,
      departAt,
    )

    return (station, at) => {
      const result = commitDeliveryTrip(
        station,
        at,
        { id: deps.newTripId(), contractWeekId: target.week.id, quote },
        rules,
      )
      if (!result.ok) {
        throw deliveryStationRefusalError(result.refusal)
      }
      holder.commit({ trip: result.trip, quote })
      return result.state
    }
  }

  return async (tx, settled) => {
    try {
      return await decide(tx, settled)
    } catch (error) {
      if (error instanceof ApiError) {
        return refuse(error)
      }
      throw error
    }
  }
}

/** A command that refuses: the settle records it as rejected and rolls back. */
function refuse(error: Error): StationCommand {
  return () => {
    throw error
  }
}
