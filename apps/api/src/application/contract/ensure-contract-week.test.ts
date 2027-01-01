import { weekOf } from '@beltwork/domain'
import { describe, expect, it } from 'vitest'
import type {
  ContractRepository,
  LeaderboardEntry,
  NewContract,
  StoredContract,
  StoredContractWeek,
} from '../ports/contract-repository.js'
import type { PlayerActivity } from '../ports/player-activity.js'
import type { PlayerReputations, ReputationGain } from '../ports/player-reputations.js'
import type { ContractWeekRules } from './contract-rules.js'
import { ensureContractWeekInTransaction, toPredecessorContract } from './ensure-contract-week.js'

/**
 * The order of the steps against an in-memory store. `services/contract-week.test.ts` covers the
 * Postgres adapters, the sizing and the concurrency.
 */

const WEEK = weekOf(Date.parse('2026-12-16T12:00:00.000Z'))
const WEEK_MS = WEEK.closesAt - WEEK.opensAt
const PATH = { entry: { x: 0, y: 1 }, exit: { x: 2, y: 3 } }

const RULES: ContractWeekRules = {
  cyclerSeed: 'unit',
  edgeMarginPermille: 100,
  worldBounds: { minX: 0, maxX: 1_000, minY: 0, maxY: 1_000 },
  minDailyActivePlayers: 1,
  reputationBonus: { topPermille: 200, bonusPermille: 500 },
  operators: new Map([['mars', 'mars']]),
  templates: [
    {
      hubId: 'mars',
      resourceId: 'parts',
      baseBudgetCredits: 70_000,
      priceRange: { minCredits: 500, maxCredits: 2_000 },
      controller: { seedPriceCredits: 1_000, targetFillPermille: 850, maxStepPermille: 1_250 },
    },
  ],
}

/** Records its calls in order. */
function fakeStore(
  weeks: StoredContractWeek[],
  countedPlayerDays = 0,
  closed: { contract: StoredContract; board: LeaderboardEntry[] } | null = null,
) {
  const calls: string[] = []
  const awarded: ReputationGain[] = []
  const inserted: NewContract[] = []
  const contractRepository: ContractRepository<'tx'> = {
    ensureContractAccount: () => Promise.reject(new Error('not used')),
    lockWeek: (_tx, id) => {
      calls.push(`lock ${id}`)
      return Promise.resolve(weeks.some((week) => week.id === id))
    },
    findWeek: (_tx, opensAt) => {
      calls.push('findWeek')
      return Promise.resolve(weeks.find((week) => week.opensAt === opensAt) ?? null)
    },
    findLatestWeekBefore: (_tx, opensAt) => {
      calls.push('findLatestWeekBefore')
      const before = weeks.filter((week) => week.opensAt < opensAt)
      return Promise.resolve(before.at(-1) ?? null)
    },
    hasWeekAfter: (_tx, opensAt) => {
      calls.push('hasWeekAfter')
      return Promise.resolve(weeks.some((week) => week.opensAt > opensAt))
    },
    insertWeek: (_tx, week) => {
      calls.push('insertWeek')
      weeks.push({ id: 'new', ...week })
      return Promise.resolve('new')
    },
    insertContract: (_tx, contract) => {
      calls.push('insertContract')
      inserted.push(contract)
      const stored: StoredContract = { id: 'c', ...contract, committedUnits: 0, filledAt: null }
      return Promise.resolve(stored)
    },
    findPredecessorContract: () => {
      calls.push('findPredecessorContract')
      return Promise.resolve(null)
    },
    findWeekById: () => Promise.reject(new Error('not used')),
    listContracts: (_tx, weekId) => {
      calls.push(`listContracts ${weekId}`)
      return Promise.resolve(closed === null ? [] : [closed.contract])
    },
    findContract: () => Promise.reject(new Error('not used')),
    findContracts: () => Promise.reject(new Error('not used')),
    recordDelivery: () => Promise.reject(new Error('not used')),
    addContribution: () => Promise.reject(new Error('not used')),
    findContribution: () => Promise.reject(new Error('not used')),
    listDeliveredContractsClosedIn: () => Promise.reject(new Error('not used')),
    readLeaderboard: (_tx, _contractId, { offset, limit }) => {
      const board = closed?.board ?? []
      return Promise.resolve({
        totalContributors: board.length,
        entries: board.slice(offset, offset + limit),
      })
    },
    recordReputationBonuses: (_tx, contractId) => {
      calls.push(`recordReputationBonuses ${contractId}`)
      return Promise.resolve()
    },
  }
  const playerActivity: PlayerActivity<'tx'> = {
    countRegisteredPlayerDays: (_tx, range) => {
      calls.push(`count ${String(range.fromDay)}..${String(range.toDay)}`)
      return Promise.resolve(countedPlayerDays)
    },
  }
  const playerReputations: PlayerReputations<'tx'> = {
    find: () => Promise.reject(new Error('not used')),
    add: (_tx, operator, gains) => {
      calls.push(`add ${operator}`)
      awarded.push(...gains)
      return Promise.resolve()
    },
  }
  return {
    store: { contractRepository, playerActivity, playerReputations },
    calls,
    inserted,
    awarded,
  }
}

