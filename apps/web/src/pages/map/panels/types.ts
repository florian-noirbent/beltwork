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

export type MapEntityPanelProps<TData> = {
  data: TData
  context: MapPanelContext
}

export type MapEntityRenderer<TData> = {
  type: MapElementType
  getLabel: (data: TData) => string
  getCoordinates: (data: TData) => MapCoordinates
  getIconPath: (data: TData) => string
  getIconSize: (data: TData) => number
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

/**
 * Receives a renderer together with the data it was resolved for. It is generic in `TData`, so
 * the renderer can only ever be called with its own data.
 */
export type MapEntityRendererVisitor<TResult> = <TData>(
  renderer: MapEntityRenderer<TData>,
  data: TData,
) => TResult

/**
 * Resolves the renderer for a map element and passes it, with the element data, to `visit`.
 */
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
