import { useMemo, useReducer, useState } from 'react'
import { useCatalog } from '../../features/catalog/useCatalog'
import type { MarketHub, MarketTradeDock, MarketTrip } from '../../features/market/marketModels'
import { initialTripBuilderState, tripBuilderReducer } from '../../features/market/tripBuilder'
import { useStation } from '../../features/station/useStation'
import type { Wallet } from '../../features/wallet/walletModels'
import { stationSectionTitleClassName, stationSectionWrapperClassName } from '../styles'
import { CommodityTable } from './CommodityTable'
import { PriceChart } from './PriceChart'
import { TripBuilder } from './TripBuilder'

type HubMarketProps = {
  hub: MarketHub
  tradeDock: MarketTradeDock | null
  trips: readonly MarketTrip[]
  wallet: Wallet | null
  /** Called once a trip is committed. */
  onCommitted: () => void
}

/**
 * One hub of the market page: its commodity table, the price chart of one commodity and the trip
 * builder. The page mounts it with the hub id as key, so a trip being built belongs to its hub.
 */
export function HubMarket({ hub, tradeDock, trips, wallet, onCommitted }: HubMarketProps) {
  const catalog = useCatalog()
  const { inventory } = useStation()
  const [state, dispatch] = useReducer(
    tripBuilderReducer,
    catalog.defaultPriceTolerancePermille,
    initialTripBuilderState,
  )
  const [chartChoice, setChartChoice] = useState<string | null>(null)
  const chartCommodity =
    hub.commodities.find((commodity) => commodity.resourceId === chartChoice) ?? hub.commodities[0]
  const heldUnits = useMemo(
    () => new Map(inventory.map((row) => [row.resourceKey, row.amount])),
    [inventory],
  )
  const linedResourceIds = useMemo(
    () => new Set(state.lines.map((line) => line.resourceId)),
    [state.lines],
  )
  const canAddLines = tradeDock !== null && state.step.kind === 'editing'

  return (
    <div className="grid min-w-0 gap-4">
      <section aria-label={`Market of ${hub.name}`} className={stationSectionWrapperClassName}>
        <h2 className={stationSectionTitleClassName}>{hub.name}</h2>
        <p className="text-xs text-slate-300">
          Prices are estimates per unit: they move only when someone trades at this hub, and a trip
          fixes them when you confirm it.
        </p>
        <CommodityTable
          commodities={hub.commodities}
          chartResourceId={chartCommodity?.resourceId ?? null}
          onShowChart={setChartChoice}
          onAddLine={
            canAddLines
              ? (resourceId, side) => dispatch({ type: 'addLine', resourceId, side })
              : null
          }
          linedResourceIds={linedResourceIds}
        />
        {chartCommodity === undefined ? null : (
          <PriceChart
            hubId={hub.id}
            resourceId={chartCommodity.resourceId}
            spotPriceCredits={chartCommodity.spotPriceCredits}
          />
        )}
      </section>
      <section aria-label="Trip" className={stationSectionWrapperClassName}>
        <h2 className={stationSectionTitleClassName}>Trip to {hub.name}</h2>
        <TripBuilder
          hub={hub}
          tradeDock={tradeDock}
          trips={trips}
          wallet={wallet}
          heldUnits={heldUnits}
          state={state}
          dispatch={dispatch}
          onCommitted={onCommitted}
        />
      </section>
    </div>
  )
}
