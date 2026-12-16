import {
  cyclerPath,
  sizeContract,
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
import type { Transactions } from '../ports/transactions.js'
import type { ContractWeekRules } from './contract-rules.js'

/** What the creation of a week needs inside a transaction the caller opened. */
export type ContractWeekStore<TTx> = {
  contractRepository: ContractRepository<TTx>
  playerActivity: PlayerActivity<TTx>
}

/** What `ensureContractWeek` needs: the store and a transaction runner. */
export type ContractWeekDeps<TTx> = ContractWeekStore<TTx> & {
  transactions: Transactions<TTx>
}

/** Outcome of the creation of a contract week. */
export type EnsureContractWeekOutcome =
  /** This call created the week with its path and its contracts. */
  | {
      readonly kind: 'created'
      readonly week: StoredContractWeek
      readonly contracts: StoredContract[]
    }
  /** The week had a row already, or another caller created it meanwhile. */
  | { readonly kind: 'existing'; readonly week: StoredContractWeek }
  /**
   * A later week has a row, so this one is never created: the later week was sized from the weeks
   * that existed, and a week in which no caller ran stays without a row (ADR-0011, section 6). Only a
   * caller whose clock is behind another's can meet this.
   */
  | { readonly kind: 'superseded' }

/**
 * `ensureContractWeek` inside a transaction that the caller opened, for the handler of
 * `contracts.week.open.v1`, which runs in the transaction that claimed its event row. The
 * transaction must hold no station lock and no hub lock (ADR-0003, section 5). Steps (ADR-0011,
 * section 6):
 *
 * 1. Read the week without a lock: when it has a row, return it.
 * 2. Read the predecessor week, the latest that opened before this one, and take its cycler lock,
 *    which every delivery to it takes too, so its progress is final from here on. The first week of a
 *    world has none, and the unique `opens_at` decides between two callers.
 * 3. When a later week has a row, stop (`superseded`).
 * 4. Insert the week with the path that `cyclerPath` draws from the config seed and `opens_at`, with
 *    `ON CONFLICT DO NOTHING`. When nothing was inserted, another caller created it: return that.
 * 5. Count the connection days of registered players over the seven UTC days before `opens_at`,
 *    once for all templates.
 * 6. For each template, read its predecessor (its latest contract in an earlier week), size the new
 *    contract with `sizeContract`, and insert it with the reward, the demand, the budget and the
 *    active player days. A template without a predecessor starts from its seed.
 *
 * The result depends only on the config, `opens_at`, the predecessors and the connection days, so it
 * is the same whoever calls it and whenever, with the two small exceptions of ADR-0011, section 6: a
 * guest who registered in between is then counted, and a connection of the last instant of Sunday
 * that commits after a creation at the boundary is missed. Nothing existing is changed.
 *
 * @param tx Transaction of the caller.
 * @param store The repository and the player activity.
 * @param rules The contract rules of the config.
 * @param week The week to ensure, from `weekOf`.
 * @returns What it did.
 * @throws Error when the predecessor week cannot be locked or a week that was found missing cannot
 *   be read after a conflict, which only a deletion could cause.
 * @throws DomainError `invalid_contract_input` when the config or a stored row breaks a rule of the
 *   domain, which validation and the table checks prevent.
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

  const countedPlayerDays = await playerActivity.countRegisteredPlayerDays(tx, {
    fromDay: week.opensAt - WEEK_MS,
    toDay: week.opensAt,
  })
  const contracts: StoredContract[] = []
  for (const template of rules.templates) {
    const predecessor = await contractRepository.findPredecessorContract(tx, template, week.opensAt)
    const terms = sizeContract({
      previous: predecessor === null ? null : toPredecessorContract(predecessor),
      priceRange: template.priceRange,
      controller: template.controller,
      baseBudgetCredits: template.baseBudgetCredits,
      countedPlayerDays,
      minDailyActivePlayers: rules.minDailyActivePlayers,
    })
    contracts.push(
      await contractRepository.insertContract(tx, {
        contractWeekId: weekId,
        hubId: template.hubId,
        resourceId: template.resourceId,
        ...terms,
      }),
    )
  }

  return { kind: 'created', week: { id: weekId, ...week, path: newPath }, contracts }
}

/**
 * Creates a contract week when it does not exist yet, in a transaction of its own that holds no
 * station lock and no hub lock (`ensureContractWeekInTransaction`). The world bootstrap and the
 * read routes call it.
 *
 * @param deps Transactions, repository and player activity.
 * @param rules The contract rules of the config.
 * @param week The week to ensure.
 * @returns What it did.
 */
export function ensureContractWeek<TTx>(
  deps: ContractWeekDeps<TTx>,
  rules: ContractWeekRules,
  week: ContractWeek,
): Promise<EnsureContractWeekOutcome> {
  return deps.transactions.run((tx) => ensureContractWeekInTransaction(tx, deps, rules, week))
}

/**
 * What the controller reads of a stored predecessor: its reward, demand and progress, and the time
 * from its week's `opens_at` to `filled_at` when it was filled.
 *
 * @param stored The predecessor with its week's `opens_at`.
 * @returns The domain's predecessor.
 */
export function toPredecessorContract(stored: StoredPredecessorContract): PredecessorContract {
  return {
    rewardPerUnit: stored.rewardPerUnit,
    demandUnits: stored.demandUnits,
    committedUnits: stored.committedUnits,
    filledAfterMs: stored.filledAt === null ? null : stored.filledAt - stored.weekOpensAt,
  }
}
