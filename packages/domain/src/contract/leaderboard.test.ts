import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { expectDomainError } from '../test-support/expect-domain-error.js'
import { rankContributions, type ContractContribution } from './leaderboard.js'

describe('rankContributions', () => {
  it('ranks by units, then by the earlier reachedAt, then by player id', () => {
    const ranked = rankContributions([
      { playerId: 'cal', units: 10, reachedAt: 5 },
      { playerId: 'ada', units: 40, reachedAt: 9 },
      { playerId: 'bea', units: 10, reachedAt: 3 },
      { playerId: 'ben', units: 10, reachedAt: 5 },
    ])
    expect(ranked.map(({ playerId, rank }) => [rank, playerId])).toEqual([
      [1, 'ada'],
      [2, 'bea'],
      [3, 'ben'],
      [4, 'cal'],
    ])
  })

  it('refuses units below 1 and times that are not whole', () => {
    expectDomainError(
      () => rankContributions([{ playerId: 'ada', units: 0, reachedAt: 1 }]),
      'invalid_contract_input',
    )
    expectDomainError(
      () => rankContributions([{ playerId: 'ada', units: 1, reachedAt: 0.5 }]),
      'invalid_contract_input',
    )
  })

  it('is a total order that does not depend on the input order', async () => {
    const contributions = fc.uniqueArray(
      fc.record({
        playerId: fc.string({ maxLength: 6 }),
        units: fc.integer({ min: 1, max: 5 }),
        reachedAt: fc.integer({ min: 0, max: 5 }),
      }),
      { selector: (contribution) => contribution.playerId, maxLength: 30 },
    )
    await fc.assert(
      fc.property(
        contributions.chain((list) =>
          fc.shuffledSubarray(list, { minLength: list.length }).map((shuffled) => ({
            list,
            shuffled,
          })),
        ),
        ({ list, shuffled }) => {
          const ranked = rankContributions(list)
          expect(rankContributions(shuffled)).toEqual(ranked)
          expect(ranked.map(({ rank }) => rank)).toEqual(list.map((_, index) => index + 1))
          for (let index = 1; index < ranked.length; index += 1) {
            expect(isBefore(ranked[index - 1]!, ranked[index]!)).toBe(true)
          }
        },
      ),
    )
  })
})

function isBefore(one: ContractContribution, other: ContractContribution): boolean {
  if (one.units !== other.units) {
    return one.units > other.units
  }
  if (one.reachedAt !== other.reachedAt) {
    return one.reachedAt < other.reachedAt
  }
  return one.playerId < other.playerId
}
