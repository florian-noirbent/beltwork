import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { stationSecondaryButtonClassName } from '../../../components/styles'
import { SidePanelTitle } from '../../../components/SidePanel'
import { Link } from 'react-router-dom'
import { useCatalog } from '../../../features/catalog/useCatalog'
import { marketHubPath } from '../../../features/market/hubLink'
import type { MarketCommodity, MarketHub } from '../../../features/market/marketModels'
import type { MarketFeed } from '../../../features/market/useMarketFeed'
import type { MapHub } from '../../../types/app'
import { formatDurationMs, formatUnitPrice, formatUnits } from '../../market/marketFormat'
import { hubOperatorName, notBoughtMark, notSoldMark } from '../../market/marketPresentation'
import { formatCoordinates } from './panelUtils'
import { EmptyState, ErrorState, LoadingState } from '../../../components/feedback/StateMessages'

const boxClassName =
  'rounded-md border border-slate-400/30 bg-slate-900/55 p-3 text-sm text-slate-200'
const linkClassName = `${stationSecondaryButtonClassName} justify-self-start`

/** A trip needs a built Trade Dock. */
const TRADE_DOCK_REQUIRED_MESSAGE = t`Your station needs a built Trade Dock to send freighters to this hub.`

type HubPanelProps = {
  hub: MapHub
  market: MarketFeed
}

/** Every price is an estimate (ADR-0009, section 3). */
export function HubPanel({ hub, market }: HubPanelProps) {
  return (
    <div className="grid gap-3">
      <SidePanelTitle>
        <Trans>Trading hub</Trans>
      </SidePanelTitle>
      <div className={boxClassName}>
        <p className="font-semibold text-sky-100">{hub.name}</p>
        <p>
          <Trans>Run by {hubOperatorName(hub.operator)}</Trans>
        </p>
        <p>{formatCoordinates(hub.x, hub.y)}</p>
      </div>
      <HubMarketFigures hubId={hub.id} market={market} />
    </div>
  )
}

function HubMarketFigures({ hubId, market }: { hubId: string; market: MarketFeed }) {
  if (market.snapshot === null) {
    return market.status === 'error' ? (
      <ErrorState
        message={t`The prices of this hub could not be loaded.`}
        onRetry={market.refresh}
      />
    ) : (
      <LoadingState>
        <Trans>Loading the prices of this hub...</Trans>
      </LoadingState>
    )
  }

  const marketHub = market.snapshot.hubs.find((candidate) => candidate.id === hubId)
  if (marketHub === undefined) {
    return (
      <EmptyState>
        <Trans>This hub has no market open.</Trans>
      </EmptyState>
    )
  }
  const hasTradeDock = market.snapshot.tradeDock !== null

  return (
    <>
      <TripFigures hub={marketHub} />
      <div className={boxClassName}>
        <p className="mb-2 font-semibold text-sky-100">
          <Trans>Commodities, estimated prices per unit</Trans>
        </p>
        <CommodityList commodities={marketHub.commodities} />
        {market.isStale ? (
          <p role="status" className="mt-2 text-xs text-amber-200">
            <Trans>The prices could not be refreshed: these are the last prices loaded.</Trans>
          </p>
        ) : null}
      </div>
      <div className="grid gap-2 rounded-md border border-slate-400/30 bg-slate-900/55 p-3">
        {hasTradeDock ? (
          <Link to={marketHubPath(marketHub.id)} className={linkClassName}>
            <Trans>Plan a trip to this hub</Trans>
          </Link>
        ) : (
          <>
            <p className="m-0 text-xs text-amber-100">{TRADE_DOCK_REQUIRED_MESSAGE}</p>
            <Link to={marketHubPath(marketHub.id)} className={linkClassName}>
              <Trans>View this hub on the market</Trans>
            </Link>
          </>
        )}
      </div>
    </>
  )
}

function TripFigures({ hub }: { hub: MarketHub }) {
  if (hub.distanceUnits === null || hub.legDurationMs === null) {
    return (
      <p className={boxClassName}>
        <Trans>Distance and trip time: n/a (you have no station).</Trans>
      </p>
    )
  }
  return (
    <dl className={`${boxClassName} m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1`}>
      <dt className="text-slate-300">
        <Trans>Distance</Trans>
      </dt>
      <dd className="m-0">
        <Trans>{formatUnits(hub.distanceUnits)} units</Trans>
      </dd>
      <dt className="text-slate-300">
        <Trans>Round trip of a freighter</Trans>
      </dt>
      <dd className="m-0">{formatDurationMs(2 * hub.legDurationMs)}</dd>
    </dl>
  )
}

function CommodityList({ commodities }: { commodities: readonly MarketCommodity[] }) {
  const { resources } = useCatalog()

  if (commodities.length === 0) {
    return (
      <p className="m-0 text-slate-300">
        <Trans>This hub trades nothing yet.</Trans>
      </p>
    )
  }

  return (
    <ul className="m-0 grid list-none gap-2 p-0">
      {commodities.map((commodity) => {
        const name = resources.name(commodity.resourceId)
        const notBought = notBoughtMark(commodity)
        const notSold = notSoldMark(commodity)
        return (
          <li key={commodity.resourceId} aria-label={name} className="grid gap-0.5">
            <span className="flex items-center gap-2 font-medium text-slate-100">
              <img
                src={resources.iconPath(commodity.resourceId)}
                alt=""
                className="bw-icon-tile h-5 w-5"
              />
              {name}
            </span>
            <span className="text-xs">
              <Trans>
                Hub buys at:{' '}
                {notBought ??
                  (commodity.bidPriceCredits === null
                    ? '-'
                    : formatUnitPrice(commodity.bidPriceCredits))}
              </Trans>
            </span>
            <span className="text-xs">
              <Trans>Hub sells at: {notSold ?? formatUnitPrice(commodity.askPriceCredits)}</Trans>
            </span>
          </li>
        )
      })}
    </ul>
  )
}
