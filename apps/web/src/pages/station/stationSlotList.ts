import { t } from '@lingui/core/macro'
import type { CanvasElementListItem } from '../../components/CanvasElementList'
import { withStationEntityRenderer } from './panels/entityRenderers'
import type { StationSlotEntity } from './panels/types'

export const CONTROL_TOWER_KEY = 'control-tower'

export function controlTowerLabel(isHelpReady: boolean): string {
  return isHelpReady ? t`Control tower: a help crate is ready to pick` : t`Control tower`
}

/**
 * The buildings first, then the empty slots, named as the canvas names them. The key is the slot
 * index. The control tower comes last, and is left out while buildings are swapped (`null`).
 */
export function stationSlotListItems(
  entities: readonly StationSlotEntity[],
  tower: { isHelpReady: boolean } | null,
): CanvasElementListItem[] {
  const slots = [...entities]
    .sort(
      (left, right) =>
        kindOrder(left) - kindOrder(right) || left.slot.slotIndex - right.slot.slotIndex,
    )
    .map((entity) => ({
      key: String(entity.slot.slotIndex),
      label: withStationEntityRenderer(entity, (renderer, data) => renderer.getLabel(data)),
      group: entity.kind === 'building_slot' ? t`Buildings` : t`Empty slots`,
    }))
  return tower === null
    ? slots
    : [
        ...slots,
        {
          key: CONTROL_TOWER_KEY,
          label: controlTowerLabel(tower.isHelpReady),
          group: t`Control tower`,
        },
      ]
}

function kindOrder(entity: StationSlotEntity): number {
  return entity.kind === 'building_slot' ? 0 : 1
}
