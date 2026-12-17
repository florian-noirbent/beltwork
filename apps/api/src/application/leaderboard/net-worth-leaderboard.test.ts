import { NET_WORTH_LEADERBOARD_TOP_SIZE } from '@beltwork/contracts'
import { describe, expect, it } from 'vitest'
import type {
  NetWorthBoardReader,
  StoredNetWorthBoard,
  StoredNetWorthStanding,
} from '../ports/station-net-worths.js'
import { readNetWorthLeaderboard, toNetWorthLeaderboardResponse } from './net-worth-leaderboard.js'

function standing(playerId: string, credits: number, inventoryCredits = 0): StoredNetWorthStanding {
  return {
    playerId,
    displayName: `Pilot ${playerId}`,
    credits,
    inventoryCredits,
    freighterCargoCredits: 0,
    buildingsCredits: 0,
    totalCredits: credits + inventoryCredits,
  }
}

describe('readNetWorthLeaderboard', () => {
  it('reads the top of the board size and the caller, and dates the board at the read', async () => {
    const reads: Array<[string, number]> = []
    const reader: NetWorthBoardReader = {
      read: (playerId, topSize) => {
        reads.push([playerId, topSize])
        return Promise.resolve({ playerCount: 0, top: [], own: null })
      },
    }

    const response = await readNetWorthLeaderboard(reader, 'caller', 1_234)

    expect(reads).toEqual([['caller', NET_WORTH_LEADERBOARD_TOP_SIZE]])
    expect(response).toEqual({
      computed_at: '1970-01-01T00:00:01.234Z',
      player_count: 0,
      entries: [],
      own: null,
    })
  })
})

describe('toNetWorthLeaderboardResponse', () => {
  it('ranks the top with shared ranks and marks the caller, and gives their row with its parts', () => {
    const board: StoredNetWorthBoard = {
      playerCount: 4,
      top: [standing('a', 0, 200), standing('b', 10), standing('c', 10), standing('d', 5)],
      own: { ...standing('c', 10), rank: 2 },
    }

    expect(toNetWorthLeaderboardResponse(board, 'c', 0)).toEqual({
      computed_at: '1970-01-01T00:00:00.000Z',
      player_count: 4,
      entries: [
        { rank: 1, display_name: 'Pilot a', net_worth_credits: 200, is_own: false },
        { rank: 2, display_name: 'Pilot b', net_worth_credits: 10, is_own: false },
        { rank: 2, display_name: 'Pilot c', net_worth_credits: 10, is_own: true },
        { rank: 4, display_name: 'Pilot d', net_worth_credits: 5, is_own: false },
      ],
      own: {
        rank: 2,
        display_name: 'Pilot c',
        net_worth_credits: 10,
        credits: 10,
        inventory_credits: 0,
        freighter_cargo_credits: 0,
        buildings_credits: 0,
      },
    })
  })

  it("gives the caller's row from the read when they are below the top", () => {
    const board: StoredNetWorthBoard = {
      playerCount: 80,
      top: [standing('a', 30)],
      own: { ...standing('z', 1, 4), rank: 77 },
    }

    const response = toNetWorthLeaderboardResponse(board, 'z', 0)

    expect(response.player_count).toBe(80)
    expect(response.entries.some((entry) => entry.is_own)).toBe(false)
    expect(response.own).toMatchObject({ rank: 77, net_worth_credits: 5, inventory_credits: 4 })
  })

  it('gives no row of the caller when they are not on the board', () => {
    const board: StoredNetWorthBoard = { playerCount: 1, top: [standing('a', 1)], own: null }
    expect(toNetWorthLeaderboardResponse(board, 'newcomer', 0).own).toBeNull()
  })
})
