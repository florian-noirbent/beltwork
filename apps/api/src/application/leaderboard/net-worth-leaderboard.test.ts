import { NET_WORTH_LEADERBOARD_TOP_SIZE } from '@beltwork/contracts'
import { constructionCost } from '@beltwork/domain'
import { describe, expect, it } from 'vitest'
import { testGameCatalog } from '../../test/testGameConfig.js'
import type { PlayerHoldings } from '../ports/net-worth-holdings.js'
import {
  computeNetWorthBoard,
  netWorthValuationFromCatalog,
  toNetWorthLeaderboardResponse,
} from './net-worth-leaderboard.js'

const valuation = {
  resourceValues: new Map([['metals', 100]]),
  buildingCurves: new Map(),
}

function holdings(playerId: string, walletCredits: number): PlayerHoldings {
  return {
    playerId,
    displayName: `Pilot ${playerId}`,
    walletCredits,
    transitCredits: 0,
    inventory: {},
    freighterCargo: {},
    buildings: [],
  }
}

async function boardOf(players: PlayerHoldings[]) {
  return computeNetWorthBoard(
    { holdings: { readAll: () => Promise.resolve(players) }, valuation },
    0,
  )
}

describe('netWorthValuationFromCatalog', () => {
  it('values every resource at its base value and keeps every building curve', () => {
    const fromCatalog = netWorthValuationFromCatalog(testGameCatalog)
    for (const resource of testGameCatalog.config.resources.resources) {
      expect(fromCatalog.resourceValues.get(resource.id)).toBe(resource.base_value_credits)
    }
    for (const building of testGameCatalog.config.buildings.buildings) {
      const curve = fromCatalog.buildingCurves.get(building.id)
      expect(curve && constructionCost(curve, 2)).toEqual(constructionCost(building, 2))
    }
  })
})

describe('computeNetWorthBoard', () => {
  it('counts and ranks every player, at the time it is given', async () => {
    const board = await computeNetWorthBoard(
      {
        holdings: {
          readAll: () =>
            Promise.resolve([
              holdings('b', 10),
              { ...holdings('a', 0), inventory: { metals: 2 } },
              holdings('c', 10),
            ]),
        },
        valuation,
      },
      1_234,
    )

    expect(board.computedAt).toBe(1_234)
    expect(
      board.entries.map(({ playerId, rank, totalCredits }) => [rank, playerId, totalCredits]),
    ).toEqual([
      [1, 'a', 200],
      [2, 'b', 10],
      [2, 'c', 10],
    ])
    expect(board.entries[0]).toMatchObject({
      displayName: 'Pilot a',
      inventoryCredits: 200,
      credits: 0,
    })
  })
})

describe('toNetWorthLeaderboardResponse', () => {
  it('marks the caller in the top and gives their row with its parts', async () => {
    const board = await boardOf([
      holdings('a', 30),
      { ...holdings('b', 5), inventory: { metals: 1 } },
    ])

    expect(toNetWorthLeaderboardResponse(board, 'b')).toEqual({
      computed_at: '1970-01-01T00:00:00.000Z',
      player_count: 2,
      entries: [
        { rank: 1, display_name: 'Pilot b', net_worth_credits: 105, is_own: true },
        { rank: 2, display_name: 'Pilot a', net_worth_credits: 30, is_own: false },
      ],
      own: {
        rank: 1,
        display_name: 'Pilot b',
        net_worth_credits: 105,
        credits: 5,
        inventory_credits: 100,
        freighter_cargo_credits: 0,
        buildings_credits: 0,
      },
    })
  })

  it("shows only the top, and the caller's row wherever it stands", async () => {
    const players = Array.from({ length: NET_WORTH_LEADERBOARD_TOP_SIZE + 5 }, (_, index) =>
      holdings(`p${String(index).padStart(3, '0')}`, 1_000 - index),
    )
    const board = await boardOf(players)
    const last = players.at(-1)?.playerId ?? ''

    const response = toNetWorthLeaderboardResponse(board, last)

    expect(response.player_count).toBe(players.length)
    expect(response.entries).toHaveLength(NET_WORTH_LEADERBOARD_TOP_SIZE)
    expect(response.entries.some((entry) => entry.is_own)).toBe(false)
    expect(response.own?.rank).toBe(players.length)
  })

  it('gives no row of the caller when they are not on the board', async () => {
    const board = await boardOf([holdings('a', 1)])
    expect(toNetWorthLeaderboardResponse(board, 'newcomer').own).toBeNull()
  })
})
