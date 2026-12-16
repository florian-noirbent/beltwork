import { weekOf } from '@beltwork/domain'
import { describe, expect, it } from 'vitest'
import type {
  ContractRepository,
  NewContract,
  StoredContract,
  StoredContractWeek,
} from '../ports/contract-repository.js'
import type { PlayerActivity } from '../ports/player-activity.js'
import type { ContractWeekRules } from './contract-rules.js'
import { ensureContractWeekInTransaction, toPredecessorContract } from './ensure-contract-week.js'

/**
 * Unit tests of the order of the steps of `ensureContractWeekInTransaction` against an in-memory
 * store. The Postgres adapters, the sizing and the concurrency are covered by
 * `services/contract-week.test.ts`.
 */

const WEEK = weekOf(Date.parse('2026-12-16T12:00:00.000Z'))
const WEEK_MS = WEEK.closesAt - WEEK.opensAt
const PATH = { entry: { x: 0, y: 1 }, exit: { x: 2, y: 3 } }

const RULES: ContractWeekRules = {
  cyclerSeed: 'unit',
  edgeMarginPermille: 100,
  worldBounds: { minX: 0, maxX: 1_000, minY: 0, maxY: 1_000 },
  minDailyActivePlayers: 1,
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

/** An in-memory store that records the calls it receives, in order. */
function fakeStore(weeks: StoredContractWeek[], countedPlayerDays = 0) {
  const calls: string[] = []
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
    listContracts: () => Promise.reject(new Error('not used')),
    findContract: () => Promise.reject(new Error('not used')),
    findContracts: () => Promise.reject(new Error('not used')),
    recordDelivery: () => Promise.reject(new Error('not used')),
    addContribution: () => Promise.reject(new Error('not used')),
    findContribution: () => Promise.reject(new Error('not used')),
    listDeliveredContractsClosedIn: () => Promise.reject(new Error('not used')),
    readLeaderboard: () => Promise.reject(new Error('not used')),
  }
  const playerActivity: PlayerActivity<'tx'> = {
    countRegisteredPlayerDays: (_tx, range) => {
      calls.push(`count ${String(range.fromDay)}..${String(range.toDay)}`)
      return Promise.resolve(countedPlayerDays)
    },
  }
  return { store: { contractRepository, playerActivity }, calls, inserted }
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
