import type { ReactNode } from 'react'
import type {
  MapCoordinates,
  MapElementType,
  MapAsteroid,
  MapElement,
  MapHub,
  MapPanelContext,
  MapStation,
  PlacedMapCycler,
} from '../../../types/app'

type MapEntityPanelProps<TData> = {
  data: TData
  context: MapPanelContext
}

type MapEntityRenderer<TData> = {
  type: MapElementType
  getLabel: (data: TData) => string
  getCoordinates: (data: TData) => MapCoordinates
  getIconPath: (data: TData) => string
  /** In screen pixels, at a camera scale. */
  getIconSize: (data: TData, scale: number) => number
  getFallbackColor: (data: TData) => string
  getSelectionStyle: (data: TData) => {
    strokeStyle: string
    lineWidth: number
    radiusScale: number
  }
  getHitRadius: (data: TData, scale: number) => number
  renderTooltip: (data: TData) => ReactNode
  renderPanel: (props: MapEntityPanelProps<TData>) => ReactNode
}

/** Generic in `TData`, so the renderer can only ever be called with its own data. */
export type MapEntityRendererVisitor<TResult> = <TData>(
  renderer: MapEntityRenderer<TData>,
  data: TData,
) => TResult

export type WithMapEntityRenderer = <TResult>(
  element: MapElement,
  visit: MapEntityRendererVisitor<TResult>,
) => TResult

export type MapEntityRendererRegistry = {
  station: MapEntityRenderer<MapStation>
  hub: MapEntityRenderer<MapHub>
  asteroid: MapEntityRenderer<MapAsteroid>
  cycler: MapEntityRenderer<PlacedMapCycler>
}
