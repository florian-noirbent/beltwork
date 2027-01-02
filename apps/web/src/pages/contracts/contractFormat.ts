import { plural, t } from '@lingui/core/macro'
import type { HubOperator } from '@beltwork/contracts'
import type { ContractsSnapshot } from '../../features/contracts/contractModels'

export function formatPlayers(count: number): string {
  return t`${plural(count, { one: '# player', other: '# players' })}`
}

const FOR_ISSUER: Readonly<Record<HubOperator, string>> = {
  mars: t`for Mars`,
  moon: t`for the Moon`,
}

/** `for Mars` or `for the Moon`, or with the hub's id when the market no longer lists it. */
export function forContractIssuer(issuers: ContractsSnapshot['issuers'], hubId: string): string {
  const issuer = issuers.find((candidate) => candidate.hubId === hubId)
  if (issuer === undefined) {
    return t`for ${hubId}`
  }
  return FOR_ISSUER[issuer.operator]
}
