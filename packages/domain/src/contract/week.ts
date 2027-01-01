import { assertWholeInRange } from './input.js'

const DAY_MS = 86_400_000

/** UTC has no daylight saving time. */
export const WEEK_MS = 7 * DAY_MS

/** The Unix epoch was a Thursday, so the Monday of its week lies three days before it. */
const FIRST_MONDAY_MS = -3 * DAY_MS

/** An ISO week in UTC, open on `[opensAt, closesAt)`. */
export interface ContractWeek {
  /** Monday at 00:00:00.000 UTC. */
  readonly opensAt: number
  readonly closesAt: number
}

export function weekOf(instant: number): ContractWeek {
  assertWholeInRange(instant, 'instant', Number.MIN_SAFE_INTEGER)
  const sinceFirstMonday = instant - FIRST_MONDAY_MS
  const intoWeek = ((sinceFirstMonday % WEEK_MS) + WEEK_MS) % WEEK_MS
  const opensAt = instant - intoWeek
  return { opensAt, closesAt: opensAt + WEEK_MS }
}

/**
 * The one template that opens a contract in the week: the templates take turns in the order of the
 * config, so the issuers alternate (ADR-0022). It depends only on the week, so every caller picks
 * the same one.
 */
export function templateOfWeek<T>(week: ContractWeek, templates: readonly T[]): T {
  assertContractWeek(week)
  assertWholeInRange(templates.length, 'the number of templates', 1)
  const weeksSinceFirst = (week.opensAt - FIRST_MONDAY_MS) / WEEK_MS
  const turn = ((weeksSinceFirst % templates.length) + templates.length) % templates.length
  return templates[turn]!
}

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

export function assertInstantInWeek(
  week: ContractWeek,
  instant: number,
  includeClose: boolean,
): void {
  const last = includeClose ? week.closesAt : week.closesAt - 1
  assertWholeInRange(instant, 'instant (in the week)', week.opensAt, last)
}
