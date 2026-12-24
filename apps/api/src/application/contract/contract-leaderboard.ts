import {
  CONTRACT_LEADERBOARD_PAGE_SIZE,
  type ContractLeaderboardResponse,
} from '@beltwork/contracts'
import type { ContractRepository } from '../ports/contract-repository.js'
import type { Transactions } from '../ports/transactions.js'
import { ContractError } from './delivery-errors.js'
import { toLeaderboardEntryResponse } from './list-contracts.js'

type ContractLeaderboardDeps<TTx> = {
  readonly transactions: Transactions<TTx>
  readonly contractRepository: ContractRepository<TTx>
}

/**
 * One page of a contract's leaderboard, read without a lock (ADR-0011, section 9). A page is an
 * offset from the top, so a player who delivers between two pages can move from one to the other.
 */
export async function readContractLeaderboard<TTx>(
  deps: ContractLeaderboardDeps<TTx>,
  input: {
    readonly playerId: string
    readonly contractId: string
    readonly offset: number
    readonly encodeCursor: (offset: number) => string
  },
): Promise<ContractLeaderboardResponse> {
  const page = await deps.transactions.run(async (tx) => {
    if ((await deps.contractRepository.findContract(tx, input.contractId)) === null) {
      throw new ContractError('contract_not_found')
    }
    return deps.contractRepository.readLeaderboard(tx, input.contractId, {
      offset: input.offset,
      limit: CONTRACT_LEADERBOARD_PAGE_SIZE,
    })
  })
  const nextOffset = input.offset + page.entries.length
  return {
    contract_id: input.contractId,
    total_contributors: page.totalContributors,
    entries: page.entries.map((entry) => toLeaderboardEntryResponse(entry, input.playerId)),
    next_cursor:
      page.entries.length > 0 && nextOffset < page.totalContributors
        ? input.encodeCursor(nextOffset)
        : null,
  }
}
