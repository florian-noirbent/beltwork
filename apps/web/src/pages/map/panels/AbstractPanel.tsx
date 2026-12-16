import { SidePanel } from '../../../components/SidePanel'
import type { MarketFeed } from '../../../features/market/useMarketFeed'
import type { MapElement, MapPanelContext } from '../../../types/app'
import { withMapEntityRenderer } from './entityRenderers'

type AbstractPanelProps = {
  selectedElement: MapElement | null
  onClose: () => void
  /** Called when a pointer goes down on the backdrop, before `onClose` (`SidePanel`). */
  onBackdropPointerDown?: () => void
  /** The market feed of the map page, for the panel of a hub. */
  market: MarketFeed
}

/**
 * The details panel of the map page: the panel of the selected element's renderer, inside the
 * shared `SidePanel`, which is named after the element.
 */
export function AbstractPanel({
  selectedElement,
  onClose,
  onBackdropPointerDown,
  market,
}: AbstractPanelProps) {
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
      onBackdropPointerDown={onBackdropPointerDown}
    >
      {selectedElement
        ? withMapEntityRenderer(selectedElement, (renderer, data) =>
            renderer.renderPanel({ data, context }),
          )
        : null}
    </SidePanel>
  )
}
