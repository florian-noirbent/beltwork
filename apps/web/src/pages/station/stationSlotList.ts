import type { CanvasElementListItem } from '../../components/CanvasElementList'
import { withStationEntityRenderer } from './panels/entityRenderers'
import type { StationSlotEntity } from './panels/types'

/**
 * The buildings first, then the empty slots, named as the canvas names them. The key is the slot
 * index.
 */
export function stationSlotListItems(
  entities: readonly StationSlotEntity[],
): CanvasElementListItem[] {
  return [...entities]
    .sort(
      (left, right) =>
        kindOrder(left) - kindOrder(right) || left.slot.slotIndex - right.slot.slotIndex,
    )
    .map((entity) => ({
      key: String(entity.slot.slotIndex),
      label: withStationEntityRenderer(entity, (renderer, data) => renderer.getLabel(data)),
      group: entity.kind === 'building_slot' ? 'Buildings' : 'Empty slots',
    }))
}

function kindOrder(entity: StationSlotEntity): number {
  return entity.kind === 'building_slot' ? 0 : 1
}
