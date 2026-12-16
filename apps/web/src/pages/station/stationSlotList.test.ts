import { describe, expect, it } from 'vitest'
import type { StationSlotEntity } from './panels/types'
import { stationSlotListItems } from './stationSlotList'

const slot = (slotIndex: number) => ({ slotIndex, x: 0, y: 0, width: 220, height: 160 })

const emptySlot = (slotIndex: number): StationSlotEntity => ({
  kind: 'empty_slot',
  slot: slot(slotIndex),
})

const buildingSlot = (slotIndex: number, name: string, level: number): StationSlotEntity => ({
  kind: 'building_slot',
  slot: slot(slotIndex),
  building: {
    id: `building-${slotIndex}`,
    type: 'storage',
    level,
    status: 'idle',
    upgradeStartedAt: null,
    upgradeFinishAt: null,
    slotIndex,
    factoryJob: null,
    nextLevel: null,
  },
  presentation: { name, iconPath: '/icon.png' },
})

describe('stationSlotListItems', () => {
  it('lists the buildings before the empty slots, each in the order of its slot', () => {
    const entities = [
      emptySlot(4),
      buildingSlot(3, 'Storage', 2),
      emptySlot(1),
      buildingSlot(2, 'Fusion Reactor', 1),
    ]

    expect(stationSlotListItems(entities)).toEqual([
      { key: '2', label: 'Fusion Reactor (L1)', group: 'Buildings' },
      { key: '3', label: 'Storage (L2)', group: 'Buildings' },
      { key: '1', label: 'Empty slot #1', group: 'Empty slots' },
      { key: '4', label: 'Empty slot #4', group: 'Empty slots' },
    ])
  })

  it('leaves the entities it was given in their order', () => {
    const entities = [emptySlot(2), emptySlot(1)]
    stationSlotListItems(entities)

    expect(entities.map((entity) => entity.slot.slotIndex)).toEqual([2, 1])
  })
})
