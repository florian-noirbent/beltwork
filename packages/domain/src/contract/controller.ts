import { DomainError } from '../errors.js'
import { assertWholeInRange, ceilDiv, floorDiv } from './input.js'
import { WEEK_MS } from './week.js'

/** The seven UTC days before a week opens. */
const DAYS_COUNTED = 7

export interface ContractPriceRange {
  /** `p_min = ceil(reference * min_price_permille / 1000)`. */
  readonly minCredits: number
  /** `p_max = floor(reference * max_price_permille / 1000)`, at least `minCredits`. */
  readonly maxCredits: number
}

export interface ContractControllerParameters {
  /** `seed_price_credits`: the reward of the template's first contract, in the price range. */
  readonly seedPriceCredits: number
  /** `target_fill_permille`: the part of the week after which a contract should be full. */
  readonly targetFillPermille: number
  /** `max_step_permille`: the largest factor, in thousandths, by which the reward rises in a week. */
  readonly maxStepPermille: number
}

export interface PredecessorContract {
  /** `reward_per_unit`, whole credits of at least 1. */
  readonly rewardPerUnit: number
  /** `demand_units`, a whole number of at least 1. */
  readonly demandUnits: number
  /** `committed_units`, a whole number in `[0, demandUnits]`. Final, since its week is over. */
  readonly committedUnits: number
  /**
   * `filled_at - opens_at` in milliseconds, in `[0, WEEK_MS)`, when `committedUnits` equals
   * `demandUnits`, and `null` otherwise.
   */
  readonly filledAfterMs: number | null
}

export interface ContractTerms {
  /** `active_player_days`: the counted days, raised to the floor. */
  readonly activePlayerDays: number
  readonly budgetCredits: number
  /** `reward_per_unit`, in the price range. */
  readonly rewardPerUnit: number
  /** `demand_units`, at least 1. */
  readonly demandUnits: number
}

/**
 * The reward range of a template, from its resource's `base_value_credits` and the config bounds.
 */
export function contractPriceRange(
  referenceCredits: number,
  minPricePermille: number,
  maxPricePermille: number,
): ContractPriceRange {
  assertWholeInRange(referenceCredits, 'referenceCredits', 1)
  assertWholeInRange(minPricePermille, 'minPricePermille', 1)
  assertWholeInRange(maxPricePermille, 'maxPricePermille', minPricePermille)
  const range = {
    minCredits: ceilDiv(referenceCredits * minPricePermille, 1000),
    maxCredits: floorDiv(referenceCredits * maxPricePermille, 1000),
  }
  assertPriceRange(range)
  return range
}

export function activePlayerDays(countedPlayerDays: number, minDailyActivePlayers: number): number {
  assertWholeInRange(countedPlayerDays, 'countedPlayerDays', 0)
  assertWholeInRange(minDailyActivePlayers, 'minDailyActivePlayers', 1)
  return Math.max(countedPlayerDays, DAYS_COUNTED * minDailyActivePlayers)
}

/** `floor(baseBudget * activePlayerDays / 7)` (ADR-0011, section 5). */
export function contractBudget(
  baseBudgetCredits: number,
  countedPlayerDays: number,
  minDailyActivePlayers: number,
): number {
  assertWholeInRange(baseBudgetCredits, 'baseBudgetCredits', 1)
  const days = activePlayerDays(countedPlayerDays, minDailyActivePlayers)
  return floorDiv(baseBudgetCredits * days, DAYS_COUNTED)
}

/**
 * The reward per unit of a template's next contract (ADR-0011, section 5). The first takes the
 * seed. A later one keeps the reward when its predecessor filled at or after the target time,
 * lowers it when it filled earlier and raises it when it did not fill, by one step at most and
 * within the price range.
 */
