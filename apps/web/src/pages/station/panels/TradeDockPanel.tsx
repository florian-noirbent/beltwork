import { Link } from 'react-router-dom'
import { activeTripCount } from '../../../features/market/tripEstimate'
import { useMarketFeed } from '../../../features/market/useMarketFeed'
import { formatRate, formatUnits } from '../../market/marketFormat'
import { TripList } from '../../market/TripList'
import type { BuildingPanelProps } from './types'
import { BuildingPanelShell } from './BuildingPanelShell'

/**
 * Panel of the Trade Dock, the station building that trades with the NPC hubs (decision D22): the
 * commission its level sets, its freighters away out of how many, the cargo of one leg, the
 * station's trips with their countdowns (`TripList` of the market page) and a link to the market.
 * The figures are those of the API (`trade_dock` of `GET /v1/hubs`), loaded and polled by
 * `useMarketFeed` while the panel is open and the page is visible. A Trade Dock under construction
 * does not trade yet.
 */
export function TradeDockPanel({ data, context }: BuildingPanelProps) {
  return (
    <BuildingPanelShell data={data} context={context}>
      <TradeDockFigures />
    </BuildingPanelShell>
  )
}

/** The figures and trips of the Trade Dock, with their loading and error states. */
function TradeDockFigures() {
  const feed = useMarketFeed()

  if (feed.snapshot === null) {
    return feed.status === 'error' ? (
      <div role="alert" className="grid gap-2 text-sm text-rose-200">
        <p className="m-0">The freighters could not be loaded.</p>
        <button
          type="button"
          onClick={feed.refresh}
          className="justify-self-start rounded border border-slate-300/30 px-2 py-0.5 text-xs text-slate-100 transition hover:bg-slate-700/40"
        >
          Retry
        </button>
      </div>
    ) : (
      <p className="text-sm text-slate-300">Loading the freighters...</p>
    )
  }

  const { tradeDock, trips, hubs } = feed.snapshot
  const marketLink = (
    <Link
      to="/market"
      className="justify-self-start rounded-md border border-slate-300/35 bg-slate-800/75 px-3 py-2 text-sm text-slate-100 transition hover:bg-slate-700/80"
    >
      Open the market
    </Link>
  )

  if (tradeDock === null) {
    return (
      <div className="grid gap-2">
        <p className="text-sm text-amber-100">
          The Trade Dock sends freighters once its construction is finished.
        </p>
        {marketLink}
      </div>
    )
  }

  return (
    <div className="grid gap-3">
      <div className="grid gap-1 rounded-md border border-slate-400/30 bg-slate-900/55 p-3 text-sm text-slate-100">
        <p className="m-0 text-slate-200">Freighters</p>
        <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
          <dt className="text-slate-300">Away</dt>
          <dd className="m-0">
            {activeTripCount(trips)} of {tradeDock.maxActiveFreighters}
          </dd>
          <dt className="text-slate-300">Cargo per leg</dt>
          <dd className="m-0">{formatUnits(tradeDock.cargoUnits)} units</dd>
          <dt className="text-slate-300">Commission on sales</dt>
          <dd className="m-0">{formatRate(tradeDock.commissionRate)}</dd>
        </dl>
        {feed.isStale ? (
          <p role="status" className="m-0 text-xs text-amber-200">
            The freighters could not be refreshed: these are the last figures loaded.
          </p>
        ) : null}
      </div>
      <TripList trips={trips} hubs={hubs} />
      {marketLink}
    </div>
  )
}
