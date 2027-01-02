import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { prefersReducedMotion } from '../../features/effects/motionPreference'
import { useMemo, useReducer, useRef, useState } from 'react'
import { useCatalog } from '../../features/catalog/useCatalog'
import type { MarketHub, MarketTradeDock, MarketTrip } from '../../features/market/marketModels'
import {
  saleShortcutQuantity,
  saleShortcutTripBuilderState,
} from '../../features/market/sellShortcut'
import { initialTripBuilderState, tripBuilderReducer } from '../../features/market/tripBuilder'
import { useStation } from '../../features/station/useStation'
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
  tolerancePermille: number
  /**
   * For the sell shortcut (`?sell=<id>`). Used when the hub buys the resource and the station has a
   * Trade Dock.
   */
  saleResourceId?: string | null
  onCommitted: () => void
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
  tolerancePermille,
  saleResourceId = null,
  onCommitted,
}: HubMarketProps) {
  const catalog = useCatalog()
  const { inventory } = useStation()
  const [state, dispatch] = useReducer(tripBuilderReducer, null, () => {
    const saleCommodity = hub.commodities.find(
      (commodity) => commodity.resourceId === saleResourceId,
    )
    if (tradeDock === null || saleCommodity === undefined || saleCommodity.maxSaleUnits === 0) {
      return initialTripBuilderState()
    }
    const heldUnits = inventory.find((row) => row.resourceKey === saleCommodity.resourceId)
    return saleShortcutTripBuilderState(
      saleCommodity.resourceId,
      saleShortcutQuantity(
        heldUnits?.amount ?? 0,
        tradeDock.cargoUnits,
        saleCommodity.maxSaleUnits,
      ),
    )
  })
  const [chartChoice, setChartChoice] = useState<string | null>(null)
  const chartCommodity =
    hub.commodities.find((commodity) => commodity.resourceId === chartChoice) ?? hub.commodities[0]
  const chartRef = useRef<HTMLDivElement | null>(null)
  /** The chart is below the table, often off screen, so the page scrolls just enough to show it. */
  function selectChart(resourceId: string) {
    setChartChoice(resourceId)
    const reducesMotion = prefersReducedMotion()
    chartRef.current?.scrollIntoView?.({
      block: 'nearest',
      behavior: reducesMotion ? 'auto' : 'smooth',
    })
  }
  const heldUnits = useMemo(
    () => new Map(inventory.map((row) => [row.resourceKey, row.amount])),
    [inventory],
  )
  const linedSides = useMemo(
    () => new Map(state.lines.map((line) => [line.resourceId, line.side])),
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
    <div className="grid min-w-0 items-start gap-3 xl:grid-cols-[minmax(0,1fr)_20rem]">
      <section aria-label={t`Market of ${hub.name}`} className={stationSectionWrapperClassName}>
        <h2 className={stationSectionTitleClassName}>{hub.name}</h2>
        <p className="text-xs text-slate-300">
          <Trans>
            Estimated prices per unit. Press a price to trade, or a commodity to see its price
            chart.
          </Trans>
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
          linedSides={linedSides}
        />
      </section>
      <section aria-label={t`Trip`} className={stationSectionWrapperClassName}>
        <h2 className={stationSectionTitleClassName}>
          <Trans>Trip to {hub.name}</Trans>
        </h2>
        {refusedSaleResourceId === null ? null : (
          <p role="status" className="text-sm text-amber-200">
            <Trans>
              {hub.name} does not buy {catalog.resources.name(refusedSaleResourceId)} now. Choose
              another hub to sell it.
            </Trans>
          </p>
        )}
        <TripBuilder
          hub={hub}
          tradeDock={tradeDock}
          trips={trips}
          heldUnits={heldUnits}
          tolerancePermille={tolerancePermille}
          state={state}
          dispatch={dispatch}
          onCommitted={onCommitted}
        />
      </section>
      {chartCommodity === undefined ? null : (
        // The margin keeps the bottom of the chart clear of the chat bar when it scrolls into view.
        <div
          ref={chartRef}
          className={`${stationSectionWrapperClassName} scroll-mb-14 xl:col-span-2`}
        >
          <PriceChart
            hubId={hub.id}
            resourceId={chartCommodity.resourceId}
            spotPriceCredits={chartCommodity.spotPriceCredits}
            stockUnits={chartCommodity.stockUnits}
            targetStockUnits={chartCommodity.targetStockUnits}
          />
        </div>
      )}
    </div>
  )
}
