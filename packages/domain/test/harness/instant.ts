const DAY_MS = 86_400_000

const pad = (value: number, length: number) => String(value).padStart(length, '0')

/**
 * An instant as the API writes it, `2026-01-01T00:00:00.000Z`. The harness has no `Date`: the
 * domain's rules ban it, so the date is worked out from the day count (Howard Hinnant's
 * `civil_from_days`).
 *
 * @param at Epoch milliseconds, a whole number in the years 0 to 9999.
 */
export function isoInstant(at: number): string {
  const days = Math.floor(at / DAY_MS)
  const ms = at - days * DAY_MS
  const shifted = days + 719_468
  const era = Math.floor(shifted / 146_097)
  const dayOfEra = shifted - era * 146_097
  const yearOfEra = Math.floor(
    (dayOfEra -
      Math.floor(dayOfEra / 1460) +
      Math.floor(dayOfEra / 36_524) -
      Math.floor(dayOfEra / 146_096)) /
      365,
  )
  const dayOfYear =
    dayOfEra - (365 * yearOfEra + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100))
  const shiftedMonth = Math.floor((5 * dayOfYear + 2) / 153)
  const day = dayOfYear - Math.floor((153 * shiftedMonth + 2) / 5) + 1
  const month = shiftedMonth < 10 ? shiftedMonth + 3 : shiftedMonth - 9
  const year = yearOfEra + era * 400 + (month <= 2 ? 1 : 0)
  const date = `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`
  const time = `${pad(Math.floor(ms / 3_600_000), 2)}:${pad(Math.floor(ms / 60_000) % 60, 2)}:${pad(Math.floor(ms / 1000) % 60, 2)}`
  return `${date}T${time}.${pad(ms % 1000, 3)}Z`
}
