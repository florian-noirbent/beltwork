import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import {
  getAsteroidIconPath,
  getCyclerIconPath,
  getDefaultAsteroidIconPath,
  getHubIconPath,
  getStationIconPath,
} from '../../../features/station/iconPaths'
import { CYCLER_NAME, hubOperatorName } from '../../market/marketPresentation'
import { ASTEROID_HIT_RADIUS_PX, asteroidIconSize } from '../render/asteroidSize'
import { CYCLER_COLOR } from '../render/cyclerPath'
import { zoomedIconSize } from '../render/zoomedIconSize'
import { AsteroidPanel } from './AsteroidPanel'
import { CyclerPanel } from './CyclerPanel'
import { HubPanel } from './HubPanel'
import { formatCoordinates } from './panelUtils'
import { StationPanel } from './StationPanel'
import type { MapEntityRendererRegistry, WithMapEntityRenderer } from './types'

/** In screen pixels, at scale 1 and closer. Still below a hub's 52 at the highest tier. */
function fullStationIconSize(tier: number): number {
  return 36 + 4 * (Math.min(4, Math.max(1, Math.floor(tier))) - 1)
}

const stationRenderer: MapEntityRendererRegistry['station'] = {
  type: 'station',
  getLabel: (data) => data.name,
  getCoordinates: (data) => ({ x: data.x, y: data.y }),
  getIconPath: (data) => getStationIconPath(data.tier, data.id),
  getIconSize: (data, scale) => zoomedIconSize(fullStationIconSize(data.tier), scale),
  getFallbackColor: () => '#6ee7f9',
  getSelectionStyle: () => ({
    strokeStyle: '#38bdf8',
    lineWidth: 2,
    radiusScale: 0.72,
  }),
  // As easy to tap at every zoom, like an asteroid.
  getHitRadius: (data, scale) => (fullStationIconSize(data.tier) * 0.5) / scale,
  renderTooltip: (data) => (
    <>
      <p className="font-semibold text-sky-100">{data.name}</p>
      <p>{formatCoordinates(data.x, data.y)}</p>
      {data.helpRequest === null ? null : (
        <p className="text-emerald-200">
          <Trans>Needs a help crate</Trans>
        </p>
      )}
    </>
  ),
  renderPanel: ({ data, context }) => <StationPanel station={data} context={context} />,
}

/** While the icon is not loaded: the red of Mars and the grey of the Moon. */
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
      <p>
        <Trans>Trading hub run by {hubOperatorName(data.operator)}</Trans>
      </p>
      <p>{formatCoordinates(data.x, data.y)}</p>
    </>
  ),
  renderPanel: ({ data, context }) => <HubPanel hub={data} market={context.market} />,
}

const asteroidRenderer: MapEntityRendererRegistry['asteroid'] = {
  type: 'asteroid',
  getLabel: (data) => (data.isScanned ? (data.name ?? t`Unknown Asteroid`) : t`Unknown Asteroid`),
  getCoordinates: (data) => ({ x: data.x, y: data.y }),
  getIconPath: (data) =>
    data.isScanned && data.templateId
      ? getAsteroidIconPath(`ast_${data.templateId}`, data.id)
      : getDefaultAsteroidIconPath(),
  getIconSize: (_data, scale) => asteroidIconSize(scale),
  getFallbackColor: () => '#fbbf24',
  getSelectionStyle: () => ({
    strokeStyle: '#34d399',
    lineWidth: 2,
    radiusScale: 0.7,
  }),
  getHitRadius: (_data, scale) => ASTEROID_HIT_RADIUS_PX / scale,
  renderTooltip: (data) => (
    <>
      <p className="font-semibold text-sky-100">
        {data.isScanned ? (data.name ?? t`Unknown Asteroid`) : t`Unknown Asteroid`}
      </p>
      <p>{formatCoordinates(data.x, data.y)}</p>
      <p>{data.inScanRange ? t`Within scan range` : t`Beyond scan range`}</p>
    </>
  ),
  renderPanel: ({ data, context }) => (
    <AsteroidPanel key={data.id} asteroid={data} context={context} />
  ),
}

/** The map page places it at its own clock, so its coordinates are those of the instant drawn. */
const cyclerRenderer: MapEntityRendererRegistry['cycler'] = {
  type: 'cycler',
  getLabel: () => CYCLER_NAME,
  getCoordinates: (data) => ({ x: data.x, y: data.y }),
  getIconPath: (data) => getCyclerIconPath(data.id),
  getIconSize: () => 48,
  getFallbackColor: () => CYCLER_COLOR,
  getSelectionStyle: () => ({
    strokeStyle: '#fcd34d',
    lineWidth: 2,
    radiusScale: 0.72,
  }),
  getHitRadius: (_data, scale) => (48 * 0.5) / scale,
  renderTooltip: (data) => (
    <>
      <p className="font-semibold text-sky-100">{CYCLER_NAME}</p>
      <p>
        <Trans>Collects the deliveries of this week's contracts</Trans>
      </p>
      <p>{formatCoordinates(data.x, data.y)}</p>
    </>
  ),
  renderPanel: ({ data }) => <CyclerPanel cycler={data} />,
}

export const entityRenderers: MapEntityRendererRegistry = {
  station: stationRenderer,
  hub: hubRenderer,
  asteroid: asteroidRenderer,
  cycler: cyclerRenderer,
}

/** Pairing the renderer and the data here keeps their types matched for every element type. */
export const withMapEntityRenderer: WithMapEntityRenderer = (element, visit) => {
  switch (element.type) {
    case 'station':
      return visit(entityRenderers.station, element.data)
    case 'hub':
      return visit(entityRenderers.hub, element.data)
    case 'asteroid':
      return visit(entityRenderers.asteroid, element.data)
    case 'cycler':
      return visit(entityRenderers.cycler, element.data)
  }
}
