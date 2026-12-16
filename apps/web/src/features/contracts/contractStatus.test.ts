import { describe, expect, it } from 'vitest'
import {
  canDeliver,
  contractChange,
  contractState,
  contractsUnlocked,
  stationGate,
  weekTimeLeftMs,
} from './contractStatus'

const WEEK = { current: true, closesAtMs: 1_000_000 }

describe('contractState', () => {
  it('is open while the demand is not reached and the current week runs', () => {
    expect(contractState({ committedUnits: 10, demandUnits: 800 }, WEEK, 999_999)).toBe('open')
  })

  it('is filled once the demand is reached, also after the week', () => {
    expect(contractState({ committedUnits: 800, demandUnits: 800 }, WEEK, 10)).toBe('filled')
    expect(
      contractState({ committedUnits: 800, demandUnits: 800 }, { ...WEEK, current: false }, 10),
    ).toBe('filled')
  })

  it('is closed at the end of the week and for a past week', () => {
    expect(contractState({ committedUnits: 10, demandUnits: 800 }, WEEK, 1_000_000)).toBe('closed')
    expect(
      contractState({ committedUnits: 10, demandUnits: 800 }, { ...WEEK, current: false }, 10),
    ).toBe('closed')
  })
})

describe('weekTimeLeftMs', () => {
  it('counts down to the close and stops at zero', () => {
    expect(weekTimeLeftMs(WEEK, 400_000)).toBe(600_000)
    expect(weekTimeLeftMs(WEEK, 2_000_000)).toBe(0)
  })
})

describe('contractChange', () => {
  it('gives the direction of the reward and of the demand from the week before', () => {
    expect(
      contractChange({
        rewardPerUnitCredits: 3_000,
        demandUnits: 800,
        previous: { rewardPerUnitCredits: 2_400, demandUnits: 1_000 },
      }),
    ).toEqual({
      reward: { previous: 2_400, direction: 'up' },
      demand: { previous: 1_000, direction: 'down' },
    })
    expect(
      contractChange({
        rewardPerUnitCredits: 2_000,
        demandUnits: 1_200,
        previous: { rewardPerUnitCredits: 2_400, demandUnits: 1_200 },
      }),
    ).toEqual({
      reward: { previous: 2_400, direction: 'down' },
      demand: { previous: 1_200, direction: 'same' },
    })
  })

  it('is null for a first contract', () => {
    expect(contractChange({ rewardPerUnitCredits: 1, demandUnits: 1, previous: null })).toBeNull()
  })
})

describe('the gate', () => {
  it('opens contracts at the level the API reports', () => {
    expect(contractsUnlocked(4, 5)).toBe(false)
    expect(contractsUnlocked(5, 5)).toBe(true)
  })

  it('counts with the higher of the stored level and the station snapshot', () => {
    const gate = { minTradeDockLevel: 5, tradeDockLevel: 4 }
    expect(stationGate(gate, [{ type: 'trade_dock', level: 5 }])).toEqual({
      tradeDockLevel: 5,
      minTradeDockLevel: 5,
      unlocked: true,
    })
    expect(stationGate(gate, [])).toMatchObject({ tradeDockLevel: 4, unlocked: false })
  })
})

describe('canDeliver', () => {
  it('needs an open contract, the gate and an instant no later than the last one', () => {
    expect(canDeliver('open', true, 500, 500)).toBe(true)
    expect(canDeliver('open', true, 500, 501)).toBe(false)
    expect(canDeliver('open', true, null, 0)).toBe(false)
    expect(canDeliver('open', false, 500, 0)).toBe(false)
    expect(canDeliver('filled', true, 500, 0)).toBe(false)
    expect(canDeliver('closed', true, 500, 0)).toBe(false)
  })
})
