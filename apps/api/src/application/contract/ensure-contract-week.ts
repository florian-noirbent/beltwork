import {
  cyclerPath,
  sizeContract,
  templateOfWeek,
  WEEK_MS,
  type ContractWeek,
  type PredecessorContract,
} from '@beltwork/domain'
import type {
  ContractRepository,
  StoredContract,
  StoredContractWeek,
  StoredPredecessorContract,
} from '../ports/contract-repository.js'
import type { PlayerActivity } from '../ports/player-activity.js'
import type { PlayerReputations } from '../ports/player-reputations.js'
import type { Transactions } from '../ports/transactions.js'
import { awardReputationBonuses } from './award-reputation-bonuses.js'
import type { ContractWeekRules } from './contract-rules.js'

/** For a transaction that the caller opened. */
type ContractWeekStore<TTx> = {
  contractRepository: ContractRepository<TTx>
  playerActivity: PlayerActivity<TTx>
  playerReputations: PlayerReputations<TTx>
}

export type ContractWeekDeps<TTx> = ContractWeekStore<TTx> & {
  transactions: Transactions<TTx>
}

export type EnsureContractWeekOutcome =
  | {
      readonly kind: 'created'
      readonly week: StoredContractWeek
      readonly contract: StoredContract
    }
  | { readonly kind: 'existing'; readonly week: StoredContractWeek }
  /**
   * A later week has a row, so this one is never created. Only a caller whose clock is behind
   * another's can meet this.
   */
  | { readonly kind: 'superseded' }

/**
 * `ensureContractWeek` in a transaction that the caller opened. It must hold no station lock and no
 * hub lock (ADR-0003, section 5).
 *
 * The cycler lock of the predecessor week makes its progress final, so its top contributors get their
 * reputation bonus here too. The result depends only on the
 * config, `opens_at`, the predecessors and the connection days, so it is the same whoever calls it
 * (ADR-0011, section 6).
 */
export async function ensureContractWeekInTransaction<TTx>(
  tx: TTx,
  store: ContractWeekStore<TTx>,
  rules: ContractWeekRules,
  week: ContractWeek,
): Promise<EnsureContractWeekOutcome> {
  const { contractRepository, playerActivity } = store
  const existing = await contractRepository.findWeek(tx, week.opensAt)
  if (existing !== null) {
    return { kind: 'existing', week: existing }
  }

  const predecessorWeek = await contractRepository.findLatestWeekBefore(tx, week.opensAt)
  if (predecessorWeek !== null && !(await contractRepository.lockWeek(tx, predecessorWeek.id))) {
    throw new Error(`contract week ${predecessorWeek.id} vanished while the next was created`)
  }
  if (await contractRepository.hasWeekAfter(tx, week.opensAt)) {
    return { kind: 'superseded' }
  }

  const path = cyclerPath(rules.cyclerSeed, week, rules.worldBounds, rules.edgeMarginPermille)
  const newPath = { entry: path.entry, exit: path.exit }
  const weekId = await contractRepository.insertWeek(tx, { ...week, path: newPath })
  if (weekId === null) {
    const created = await contractRepository.findWeek(tx, week.opensAt)
    if (created === null) {
      throw new Error(`contract week ${String(week.opensAt)} conflicted but has no row`)
    }
    return { kind: 'existing', week: created }
  }

  if (predecessorWeek !== null) {
    await awardReputationBonuses(tx, store, rules, predecessorWeek.id)
  }

  const countedPlayerDays = await playerActivity.countRegisteredPlayerDays(tx, {
    fromDay: week.opensAt - WEEK_MS,
    toDay: week.opensAt,
  })
  const template = templateOfWeek(week, rules.templates)
  const predecessor = await contractRepository.findPredecessorContract(tx, template, week.opensAt)
  const terms = sizeContract({
    previous: predecessor === null ? null : toPredecessorContract(predecessor),
    priceRange: template.priceRange,
    controller: template.controller,
    baseBudgetCredits: template.baseBudgetCredits,
    countedPlayerDays,
    minDailyActivePlayers: rules.minDailyActivePlayers,
  })
  const contract = await contractRepository.insertContract(tx, {
    contractWeekId: weekId,
    hubId: template.hubId,
    resourceId: template.resourceId,
    ...terms,
  })

  return { kind: 'created', week: { id: weekId, ...week, path: newPath }, contract }
}

/** In a transaction of its own that holds no station lock and no hub lock. */
export function ensureContractWeek<TTx>(
  deps: ContractWeekDeps<TTx>,
  rules: ContractWeekRules,
  week: ContractWeek,
): Promise<EnsureContractWeekOutcome> {
  return deps.transactions.run((tx) => ensureContractWeekInTransaction(tx, deps, rules, week))
}

/** `filledAfterMs` runs from the `opensAt` of the predecessor's own week. */
export function toPredecessorContract(stored: StoredPredecessorContract): PredecessorContract {
  return {
    rewardPerUnit: stored.rewardPerUnit,
    demandUnits: stored.demandUnits,
    committedUnits: stored.committedUnits,
    filledAfterMs: stored.filledAt === null ? null : stored.filledAt - stored.weekOpensAt,
  }
}
