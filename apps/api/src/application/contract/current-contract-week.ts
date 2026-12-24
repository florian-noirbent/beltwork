import { weekOf } from '@beltwork/domain'
import type { StoredContractWeek } from '../ports/contract-repository.js'
import type { ContractWeekRules } from './contract-rules.js'
import { ensureContractWeek, type ContractWeekDeps } from './ensure-contract-week.js'

/**
 * Reads the current week without a lock and creates it only when it has no row, so a cycler appears
 * as soon as one player looks, without the worker.
 */
export async function currentContractWeek<TTx>(
  deps: ContractWeekDeps<TTx>,
  rules: ContractWeekRules,
  now: number,
): Promise<StoredContractWeek | null> {
  const week = weekOf(now)
  const stored = await deps.transactions.run((tx) =>
    deps.contractRepository.findWeek(tx, week.opensAt),
  )
  if (stored !== null) {
    return stored
  }
  const outcome = await ensureContractWeek(deps, rules, week)
  return outcome.kind === 'superseded' ? null : outcome.week
}