describe('ensureContractWeekInTransaction', () => {
  it('locks the predecessor week before it inserts the new one, then counts the seven days before it once', async () => {
    const previous = {
      id: 'previous',
      opensAt: WEEK.opensAt - WEEK_MS,
      closesAt: WEEK.opensAt,
      path: PATH,
    }
    const { store, calls, inserted } = fakeStore([previous], 14)

    const outcome = await ensureContractWeekInTransaction('tx', store, RULES, WEEK)

    expect(outcome.kind).toBe('created')
    expect(calls).toEqual([
      'findWeek',
      'findLatestWeekBefore',
      'lock previous',
      'hasWeekAfter',
      'insertWeek',
      'listContracts previous',
      `count ${String(WEEK.opensAt - WEEK_MS)}..${String(WEEK.opensAt)}`,
      'findPredecessorContract',
      'insertContract',
    ])
    expect(inserted).toEqual([
      {
        contractWeekId: 'new',
        hubId: 'mars',
        resourceId: 'parts',
        rewardPerUnit: 1_000,
        demandUnits: 140,
        budgetCredits: 140_000,
        activePlayerDays: 14,
      },
    ])
  })

  it('gives the top contributors of the week before their bonus, and the place of a deleted player to nobody', async () => {
    const previous = {
      id: 'previous',
      opensAt: WEEK.opensAt - WEEK_MS,
      closesAt: WEEK.opensAt,
      path: PATH,
    }
    const contract: StoredContract = {
      id: 'closed',
      contractWeekId: 'previous',
      hubId: 'mars',
      resourceId: 'parts',
      rewardPerUnit: 1_000,
      demandUnits: 100,
      budgetCredits: 100_000,
      activePlayerDays: 7,
      committedUnits: 78,
      filledAt: null,
    }
    const board = [25, 21, 15, 9, 7, 1].map((units, index) => ({
      rank: index + 1,
      playerId: index === 0 ? null : `p${String(index)}`,
      displayName: null,
      units,
      reachedAt: 0,
      reputationBonus: 0,
    }))
    const { store, calls, awarded } = fakeStore([previous], 14, { contract, board })

    await ensureContractWeekInTransaction('tx', store, RULES, WEEK)

    // A fifth of six, rounded up, is two places.
    expect(awarded).toEqual([{ playerId: 'p1', points: 10_500 }])
    expect(calls.slice(calls.indexOf('insertWeek'))).toEqual([
      'insertWeek',
      'listContracts previous',
      'add mars',
      'recordReputationBonuses closed',
      `count ${String(WEEK.opensAt - WEEK_MS)}..${String(WEEK.opensAt)}`,
      'findPredecessorContract',
      'insertContract',
    ])
  })

  it('returns an existing week without a lock, and stops before the insert when a later week exists', async () => {
    const existing = { id: 'existing', ...WEEK, path: PATH }
    const found = fakeStore([existing])
    expect(await ensureContractWeekInTransaction('tx', found.store, RULES, WEEK)).toEqual({
      kind: 'existing',
      week: existing,
    })
    expect(found.calls).toEqual(['findWeek'])

    const later = {
      id: 'later',
      opensAt: WEEK.closesAt,
      closesAt: WEEK.closesAt + WEEK_MS,
      path: PATH,
    }
    const superseded = fakeStore([later])
    expect(await ensureContractWeekInTransaction('tx', superseded.store, RULES, WEEK)).toEqual({
      kind: 'superseded',
    })
    expect(superseded.calls).toEqual(['findWeek', 'findLatestWeekBefore', 'hasWeekAfter'])
  })
})

describe('toPredecessorContract', () => {
  it('gives the fill time from the opening of the predecessor week, or null when it was not filled', () => {
    const stored = {
      id: 'c',
      contractWeekId: 'w',
      hubId: 'mars',
      resourceId: 'parts',
      rewardPerUnit: 1_000,
      demandUnits: 10,
      budgetCredits: 10_000,
      activePlayerDays: 7,
      committedUnits: 10,
      filledAt: WEEK.opensAt + 5_000,
      weekOpensAt: WEEK.opensAt,
    }

    expect(toPredecessorContract(stored)).toEqual({
      rewardPerUnit: 1_000,
      demandUnits: 10,
      committedUnits: 10,
      filledAfterMs: 5_000,
    })
    expect(
      toPredecessorContract({ ...stored, committedUnits: 4, filledAt: null }).filledAfterMs,
    ).toBeNull()
  })
})
