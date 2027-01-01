import { reputationBonus, reputationBonusPlaces } from '@beltwork/domain'
import type { ContractRepository, StoredContract } from '../ports/contract-repository.js'
import type { PlayerReputations, ReputationGain } from '../ports/player-reputations.js'
import { operatorOfHub, type ContractWeekRules } from './contract-rules.js'

type AwardStore<TTx> = {
  readonly contractRepository: ContractRepository<TTx>
  readonly playerReputations: PlayerReputations<TTx>
}

/**
 * Gives the top contributors of a closed week their reputation bonus (ADR-0022). The caller holds
 * the cycler lock of the week and creates the week after it in the same transaction, so the progress
 * is final and the bonus is given once. The place of a deleted player passes to nobody.
 */
export async function awardReputationBonuses<TTx>(
  tx: TTx,
  { contractRepository, playerReputations }: AwardStore<TTx>,
  rules: ContractWeekRules,
  contractWeekId: string,
): Promise<void> {
  for (const contract of await contractRepository.listContracts(tx, contractWeekId)) {
    const bonuses = await bonusesOf(tx, contractRepository, rules, contract)
    if (bonuses.length === 0) {
      continue
    }
    await playerReputations.add(tx, operatorOfHub(rules, contract.hubId), bonuses)
    await contractRepository.recordReputationBonuses(tx, contract.id, bonuses)
  }
}

async function bonusesOf<TTx>(
  tx: TTx,
  repository: ContractRepository<TTx>,
  rules: ContractWeekRules,
  contract: StoredContract,
): Promise<ReputationGain[]> {
  const { totalContributors } = await repository.readLeaderboard(tx, contract.id, {
    offset: 0,
    limit: 0,
  })
  const { entries } = await repository.readLeaderboard(tx, contract.id, {
    offset: 0,
    limit: reputationBonusPlaces(totalContributors, rules.reputationBonus),
  })
  return entries.flatMap(({ playerId, units }) =>
    playerId === null
      ? []
      : [
          {
            playerId,
            points: reputationBonus(units * contract.rewardPerUnit, rules.reputationBonus),
          },
        ],
  )
}