export function nextReward(
  previous: PredecessorContract | null,
  priceRange: ContractPriceRange,
  controller: ContractControllerParameters,
): number {
  assertPriceRange(priceRange)
  assertController(controller, priceRange)
  if (previous === null) {
    return controller.seedPriceCredits
  }
  assertPredecessor(previous)
  const p0 = previous.rewardPerUnit
  const stepLow = ceilDiv(p0 * 1000, controller.maxStepPermille)
  const stepHigh = floorDiv(p0 * controller.maxStepPermille, 1000)
  const raw = rawReward(previous, targetFillMs(controller), stepHigh)
  const stepped = Math.min(stepHigh, Math.max(stepLow, raw))
  return Math.min(priceRange.maxCredits, Math.max(priceRange.minCredits, stepped))
}

/** What the budget buys at the reward, so a filled contract pays at most the budget. */
export function contractDemand(budgetCredits: number, rewardPerUnit: number): number {
  assertWholeInRange(rewardPerUnit, 'rewardPerUnit', 1)
  assertWholeInRange(budgetCredits, 'budgetCredits (at least one reward)', rewardPerUnit)
  return floorDiv(budgetCredits, rewardPerUnit)
}

/**
 * Everything a new contract is created with, from its predecessor and the count of active player
 * days.
 */
export function sizeContract(input: {
  readonly previous: PredecessorContract | null
  readonly priceRange: ContractPriceRange
  readonly controller: ContractControllerParameters
  readonly baseBudgetCredits: number
  readonly countedPlayerDays: number
  readonly minDailyActivePlayers: number
}): ContractTerms {
  const rewardPerUnit = nextReward(input.previous, input.priceRange, input.controller)
  const budgetCredits = contractBudget(
    input.baseBudgetCredits,
    input.countedPlayerDays,
    input.minDailyActivePlayers,
  )
  return {
    activePlayerDays: activePlayerDays(input.countedPlayerDays, input.minDailyActivePlayers),
    budgetCredits,
    rewardPerUnit,
    demandUnits: contractDemand(budgetCredits, rewardPerUnit),
  }
}

/** In whole milliseconds. */
export function targetFillMs(controller: ContractControllerParameters): number {
  return floorDiv(controller.targetFillPermille * WEEK_MS, 1000)
}

function rawReward(previous: PredecessorContract, targetMs: number, stepHigh: number): number {
  const { rewardPerUnit: p0, demandUnits, committedUnits, filledAfterMs } = previous
  if (filledAfterMs !== null) {
    return filledAfterMs >= targetMs ? p0 : floorDiv(p0 * filledAfterMs, targetMs)
  }
  if (committedUnits === 0) {
    return stepHigh
  }
  return ceilDiv(p0 * demandUnits, committedUnits)
}

function assertPriceRange(range: ContractPriceRange): void {
  assertWholeInRange(range.minCredits, 'priceRange.minCredits', 1)
  assertWholeInRange(range.maxCredits, 'priceRange.maxCredits', range.minCredits)
}

function assertController(
  controller: ContractControllerParameters,
  range: ContractPriceRange,
): void {
  assertWholeInRange(
    controller.seedPriceCredits,
    'seedPriceCredits (in the price range)',
    range.minCredits,
    range.maxCredits,
  )
  assertWholeInRange(controller.targetFillPermille, 'targetFillPermille', 1, 1000)
  assertWholeInRange(controller.maxStepPermille, 'maxStepPermille', 1001)
}

function assertPredecessor(previous: PredecessorContract): void {
  assertWholeInRange(previous.rewardPerUnit, 'previous.rewardPerUnit', 1)
  assertWholeInRange(previous.demandUnits, 'previous.demandUnits', 1)
  assertWholeInRange(previous.committedUnits, 'previous.committedUnits', 0, previous.demandUnits)
  const filled = previous.committedUnits === previous.demandUnits
  if (previous.filledAfterMs === null) {
    if (filled) {
      throw new DomainError(
        'invalid_contract_input',
        'a filled predecessor must give the time it was filled after',
      )
    }
    return
  }
  if (!filled) {
    throw new DomainError(
      'invalid_contract_input',
      'a predecessor that was not filled has no fill time',
    )
  }
  assertWholeInRange(previous.filledAfterMs, 'previous.filledAfterMs', 0, WEEK_MS - 1)
}
