import { SidePanel } from '../../../components/SidePanel'
import type { MapElement, MapPanelContext } from '../../../types/app'
import { withMapEntityRenderer } from './entityRenderers'

type AbstractPanelProps = {
  selectedElement: MapElement | null
  onClose: () => void
} & Pick<MapPanelContext, 'market' | 'onHelpSent'>

export function AbstractPanel({
  selectedElement,
  onClose,
  market,
  onHelpSent,
}: AbstractPanelProps) {
  const context: MapPanelContext = {
    onClose,
    market,
    onHelpSent,
  }

  return (
    <SidePanel
      isOpen={selectedElement !== null}
      label={
        selectedElement
          ? withMapEntityRenderer(selectedElement, (renderer, data) => renderer.getLabel(data))
          : ''
      }
      onClose={onClose}
    >
      {selectedElement
        ? withMapEntityRenderer(selectedElement, (renderer, data) =>
            renderer.renderPanel({ data, context }),
          )
        : null}
    </SidePanel>
  )
}
