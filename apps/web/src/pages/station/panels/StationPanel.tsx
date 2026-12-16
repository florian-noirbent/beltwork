import { SidePanel } from '../../../components/SidePanel'
import { withStationEntityRenderer } from './entityRenderers'
import type { StationPanelContext, StationSlotEntity } from './types'

type StationPanelProps = {
  selectedEntity: StationSlotEntity | null
  context: StationPanelContext
  onClose: () => void
  /** Called when a pointer goes down on the backdrop, before `onClose` (`SidePanel`). */
  onBackdropPointerDown?: () => void
}

/**
 * The details panel of the station page: the panel of the selected slot's renderer, inside the
 * shared `SidePanel`, which is named after the slot.
 */
export function StationPanel({
  selectedEntity,
  context,
  onClose,
  onBackdropPointerDown,
}: StationPanelProps) {
  return (
    <SidePanel
      isOpen={selectedEntity !== null}
      label={
        selectedEntity
          ? withStationEntityRenderer(selectedEntity, (renderer, data) => renderer.getLabel(data))
          : ''
      }
      onClose={onClose}
      onBackdropPointerDown={onBackdropPointerDown}
    >
      {selectedEntity
        ? withStationEntityRenderer(selectedEntity, (renderer, data) =>
            renderer.renderPanel({ data, context }),
          )
        : null}
    </SidePanel>
  )
}
