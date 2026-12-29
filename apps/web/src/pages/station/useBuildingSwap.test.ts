import { describe, expect, it } from 'vitest'
import { withPendingMove } from './useBuildingSwap'

describe('withPendingMove', () => {
  const buildings = [
    { id: 'a', slotIndex: 1 },
    { id: 'b', slotIndex: 5 },
  ]

  it('moves the building, and gives its old slot to the one it replaces', () => {
    expect(withPendingMove(buildings, { buildingId: 'a', slotIndex: 7 })).toEqual([
      { id: 'a', slotIndex: 7 },
      { id: 'b', slotIndex: 5 },
    ])
    expect(withPendingMove(buildings, { buildingId: 'a', slotIndex: 5 })).toEqual([
      { id: 'a', slotIndex: 5 },
      { id: 'b', slotIndex: 1 },
    ])
  })

  it('changes nothing without a move, after it, or for a building that is gone', () => {
    expect(withPendingMove(buildings, null)).toBe(buildings)
    expect(withPendingMove(buildings, { buildingId: 'c', slotIndex: 5 })).toBe(buildings)
    expect(withPendingMove(buildings, { buildingId: 'b', slotIndex: 5 })).toEqual(buildings)
  })
})
