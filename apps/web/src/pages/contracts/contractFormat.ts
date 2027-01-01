import type { ContractsSnapshot } from '../../features/contracts/contractModels'
import { formatUnits } from '../market/marketFormat'
import { hubOperatorName } from '../market/marketPresentation'

export function formatPlayers(count: number): string {
  return `${formatUnits(count)} ${count === 1 ? 'player' : 'players'}`
}

/** `Mars`, or the hub's id when the market no longer lists it. */
export function contractIssuer(issuers: ContractsSnapshot['issuers'], hubId: string): string {
  const issuer = issuers.find((candidate) => candidate.hubId === hubId)
  return issuer === undefined ? hubId : hubOperatorName(issuer.operator)
}
