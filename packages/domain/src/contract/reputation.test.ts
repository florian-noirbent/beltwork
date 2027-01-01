import { describe, expect, it } from 'vitest'
import { expectDomainError } from '../test-support/expect-domain-error.js'
import { reputationBonus, reputationBonusPlaces } from './reputation.js'

const RULES = { topPermille: 200, bonusPermille: 500 }

describe('reputationBonusPlaces', () => {
  it.each([
    [0, 1],
    [1, 1],
    [5, 1],
    [6, 2],
    [10, 2],
    [11, 3],
    [50, 10],
  ])('rewards, of %i contributors, the first %i', (contributors, places) => {
    expect(reputationBonusPlaces(contributors, RULES)).toBe(places)
  })

  it('never rewards more places than there are contributors, from one contributor on', () => {
    for (let contributors = 1; contributors <= 20; contributors += 1) {
      expect(
        reputationBonusPlaces(contributors, { ...RULES, topPermille: 1000 }),
      ).toBeLessThanOrEqual(contributors)
    }
  })

  it('refuses a share of nobody or of more than everybody', () => {
    for (const topPermille of [0, 1001, 0.5]) {
      expectDomainError(
        () => reputationBonusPlaces(3, { ...RULES, topPermille }),
        'invalid_contract_input',
      )
    }
  })
})

describe('reputationBonus', () => {
  it('is the share of the points earned, rounded up', () => {
    expect([1, 2, 3, 100].map((points) => reputationBonus(points, RULES))).toEqual([1, 1, 2, 50])
  })

  it('refuses a contributor without a point', () => {
    expectDomainError(() => reputationBonus(0, RULES), 'invalid_contract_input')
  })
})
