import type { MarketFeed } from '../../../features/market/useMarketFeed'
import type { MapElement, MapPanelContext } from '../../../types/app'
import { withMapEntityRenderer } from './entityRenderers'

type AbstractPanelProps = {
  selectedElement: MapElement | null
  onClose: () => void
  /** The market feed of the map page, for the panel of a hub. */
  market: MarketFeed
}

export function AbstractPanel({ selectedElement, onClose, market }: AbstractPanelProps) {
  const isOpen = selectedElement !== null
  const context: MapPanelContext = {
    onClose,
    market,
  }

  return (
    <aside
      className={`absolute inset-y-0 right-0 z-30 w-[min(92vw,380px)] border-l border-slate-300/20 bg-slate-950/95 p-4 shadow-2xl backdrop-blur-md transition-transform duration-300 ease-out ${isOpen ? 'translate-x-0' : 'translate-x-full'}`}
      onClick={(event) => event.stopPropagation()}
    >
      {selectedElement
        ? withMapEntityRenderer(selectedElement, (renderer, data) =>
            renderer.renderPanel({ data, context }),
          )
        : null}
    </aside>
  )
}
