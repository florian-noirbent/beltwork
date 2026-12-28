import { SidePanel } from '../../../components/SidePanel'
import { withStationEntityRenderer } from './entityRenderers'
import type { StationPanelContext, StationSlotEntity } from './types'

type StationPanelProps = {
  selectedEntity: StationSlotEntity | null
  context: StationPanelContext
  onClose: () => void
}

export function StationPanel({ selectedEntity, context, onClose }: StationPanelProps) {
  return (
    <SidePanel
      isOpen={selectedEntity !== null}
      label={
        selectedEntity
          ? withStationEntityRenderer(selectedEntity, (renderer, data) => renderer.getLabel(data))
          : ''
      }
      onClose={onClose}
    >
      {selectedEntity
        ? withStationEntityRenderer(selectedEntity, (renderer, data) =>
            renderer.renderPanel({ data, context }),
          )
        : null}
    </SidePanel>
  )
}
