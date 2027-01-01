import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { expectDomainError } from '../test-support/expect-domain-error.js'
import { WEEK_MS, assertContractWeek, templateOfWeek, weekOf } from './week.js'

const MONDAY_2027_01_04 = Date.UTC(2027, 0, 4)

describe('weekOf', () => {
  it('opens the ISO week on Monday at 00:00 UTC and closes it seven days later', () => {
    expect(WEEK_MS).toBe(604_800_000)
    expect(weekOf(Date.UTC(2027, 0, 6, 12))).toEqual({
      opensAt: MONDAY_2027_01_04,
      closesAt: Date.UTC(2027, 0, 11),
    })
  })

  it('puts the two instants around a Monday 00:00 UTC in two weeks', () => {
    const before = weekOf(MONDAY_2027_01_04 - 1)
    const at = weekOf(MONDAY_2027_01_04)
    expect(before).toEqual({ opensAt: Date.UTC(2026, 11, 28), closesAt: MONDAY_2027_01_04 })
    expect(at).toEqual({ opensAt: MONDAY_2027_01_04, closesAt: Date.UTC(2027, 0, 11) })
  })

  it('handles instants before the epoch, which was a Thursday', () => {
    expect(weekOf(0).opensAt).toBe(Date.UTC(1969, 11, 29))
    expect(weekOf(Date.UTC(1969, 11, 28, 23, 59, 59, 999)).opensAt).toBe(Date.UTC(1969, 11, 22))
  })

  it('places every instant in exactly one week that opens on a Monday at 00:00 UTC', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: Date.UTC(1900, 0, 1), max: Date.UTC(2200, 0, 1) }),
        (instant) => {
          const week = weekOf(instant)
          expect(week.opensAt).toBeLessThanOrEqual(instant)
          expect(instant).toBeLessThan(week.closesAt)
          expect(week.closesAt - week.opensAt).toBe(WEEK_MS)
          const opens = new Date(week.opensAt)
          expect(opens.getUTCDay()).toBe(1)
          expect(opens.getUTCHours()).toBe(0)
          expect(opens.getUTCMinutes()).toBe(0)
          expect(opens.getUTCSeconds()).toBe(0)
          expect(opens.getUTCMilliseconds()).toBe(0)
          expect(weekOf(week.opensAt)).toEqual(week)
          expect(weekOf(week.closesAt - 1)).toEqual(week)
          expect(weekOf(week.closesAt).opensAt).toBe(week.closesAt)
        },
      ),
    )
  })

  it('refuses an instant that is not a whole number of milliseconds', () => {
    expectDomainError(() => weekOf(1.5), 'invalid_contract_input')
    expectDomainError(() => weekOf(Number.NaN), 'invalid_contract_input')
  })
})

describe('assertContractWeek', () => {
  it('accepts a week of weekOf and refuses any other interval', () => {
    assertContractWeek(weekOf(MONDAY_2027_01_04))
    expectDomainError(
      () =>
        assertContractWeek({
          opensAt: MONDAY_2027_01_04 + 1,
          closesAt: MONDAY_2027_01_04 + WEEK_MS + 1,
        }),
      'invalid_contract_input',
    )
    expectDomainError(
      () =>
        assertContractWeek({
          opensAt: MONDAY_2027_01_04,
          closesAt: MONDAY_2027_01_04 + WEEK_MS - 1,
        }),
      'invalid_contract_input',
    )
  })
})

describe('templateOfWeek', () => {
  const at = (weeks: number) => weekOf(MONDAY_2027_01_04 + weeks * WEEK_MS)

  it('gives every template its turn, in the order of the config', () => {
    const three = [0, 1, 2, 3, 4, 5].map((weeks) => templateOfWeek(at(weeks), ['a', 'b', 'c']))

    expect(three.slice(3)).toEqual(three.slice(0, 3))
    expect(three.slice(0, 3).join('')).toMatch(/^(abc|bca|cab)$/)
    expect(templateOfWeek(at(0), ['only'])).toBe('only')
  })

  it('alternates across the epoch too', () => {
    const around = [-2, -1, 0, 1].map((weeks) =>
      templateOfWeek(weekOf(weeks * WEEK_MS), ['mars', 'moon']),
    )

    expect(around).toEqual(['mars', 'moon', 'mars', 'moon'])
  })

  it('refuses a config without a template', () => {
    expectDomainError(() => templateOfWeek(at(0), []), 'invalid_contract_input')
  })
})
