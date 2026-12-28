import { useMemo, useReducer, useRef, useState } from 'react'
import { useCatalog } from '../../features/catalog/useCatalog'
import type { MarketHub, MarketTradeDock, MarketTrip } from '../../features/market/marketModels'
import {
  saleShortcutQuantity,
  saleShortcutTripBuilderState,
} from '../../features/market/sellShortcut'
import { initialTripBuilderState, tripBuilderReducer } from '../../features/market/tripBuilder'
import { useStation } from '../../features/station/useStation'
import type { Wallet } from '../../features/wallet/walletModels'
import {
  stationSectionTitleClassName,
  stationSectionWrapperClassName,
} from '../../components/styles'
import { CommodityTable } from './CommodityTable'
import { PriceChart } from './PriceChart'
import { TripBuilder } from './TripBuilder'

type HubMarketProps = {
  hub: MarketHub
  tradeDock: MarketTradeDock | null
  /** `null` while they load. */
  trips: readonly MarketTrip[] | null
  wallet: Wallet | null
  /**
   * For the sell shortcut (`?sell=<id>`). Used when the hub buys the resource and the station has a
   * Trade Dock.
   */
  saleResourceId?: string | null
  onCommitted: () => void
  onNewTrip: () => void
}

/**
 * Mounted with the hub id and the sale as key, so a trip being built belongs to its hub. A sale
 * given by the sell shortcut is filled in with as much as the station holds, one freighter carries
 * and the hub buys.
 */
export function HubMarket({
  hub,
  tradeDock,
  trips,
  wallet,
  saleResourceId = null,
  onCommitted,
  onNewTrip,
}: HubMarketProps) {
  const catalog = useCatalog()
  const { inventory } = useStation()
  const [state, dispatch] = useReducer(
    tripBuilderReducer,
    catalog.defaultPriceTolerancePermille,
    (tolerancePermille) => {
      const saleCommodity = hub.commodities.find(
        (commodity) => commodity.resourceId === saleResourceId,
      )
      if (tradeDock === null || saleCommodity === undefined || saleCommodity.maxSaleUnits === 0) {
        return initialTripBuilderState(tolerancePermille)
      }
      const heldUnits = inventory.find((row) => row.resourceKey === saleCommodity.resourceId)
      return saleShortcutTripBuilderState(
        tolerancePermille,
        saleCommodity.resourceId,
        saleShortcutQuantity(
          heldUnits?.amount ?? 0,
          tradeDock.cargoUnits,
          saleCommodity.maxSaleUnits,
        ),
      )
    },
  )
  const [chartChoice, setChartChoice] = useState<string | null>(null)
  const chartCommodity =
    hub.commodities.find((commodity) => commodity.resourceId === chartChoice) ?? hub.commodities[0]
  const chartRef = useRef<HTMLDivElement | null>(null)
  /** The chart is below the table, often off screen, so the page scrolls just enough to show it. */
  function selectChart(resourceId: string) {
    setChartChoice(resourceId)
    const reducesMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    chartRef.current?.scrollIntoView?.({
      block: 'nearest',
      behavior: reducesMotion ? 'auto' : 'smooth',
    })
  }
  const heldUnits = useMemo(
    () => new Map(inventory.map((row) => [row.resourceKey, row.amount])),
    [inventory],
  )
  const linedResourceIds = useMemo(
    () => new Set(state.lines.map((line) => line.resourceId)),
    [state.lines],
  )
  const canAddLines = tradeDock !== null && state.step.kind === 'editing'
  /** The resource of the sell shortcut, when this hub does not buy it now. */
  const refusedSaleResourceId =
    tradeDock !== null &&
    saleResourceId !== null &&
    !hub.commodities.some(
      (commodity) => commodity.resourceId === saleResourceId && commodity.maxSaleUnits > 0,
    )
      ? saleResourceId
      : null

  return (
    <div className="grid min-w-0 gap-4">
      <section aria-label={`Market of ${hub.name}`} className={stationSectionWrapperClassName}>
        <h2 className={stationSectionTitleClassName}>{hub.name}</h2>
        <p className="text-xs text-slate-300">
          Prices are estimates per unit: they move only when someone trades at this hub, and a trip
          fixes them when you confirm it. Select a commodity to see its price chart.
        </p>
        <CommodityTable
          commodities={hub.commodities}
          chartResourceId={chartCommodity?.resourceId ?? null}
          onSelectChart={selectChart}
          onAddLine={
            canAddLines
              ? (resourceId, side) => dispatch({ type: 'addLine', resourceId, side })
              : null
          }
          linedResourceIds={linedResourceIds}
        />
        {chartCommodity === undefined ? null : (
          // The margin keeps the bottom of the chart clear of the chat bar when it scrolls into view.
          <div ref={chartRef} className="min-w-0 scroll-mb-14">
            <PriceChart
              hubId={hub.id}
              resourceId={chartCommodity.resourceId}
              spotPriceCredits={chartCommodity.spotPriceCredits}
            />
          </div>
        )}
      </section>
      <section aria-label="Trip" className={stationSectionWrapperClassName}>
        <h2 className={stationSectionTitleClassName}>Trip to {hub.name}</h2>
        {refusedSaleResourceId === null ? null : (
          <p role="status" className="text-sm text-amber-200">
            {hub.name} does not buy {catalog.resources.name(refusedSaleResourceId)} now. Choose
            another hub to sell it.
          </p>
        )}
        <TripBuilder
          hub={hub}
          tradeDock={tradeDock}
          trips={trips}
          wallet={wallet}
          heldUnits={heldUnits}
          state={state}
          dispatch={dispatch}
          onCommitted={onCommitted}
          onNewTrip={onNewTrip}
        />
      </section>
    </div>
  )
}
