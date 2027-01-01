import type { TradeTripCommitResponse } from '@beltwork/contracts'
import {
  commitDeliveryTrip,
  deliveryTripStationRefusal,
  type DeliveryLine,
  type DeliveryTrip,
  type DeliveryTripQuote,
  type StationState,
  type TripLine,
  stationPositionAt,
} from '@beltwork/domain'
import { ApiError } from '../../errors/api-error.js'
import {
  settleStationOfPlayerIdempotently,
  type IdempotentRequest,
  type IdempotentSettleDeps,
} from '../idempotent-command.js'
import type { ContractRepository } from '../ports/contract-repository.js'
import type { Ledger } from '../ports/ledger.js'
import type { PlayerReputations } from '../ports/player-reputations.js'
import type { StationCommand, StationCommandPreparation } from '../settle-station.js'
import { toDeliveryTripResponse } from '../trade/trade-responses.js'
import { operatorOfHub } from './contract-rules.js'
import { deliveryTripRules, type DeliveryConfig } from './delivery-config.js'
import { ContractError, deliveryStationRefusalError } from './delivery-errors.js'
import { deliveryTripCommittedJournalRecord } from './delivery-journal.js'
import {
  quoteDeliveryFor,
  readDeliveryTarget,
  requireDeliveryLines,
  type DeliveryTarget,
} from './delivery-target.js'

type CommitDeliveryTripDeps<TTx> = IdempotentSettleDeps<TTx> & {
  readonly contractRepository: ContractRepository<TTx>
  readonly playerReputations: PlayerReputations<TTx>
  readonly ledger: Pick<Ledger<TTx>, 'findPlayerAccounts'>
  readonly config: DeliveryConfig
  readonly newTripId: () => string
}

type CommitDeliveryTripInput = {
  readonly playerId: string
  readonly effectiveAt: number
  readonly lines: readonly TripLine[]
  readonly idempotency: IdempotentRequest<TradeTripCommitResponse> | null
}

/**
 * Commits a delivery trip in one transaction, in the order of ADR-0011, section 11.
 *
 * An early quote, before the cycler lock, refuses most bad requests without locking a shared row.
 * Its refusals stand, since progress only rises. The quote under the lock decides. The progress
 * counts the delivery at the commit, so the demand is never oversubscribed.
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
      const { trip, quote, hubIds } = holder.committed()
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
        await deps.playerReputations.add(
          tx,
          operatorOfHub(deps.config.weeks, hubIds.get(line.contractId)!),
          [{ playerId: settled.state.playerId, points: line.rewardCredits }],
        )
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

type Commit = {
  readonly trip: DeliveryTrip
  readonly quote: DeliveryTripQuote
  /** The issuing hubs, by contract id. */
  readonly hubIds: ReadonlyMap<string, string>
}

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
 * The checks of the settled station, then the cycler lock and the quote under it. It writes
 * nothing. A refusal is returned as a command that throws it, so the settle counts it as rejected.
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
    const departing = {
      position: stationPositionAt(settled, departAt),
      vipUntil: settled.vipUntil,
    }
    const target = await readDeliveryTarget(repository, tx, lines)
    const stationRefusal = deliveryTripStationRefusal(settled, target.cargo, rules)
    if (stationRefusal !== null) {
      throw deliveryStationRefusalError(stationRefusal)
    }
    quoteDeliveryFor(
      target,
      await repository.hasWeekAfter(tx, target.week.opensAt),
      lines,
      departing,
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
      departing,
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
      holder.commit({
        trip: result.trip,
        quote,
        hubIds: new Map([...locked.contracts.values()].map(({ id, hubId }) => [id, hubId])),
      })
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

/** The settle records it as rejected and rolls back. */
function refuse(error: Error): StationCommand {
  return () => {
    throw error
  }
}
