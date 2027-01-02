import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { stationSecondaryButtonClassName } from '../../../components/styles'
import { Link } from 'react-router-dom'
import { activeTripCount } from '../../../features/market/tripEstimate'
import { useMarketFeed } from '../../../features/market/useMarketFeed'
import { formatRate, formatUnits } from '../../market/marketFormat'
import type { BuildingPanelProps } from './types'
import { BuildingPanelShell } from './BuildingPanelShell'
import { ErrorState, LoadingState } from '../../../components/feedback/StateMessages'

/** A Trade Dock under construction does not trade yet. */
export function TradeDockPanel({ data, context }: BuildingPanelProps) {
  return (
    <BuildingPanelShell data={data} context={context}>
      <Link to="/market" className={`${stationSecondaryButtonClassName} text-center`}>
        <Trans>Open the market</Trans>
      </Link>
      <TradeDockFigures />
    </BuildingPanelShell>
  )
}

function TradeDockFigures() {
  const feed = useMarketFeed()

  if (feed.snapshot === null) {
    return feed.status === 'error' ? (
      <ErrorState message={t`The freighters could not be loaded.`} onRetry={feed.refresh} />
    ) : (
      <LoadingState>
        <Trans>Loading the freighters...</Trans>
      </LoadingState>
    )
  }

  const { tradeDock, trips } = feed.snapshot
  if (tradeDock === null) {
    return (
      <p className="text-sm text-amber-100">
        <Trans>The Trade Dock sends freighters once its construction is finished.</Trans>
      </p>
    )
  }

  return (
    <div className="grid gap-1 rounded-md border border-slate-400/30 bg-slate-900/55 p-3 text-sm text-slate-100">
      <p className="m-0 text-slate-200">
        <Trans>Freighters</Trans>
      </p>
      <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
        <dt className="text-slate-300">
          <Trans>Away</Trans>
        </dt>
        <dd className="m-0">
          <Trans>
            {trips === null ? '...' : activeTripCount(trips)} of {tradeDock.maxActiveFreighters}
          </Trans>
        </dd>
        <dt className="text-slate-300">
          <Trans>Cargo per leg</Trans>
        </dt>
        <dd className="m-0">
          <Trans>{formatUnits(tradeDock.cargoUnits)} units</Trans>
        </dd>
        <dt className="text-slate-300">
          <Trans>Commission on sales</Trans>
        </dt>
        <dd className="m-0">{formatRate(tradeDock.commissionRate)}</dd>
      </dl>
      {feed.isStale ? (
        <p role="status" className="m-0 text-xs text-amber-200">
          <Trans>The freighters could not be refreshed: these are the last figures loaded.</Trans>
        </p>
      ) : null}
    </div>
  )
}
