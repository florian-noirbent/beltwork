import type { BuildingPanelData, StationSlotEntity } from './types'

type EmptySlotEntity = Extract<StationSlotEntity, { kind: 'empty_slot' }>
type BuildingSlotEntity = Extract<StationSlotEntity, { kind: 'building_slot' }>

export type EmptySlotRendererData = {
  slotIndex: number
}

export type BuildingSlotRendererData = BuildingPanelData

export function toEmptySlotRendererData(entity: EmptySlotEntity): EmptySlotRendererData {
  return {
    slotIndex: entity.slot.slotIndex,
  }
}

export function toBuildingSlotRendererData(entity: BuildingSlotEntity): BuildingSlotRendererData {
  return {
    buildingId: entity.building.id,
    slotIndex: entity.slot.slotIndex,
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
