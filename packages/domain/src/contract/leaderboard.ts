import { assertWholeInRange } from './input.js'

export interface ContractContribution {
  readonly playerId: string
  /** Units delivered, a whole number of at least 1. */
  readonly units: number
  /** The commit time of the player's latest delivery to the contract. */
  readonly reachedAt: number
}

interface RankedContribution extends ContractContribution {
  readonly rank: number
}

/**
 * More units rank higher, then the earlier `reachedAt`, then the player id in code unit order
 * (ADR-0011, section 9).
 */
export function rankContributions(
  contributions: readonly ContractContribution[],
): RankedContribution[] {
  for (const contribution of contributions) {
    assertWholeInRange(contribution.units, 'units', 1)
    assertWholeInRange(contribution.reachedAt, 'reachedAt', Number.MIN_SAFE_INTEGER)
  }
  return [...contributions]
    .sort(compareContributions)
    .map((contribution, index) => ({ ...contribution, rank: index + 1 }))
}

function compareContributions(one: ContractContribution, other: ContractContribution): number {
  if (one.units !== other.units) {
    return other.units - one.units
  }
  if (one.reachedAt !== other.reachedAt) {
    return one.reachedAt - other.reachedAt
  }
  if (one.playerId === other.playerId) {
    return 0
  }
  return one.playerId < other.playerId ? -1 : 1
}
