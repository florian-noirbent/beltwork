import { weekOf } from '@beltwork/domain'
import { issuingHubIds, type ContractWeekRules } from './contract-rules.js'
import {
  ensureContractWeek,
  type ContractWeekDeps,
  type EnsureContractWeekOutcome,
} from './ensure-contract-week.js'

export type BootstrapContractsReport = {
  /** The issuing hubs whose account this run created. */
  createdAccounts: string[]
  currentWeek: EnsureContractWeekOutcome['kind']
  nextOpensAt: number
}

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
