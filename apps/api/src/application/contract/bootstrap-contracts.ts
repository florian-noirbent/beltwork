import { weekOf } from '@beltwork/domain'
import { issuingHubIds, type ContractWeekRules } from './contract-rules.js'
import {
  ensureContractWeek,
  type ContractWeekDeps,
  type EnsureContractWeekOutcome,
} from './ensure-contract-week.js'

/** Outcome of `bootstrapContracts`. */
export type BootstrapContractsReport = {
  /** The issuing hubs whose `contract` account this run created. */
  createdAccounts: string[]
  /** What happened to the week that contains the run's time. */
  currentWeek: EnsureContractWeekOutcome['kind']
  /** `closes_at` of that week, whole milliseconds: when the next week opens. */
  nextOpensAt: number
}

/**
 * The contract step of the world bootstrap, after the hub step (ADR-0011, sections 6 and 10):
 *
 * 1. create the `contract` ledger account of every issuing hub that lacks one, in one transaction
 *    that takes no lock (the hub rows must exist);
 * 2. ensure the contract week that contains `now`, with its path and its contracts
 *    (`ensureContractWeek`), so a new world starts with a cycler and contracts at their seed reward.
 *
 * Nothing existing changes, so running it again changes nothing.
 *
 * @param deps Transactions, repository and player activity.
 * @param rules The contract rules of the config.
 * @param now The run's time, whole milliseconds.
 * @returns What the run did.
 */
export async function bootstrapContracts<TTx>(
  deps: ContractWeekDeps<TTx>,
  rules: ContractWeekRules,
  now: number,
): Promise<BootstrapContractsReport> {
  const createdAccounts = await deps.transactions.run(async (tx) => {
    const created: string[] = []
    for (const hubId of issuingHubIds(rules)) {
      if (await deps.contractRepository.ensureContractAccount(tx, hubId)) {
        created.push(hubId)
      }
    }
    return created
  })
  const week = weekOf(now)
  const outcome = await ensureContractWeek(deps, rules, week)
  return { createdAccounts, currentWeek: outcome.kind, nextOpensAt: week.closesAt }
}
