import { weekOf } from '@beltwork/domain'
import type { StoredContractWeek } from '../ports/contract-repository.js'
import type { ContractWeekRules } from './contract-rules.js'
import { ensureContractWeek, type ContractWeekDeps } from './ensure-contract-week.js'

/**
 * The contract week that contains an instant, as the read routes that show the current week need it
 * (`P6-18`, `P7-11`; ADR-0011, section 6). It first reads the week without a lock. Only when the
 * week has no row does it create it with `ensureContractWeek`, in a transaction of its own, before
 * the caller does anything else. So a cycler and its contracts appear as soon as one player looks,
 * without the worker, and every other read takes no lock.
 *
 * @param deps Transactions, repository and player activity.
 * @param rules The contract rules of the config.
 * @param now The injected clock's time of the request, whole milliseconds.
 * @returns The week with its path, or `null` when a later week exists and this one has no row, which
 *   only a request whose clock is behind another process's can meet.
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
