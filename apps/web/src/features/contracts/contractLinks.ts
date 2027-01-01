import { WEEK_MS, weekOf } from '@beltwork/domain'

export const CONTRACTS_PATH = '/contracts'

/** Older weeks stay readable by their address. */
const PAST_WEEKS_OFFERED = 8

/** The UTC date of the week's Monday. */
export function contractWeekParam(opensAtMs: number): string {
  return new Date(opensAtMs).toISOString().slice(0, 10)
}

/** Newest first, without the current one. */
export function pastWeekOpenings(nowMs: number, count: number = PAST_WEEKS_OFFERED): number[] {
  const current = weekOf(Math.floor(nowMs))
  return Array.from({ length: count }, (_, index) => current.opensAt - (index + 1) * WEEK_MS)
}
