import { assertWholeInRange } from './input.js'

/** Milliseconds in one day. */
const DAY_MS = 86_400_000

/** Milliseconds in one contract week: seven days of UTC, which has no daylight saving time. */
export const WEEK_MS = 7 * DAY_MS

/**
 * The Unix epoch (1970-01-01) was a Thursday, so the Monday at 00:00 UTC of its ISO week lies
 * three days before it. Every week opens a whole number of weeks from this instant.
 */
const FIRST_MONDAY_MS = -3 * DAY_MS

/**
 * One contract week (ADR-0011, section 2): the ISO week in UTC, open on the half-open interval
 * `[opensAt, closesAt)`. Instants are whole milliseconds since the Unix epoch.
 */
export interface ContractWeek {
  /** Monday at 00:00:00.000 UTC. */
  readonly opensAt: number
  /** `opensAt + WEEK_MS`, the next week's `opensAt`. */
  readonly closesAt: number
}

/**
 * The contract week that contains an instant. Every instant lies in exactly one week.
 *
 * @param instant Whole milliseconds since the Unix epoch, such as the injected clock's time.
 * @returns The week with `opensAt <= instant < closesAt`.
 * @throws DomainError `invalid_contract_input` when the instant is not a safe integer.
 */
export function weekOf(instant: number): ContractWeek {
  assertWholeInRange(instant, 'instant', Number.MIN_SAFE_INTEGER)
  const sinceFirstMonday = instant - FIRST_MONDAY_MS
  const intoWeek = ((sinceFirstMonday % WEEK_MS) + WEEK_MS) % WEEK_MS
  const opensAt = instant - intoWeek
  return { opensAt, closesAt: opensAt + WEEK_MS }
}

/**
 * Checks that a value is a contract week: `opensAt` is a Monday at 00:00 UTC and the week lasts
 * `WEEK_MS`. Stored weeks are, so this is a guard against a bug.
 *
 * @param week Week to check.
 * @throws DomainError `invalid_contract_input` when it is not.
 */
export function assertContractWeek(week: ContractWeek): void {
  assertWholeInRange(week.opensAt, 'opensAt', Number.MIN_SAFE_INTEGER)
  const expected = weekOf(week.opensAt)
  assertWholeInRange(
    week.opensAt,
    'opensAt (a Monday at 00:00 UTC)',
    expected.opensAt,
    expected.opensAt,
  )
  assertWholeInRange(
    week.closesAt,
    'closesAt (opensAt plus one week)',
    expected.closesAt,
    expected.closesAt,
  )
}

/**
 * Checks that an instant lies in a week, `opensAt <= instant <= closesAt` when `includeClose` is
 * set and `opensAt <= instant < closesAt` otherwise.
 *
 * @throws DomainError `invalid_contract_input` when it does not.
 */
export function assertInstantInWeek(
  week: ContractWeek,
  instant: number,
  includeClose: boolean,
): void {
  const last = includeClose ? week.closesAt : week.closesAt - 1
  assertWholeInRange(instant, 'instant (in the week)', week.opensAt, last)
}
