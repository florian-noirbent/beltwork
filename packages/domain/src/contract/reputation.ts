import { assertWholeInRange, ceilDiv } from './input.js'

/** One point per credit that a contract pays, with the operator of the issuing hub (ADR-0022). */
export interface ReputationBonusRules {
  /** The part of the contributors that gets the bonus, in thousandths, from the top of the board. */
  readonly topPermille: number
  /** Of the points that the contributor earned with the contract, in thousandths. */
  readonly bonusPermille: number
}

/** The places that the bonus rewards, rounded up: at least the first, however few take part. */
export function reputationBonusPlaces(contributors: number, rules: ReputationBonusRules): number {
  assertWholeInRange(contributors, 'contributors', 0)
  assertWholeInRange(rules.topPermille, 'topPermille', 1, 1000)
  return Math.max(1, ceilDiv(contributors * rules.topPermille, 1000))
}

/** The bonus of a contributor who earned the points with the contract, rounded up. */
export function reputationBonus(points: number, rules: ReputationBonusRules): number {
  assertWholeInRange(points, 'points', 1)
  assertWholeInRange(rules.bonusPermille, 'bonusPermille', 1)
  return ceilDiv(points * rules.bonusPermille, 1000)
}
