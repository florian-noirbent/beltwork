import { useMemo } from 'react'
import { buildingLevelIcon } from '../../features/catalog/catalog'
import { useCatalog } from '../../features/catalog/useCatalog'
import { useStation } from '../../features/station/useStation'
import type { StationSlotEntity } from './panels/types'
import { stationSlotLayout } from './slotLayout'
import { withPendingMove, type PendingMove } from './useBuildingSwap'

/** Every slot of the station, with the building on it, or on its way to it. */
export function useStationEntities(pendingMove: PendingMove | null = null): StationSlotEntity[] {
  const { buildings } = useStation()
  const catalog = useCatalog()

  return useMemo(() => {
    const buildingBySlotIndex = new Map(
      withPendingMove(buildings, pendingMove).map((building) => [building.slotIndex, building]),
    )
    return stationSlotLayout.map((slot) => {
      const building = buildingBySlotIndex.get(slot.slotIndex)
      if (!building) {
        return {
          kind: 'empty_slot',
          slot,
        }
      }

      return {
        kind: 'building_slot',
        slot,
        building,
        presentation: {
          name: catalog.buildings.name(building.type),
          ...buildingLevelIcon(catalog, building.type, building.level),
        },
      }
    })
  }, [buildings, catalog, pendingMove])
}

/**
 * The slot of the building of this type, or the first empty one, to build it, while the station has
 * no such building.
 */
export function findSlotOfBuildingType(
  entities: readonly StationSlotEntity[],
  buildingType: string,
): { entity: StationSlotEntity | null; isMissing: boolean } {
  const built = entities.find(
    (entity) => entity.kind === 'building_slot' && entity.building.type === buildingType,
  )
  return {
    entity: built ?? entities.find((entity) => entity.kind === 'empty_slot') ?? null,
    isMissing: built === undefined,
  }
}
