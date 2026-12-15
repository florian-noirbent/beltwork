import { assertWholeInRange } from './input.js'

/** One player's contribution to one contract (`contract_contributions`). */
export interface ContractContribution {
  readonly playerId: string
  /** Units delivered, a whole number of at least 1. */
  readonly units: number
  /** The commit time of the player's latest delivery to the contract, whole milliseconds. */
  readonly reachedAt: number
}

/** A contribution with its place on the board, from 1. */
export interface RankedContribution extends ContractContribution {
  readonly rank: number
}

/**
 * The participation leaderboard of a contract (ADR-0011, section 9): more units rank higher; with
 * equal units, the earlier `reachedAt` ranks higher; a remaining tie is broken by the player id, in
 * code unit order. The order is total, so every rank is held by one player and the result does not
 * depend on the input order. A rank gives nothing in the MVP.
 *
 * @param contributions The contract's contributions, at most one per player.
 * @returns A new array, in rank order.
 * @throws DomainError `invalid_contract_input` for units or a time that are not whole numbers in
 *   range.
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
