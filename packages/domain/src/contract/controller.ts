import { DomainError } from '../errors.js'
import { assertWholeInRange, ceilDiv, floorDiv } from './input.js'
import { WEEK_MS } from './week.js'

/** Days counted for the budget: the seven UTC days before a week opens. */
const DAYS_COUNTED = 7

/** The rewards a template's contracts may pay per unit, in whole credits (ADR-0011, section 3). */
export interface ContractPriceRange {
  /** `p_min = ceil(reference * min_price_permille / 1000)`. */
  readonly minCredits: number
  /** `p_max = floor(reference * max_price_permille / 1000)`, at least `minCredits`. */
  readonly maxCredits: number
}

/** The values of the weekly controller for one template (ADR-0011, sections 3 and 5). */
export interface ContractControllerParameters {
  /** `seed_price_credits`: the reward of the template's first contract, in the price range. */
  readonly seedPriceCredits: number
  /** `target_fill_permille`: the part of the week after which a contract should be full. */
  readonly targetFillPermille: number
  /** `max_step_permille`: the largest factor, in thousandths, by which the reward rises in a week. */
  readonly maxStepPermille: number
}

/**
 * What the controller reads of a template's previous contract: its reward, its demand, its
 * progress and, when it was filled, how long after its `opensAt` that was.
 */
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

/** What a new contract is created with (ADR-0011, section 1). */
export interface ContractTerms {
  /** `active_player_days`: the counted days, raised to the floor. */
  readonly activePlayerDays: number
  /** `budget_credits`. */
  readonly budgetCredits: number
  /** `reward_per_unit`, in the price range. */
  readonly rewardPerUnit: number
  /** `demand_units`, at least 1. */
  readonly demandUnits: number
}

/**
 * The price range of a template from its reference value (the resource's `base_value_credits`) and
 * the owner's bounds: 1,500 to 6,000 credits for a reference value of 3,000 and the first values
 * 500 and 2000.
 *
 * @param referenceCredits Reference value, whole credits of at least 1.
 * @param minPricePermille `min_price_permille`, a whole number of at least 1.
 * @param maxPricePermille `max_price_permille`, a whole number of at least `minPricePermille`.
 * @returns The range in whole credits.
 * @throws DomainError `invalid_contract_input` for values out of range, or a range that holds no
 *   whole number.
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

/**
 * The active player days a contract is sized from: the counted days, but at least
 * `7 * minDailyActivePlayers`, so that an empty world still gets a contract.
 *
 * @param countedPlayerDays Connection-day rows of registered players over the seven UTC days before
 *   the week, a whole number of at least zero.
 * @param minDailyActivePlayers `min_daily_active_players`, a whole number of at least 1.
 * @returns A whole number of at least `7 * minDailyActivePlayers`.
 * @throws DomainError `invalid_contract_input` for values out of range.
 */
export function activePlayerDays(countedPlayerDays: number, minDailyActivePlayers: number): number {
  assertWholeInRange(countedPlayerDays, 'countedPlayerDays', 0)
  assertWholeInRange(minDailyActivePlayers, 'minDailyActivePlayers', 1)
  return Math.max(countedPlayerDays, DAYS_COUNTED * minDailyActivePlayers)
}

/**
 * The budget of a contract (ADR-0011, section 5): the base value times the average number of daily
 * active players of the week before, `floor(baseBudget * activePlayerDays / 7)`. It never falls when
 * the count rises, and it is the same for every count below the floor.
 *
 * @param baseBudgetCredits `base_budget_credits` of the template, whole credits of at least 1.
 * @param countedPlayerDays The counted connection days, before the floor.
 * @param minDailyActivePlayers `min_daily_active_players`.
 * @returns Whole credits.
 * @throws DomainError `invalid_contract_input` for values out of range.
 */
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
 * The reward per unit of a template's next contract (ADR-0011, section 5). The first contract takes
 * the seed. A later one reads its predecessor's result, with `target = targetFillPermille * WEEK_MS
 * / 1000`:
 *
 * - filled at or after the target time: the same reward;
 * - filled before it, after `e` ms: `floor(p0 * e / target)`;
 * - partly filled: `ceil(p0 * D0 / C0)`;
 * - nothing delivered: the step bound up.
 *
 * The result is kept within one step of `p0`, from `ceil(p0 * 1000 / maxStepPermille)` to
 * `floor(p0 * maxStepPermille / 1000)`, and then within the price range.
 *
 * @param previous The predecessor contract, or `null` for the template's first contract.
 * @param priceRange The template's price range.
 * @param controller The controller values.
 * @returns Whole credits in the price range.
 * @throws DomainError `invalid_contract_input` for values out of range, a seed outside the price
 *   range or an inconsistent predecessor.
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

/**
 * The demand of a contract: what the budget buys at the reward, `floor(budget / reward)`. A filled
 * contract then pays at most the budget, and less than one reward below it.
 *
 * @param budgetCredits Whole credits, at least `rewardPerUnit`.
 * @param rewardPerUnit Whole credits of at least 1.
 * @returns Whole units of at least 1.
 * @throws DomainError `invalid_contract_input` when a value is out of range or the budget is below
 *   one reward (`P6-14` checks that `base_budget_credits` is at least `p_max`).
 */
export function contractDemand(budgetCredits: number, rewardPerUnit: number): number {
  assertWholeInRange(rewardPerUnit, 'rewardPerUnit', 1)
  assertWholeInRange(budgetCredits, 'budgetCredits (at least one reward)', rewardPerUnit)
  return floorDiv(budgetCredits, rewardPerUnit)
}

/**
 * Everything a new contract of a template is created with, from its predecessor and the count of
 * active player days: `activePlayerDays`, `contractBudget`, `nextReward` and `contractDemand` in
 * one call, as `ensureContractWeek` (`P6-16`) and the harness (`P7-06`) need them.
 *
 * @throws DomainError `invalid_contract_input` as the four functions do.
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

/** `target_fill_permille * WEEK_MS / 1000`, in whole milliseconds (514,080,000 for 850). */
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
