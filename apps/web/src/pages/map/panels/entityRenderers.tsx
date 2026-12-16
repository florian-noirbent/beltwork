import {
  getAsteroidIconPath,
  getDefaultAsteroidIconPath,
  getHubIconPath,
  getStationIconPath,
} from '../../../features/station/iconPaths'
import { hubOperatorName } from '../../market/marketPresentation'
import { AsteroidPanel } from './AsteroidPanel'
import { HubPanel } from './HubPanel'
import { formatCoordinates } from './panelUtils'
import { StationPanel } from './StationPanel'
import type { MapEntityRendererRegistry, WithMapEntityRenderer } from './types'

const stationRenderer: MapEntityRendererRegistry['station'] = {
  type: 'station',
  getLabel: (data) => data.name,
  getCoordinates: (data) => ({ x: data.x, y: data.y }),
  getIconPath: () => getStationIconPath(),
  getIconSize: () => 44,
  getFallbackColor: () => '#6ee7f9',
  getSelectionStyle: () => ({
    strokeStyle: '#38bdf8',
    lineWidth: 2,
    radiusScale: 0.72,
  }),
  getHitRadius: (_data, scale) => (44 * 0.5) / scale,
  renderTooltip: (data) => (
    <>
      <p className="font-semibold text-sky-100">{data.name}</p>
      <p>{formatCoordinates(data.x, data.y)}</p>
    </>
  ),
  renderPanel: ({ data }) => <StationPanel station={data} />,
}

/**
 * The colour a hub is drawn in while its icon is not loaded, by operator: the red of Mars and the
 * grey of the Moon.
 */
const hubFallbackColors = {
  mars: '#f87171',
  moon: '#cbd5e1',
} as const

const hubRenderer: MapEntityRendererRegistry['hub'] = {
  type: 'hub',
  getLabel: (data) => data.name,
  getCoordinates: (data) => ({ x: data.x, y: data.y }),
  getIconPath: (data) => getHubIconPath(data.operator),
  getIconSize: () => 52,
  getFallbackColor: (data) => hubFallbackColors[data.operator],
  getSelectionStyle: () => ({
    strokeStyle: '#c4b5fd',
    lineWidth: 2,
    radiusScale: 0.72,
  }),
  getHitRadius: (_data, scale) => (52 * 0.5) / scale,
  renderTooltip: (data) => (
    <>
      <p className="font-semibold text-sky-100">{data.name}</p>
      <p>Trading hub run by {hubOperatorName(data.operator)}</p>
      <p>{formatCoordinates(data.x, data.y)}</p>
    </>
  ),
  renderPanel: ({ data, context }) => <HubPanel hub={data} market={context.market} />,
}

const asteroidRenderer: MapEntityRendererRegistry['asteroid'] = {
  type: 'asteroid',
  getLabel: (data) => (data.isScanned ? (data.name ?? 'Unknown Asteroid') : 'Unknown Asteroid'),
  getCoordinates: (data) => ({ x: data.x, y: data.y }),
  getIconPath: (data) =>
    data.isScanned && data.templateId
      ? getAsteroidIconPath(`ast_${data.templateId}`)
      : getDefaultAsteroidIconPath(),
  getIconSize: () => 36,
  getFallbackColor: () => '#fbbf24',
  getSelectionStyle: () => ({
    strokeStyle: '#34d399',
    lineWidth: 2,
    radiusScale: 0.7,
  }),
  getHitRadius: (_data, scale) => (36 * 0.5) / scale,
  renderTooltip: (data) => (
    <>
      <p className="font-semibold text-sky-100">
        {data.isScanned ? (data.name ?? 'Unknown Asteroid') : 'Unknown Asteroid'}
      </p>
      <p>{formatCoordinates(data.x, data.y)}</p>
      <p>{data.inScanRange ? 'Within scan range' : 'Beyond scan range'}</p>
    </>
  ),
  renderPanel: ({ data, context }) => <AsteroidPanel asteroid={data} context={context} />,
}

export const entityRenderers: MapEntityRendererRegistry = {
  station: stationRenderer,
  hub: hubRenderer,
  asteroid: asteroidRenderer,
}

/**
 * Resolves the renderer for a map element and passes it, with the element data, to `visit`.
 * Pairing them here keeps renderer and data types matched for every element type.
 *
 * @param element Map element to render.
 * @param visit Callback that uses the renderer with its data.
 * @returns Whatever `visit` returns.
 */
export const withMapEntityRenderer: WithMapEntityRenderer = (element, visit) => {
  switch (element.type) {
    case 'station':
      return visit(entityRenderers.station, element.data)
    case 'hub':
      return visit(entityRenderers.hub, element.data)
    case 'asteroid':
      return visit(entityRenderers.asteroid, element.data)
  }
}
