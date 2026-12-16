import {
  CONTRACT_LEADERBOARD_PAGE_SIZE,
  type ContractLeaderboardResponse,
} from '@beltwork/contracts'
import type { ContractRepository } from '../ports/contract-repository.js'
import type { Transactions } from '../ports/transactions.js'
import { ContractError } from './delivery-errors.js'
import { toLeaderboardEntryResponse } from './list-contracts.js'

/** What `readContractLeaderboard` needs. */
export type ContractLeaderboardDeps<TTx> = {
  readonly transactions: Transactions<TTx>
  readonly contractRepository: ContractRepository<TTx>
}

/**
 * `GET /v1/contracts/:contractId/leaderboard`: one page of a contract's leaderboard, in the order
 * of ADR-0011, section 9 (more units first, then the earlier `reached_at`, then the player id), read
 * without a lock. Every player may read the board of any contract, of the current week or a past
 * one, and the caller's own row is marked (`is_own`). A page is the rows after a number of rows from the top: the board of a closed contract never
 * changes, and while a contract is open a player who delivers between two pages can move from one
 * page to another.
 *
 * @param deps Transactions and the contract reads.
 * @param input The calling player, the contract, the rows to skip from the top (the decoded cursor), and how to encode
 *   the cursor of the next page.
 * @returns The page, with the cursor of the next one or `null` after the last row.
 * @throws ContractError `contract_not_found`.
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
