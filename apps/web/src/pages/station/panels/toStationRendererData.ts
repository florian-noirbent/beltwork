import type { BuildingPanelData, StationSlotEntity } from './types'

type EmptySlotEntity = Extract<StationSlotEntity, { kind: 'empty_slot' }>
type BuildingSlotEntity = Extract<StationSlotEntity, { kind: 'building_slot' }>

type SlotFootprint = {
  slotIndex: number
  width: number
  height: number
}

export type EmptySlotRendererData = SlotFootprint

export type BuildingSlotRendererData = SlotFootprint & BuildingPanelData

export function toEmptySlotRendererData(entity: EmptySlotEntity): EmptySlotRendererData {
  return {
    slotIndex: entity.slot.slotIndex,
    width: entity.slot.width,
    height: entity.slot.height,
  }
}

export function toBuildingSlotRendererData(entity: BuildingSlotEntity): BuildingSlotRendererData {
  return {
    buildingId: entity.building.id,
    slotIndex: entity.slot.slotIndex,
    width: entity.slot.width,
    height: entity.slot.height,
    buildingType: entity.building.type,
    buildingName: entity.presentation.name,
    level: entity.building.level,
    status: entity.building.status,
    factoryJob: entity.building.factoryJob,
    upgradeStartedAt: entity.building.upgradeStartedAt,
    upgradeFinishAt: entity.building.upgradeFinishAt,
    nextLevel: entity.building.nextLevel,
  }
}
