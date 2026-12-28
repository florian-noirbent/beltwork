import { SidePanel } from '../../../components/SidePanel'
import type { MarketFeed } from '../../../features/market/useMarketFeed'
import type { MapElement, MapPanelContext } from '../../../types/app'
import { withMapEntityRenderer } from './entityRenderers'

type AbstractPanelProps = {
  selectedElement: MapElement | null
  onClose: () => void
  /** For the panel of a hub. */
  market: MarketFeed
}

export function AbstractPanel({ selectedElement, onClose, market }: AbstractPanelProps) {
  const context: MapPanelContext = {
    onClose,
    market,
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
