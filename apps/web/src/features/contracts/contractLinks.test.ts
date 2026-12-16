import { describe, expect, it } from 'vitest'
import { contractDeliveryPath, contractWeekParam, pastWeekOpenings } from './contractLinks'

describe('contract links', () => {
  it('opens the trip builder for the cycler with a contract', () => {
    expect(contractDeliveryPath('abc')).toBe('/market?destination=cycler&contract=abc')
  })

  it('names a week by the UTC date of its Monday, and offers the weeks before the current one', () => {
    const monday = Date.parse('2027-01-04T00:00:00.000Z')

    expect(contractWeekParam(monday)).toBe('2027-01-04')
    expect(
      pastWeekOpenings(Date.parse('2027-01-06T12:00:00.000Z'), 2).map(contractWeekParam),
    ).toEqual(['2026-12-28', '2026-12-21'])
  })
})
