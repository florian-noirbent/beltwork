import { useCatalog } from '../../features/catalog/useCatalog'
import type { MarketCommodity } from '../../features/market/marketModels'
import { formatPriceChange, formatUnitPrice, formatUnits } from './marketFormat'
import { notBoughtMark, notSoldMark } from './marketPresentation'
import { EmptyState } from '../../components/feedback/StateMessages'

type CommodityTableProps = {
  commodities: readonly MarketCommodity[]
  /** The commodity whose price chart is shown. */
  chartResourceId: string | null
  onShowChart: (resourceId: string) => void
  /** Adds a sale or a purchase of the commodity to the trip builder, or `null` when it cannot. */
  onAddLine: ((resourceId: string, side: 'sale' | 'purchase') => void) | null
  /** Resources already in the trip builder: a trip trades a commodity at most once. */
  linedResourceIds: ReadonlySet<string>
}

const headerCellClassName = 'px-2 py-1 text-left text-xs font-normal uppercase text-slate-400'
const cellClassName = 'px-2 py-1 align-top'
const smallButtonClassName =
  'rounded border border-slate-300/18 px-2 py-0.5 text-xs text-slate-100 transition hover:bg-slate-700/40 disabled:cursor-not-allowed disabled:opacity-50'

/**
 * The commodities of one hub: the bid and ask estimates, the price range the hub can ever reach
 * (the bid at `max_stock` and the ask at a stock of zero), the stock against its target, the
 * 24-hour change, and the buttons that add a sale or a purchase to the trip builder. Every price is
 * an estimate.
 */
export function CommodityTable({
  commodities,
  chartResourceId,
  onShowChart,
  onAddLine,
  linedResourceIds,
}: CommodityTableProps) {
  const { resources } = useCatalog()

  if (commodities.length === 0) {
    return <EmptyState>This hub trades nothing yet.</EmptyState>
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-sm text-slate-100">
        <caption className="sr-only">Commodities, estimated prices per unit</caption>
        <thead>
          <tr>
            <th className={headerCellClassName}>Commodity</th>
            <th className={headerCellClassName}>Hub buys at (est.)</th>
            <th className={headerCellClassName}>Hub sells at (est.)</th>
            <th className={headerCellClassName}>Price range</th>
            <th className={headerCellClassName}>Stock / target</th>
            <th className={headerCellClassName}>24h</th>
            <th className={headerCellClassName}>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {commodities.map((commodity) => {
            const name = resources.name(commodity.resourceId)
            const notBought = notBoughtMark(commodity)
            const notSold = notSoldMark(commodity)
            const isLined = linedResourceIds.has(commodity.resourceId)
            const change = commodity.spotPriceChange24hCredits
            return (
              <tr
                key={commodity.resourceId}
                aria-label={name}
                className={`border-t border-slate-400/12 transition-colors duration-150 ${commodity.resourceId === chartResourceId ? 'bg-sky-500/10' : 'hover:bg-slate-700/25'}`}
              >
                <th scope="row" className={`${cellClassName} text-left font-normal`}>
                  <span className="flex items-center gap-2">
                    <img
                      src={resources.iconPath(commodity.resourceId)}
                      alt=""
                      className="bw-icon-tile h-6 w-6"
                    />
                    {name}
                  </span>
                </th>
                <td className={cellClassName}>
                  {commodity.bidPriceCredits === null
                    ? '-'
                    : formatUnitPrice(commodity.bidPriceCredits)}
                  {notBought === null ? null : (
                    <span className="block text-xs text-amber-200">{notBought}</span>
                  )}
                </td>
                <td className={cellClassName}>
                  {formatUnitPrice(commodity.askPriceCredits)}
                  {notSold === null ? null : (
                    <span className="block text-xs text-amber-200">{notSold}</span>
                  )}
                </td>
                <td className={`${cellClassName} text-xs text-slate-300`}>
                  {commodity.lowestBidCredits === null
                    ? `up to ${formatUnitPrice(commodity.highestAskCredits)}`
                    : `${formatUnitPrice(commodity.lowestBidCredits)} to ${formatUnitPrice(commodity.highestAskCredits)}`}
                </td>
                <td className={cellClassName}>
                  {formatUnits(commodity.stockUnits)} / {formatUnits(commodity.targetStockUnits)}
                </td>
                <td
                  className={`${cellClassName} ${change > 0 ? 'text-emerald-300' : change < 0 ? 'text-rose-300' : 'text-slate-300'}`}
                >
                  {formatPriceChange(change)}
                </td>
                <td className={`${cellClassName} whitespace-nowrap`}>
                  <span className="flex gap-1">
                    <button
                      aria-label={`Chart of ${name}`}
                      type="button"
                      className={smallButtonClassName}
                      aria-pressed={commodity.resourceId === chartResourceId}
                      onClick={() => onShowChart(commodity.resourceId)}
                    >
                      Chart
                    </button>
                    {onAddLine === null ? null : (
                      <>
                        <button
                          aria-label={`Sell ${name}`}
                          type="button"
                          className={smallButtonClassName}
                          disabled={isLined || notBought !== null}
                          onClick={() => onAddLine(commodity.resourceId, 'sale')}
                        >
                          Sell
                        </button>
                        <button
                          aria-label={`Buy ${name}`}
                          type="button"
                          className={smallButtonClassName}
                          disabled={isLined || notSold !== null}
                          onClick={() => onAddLine(commodity.resourceId, 'purchase')}
                        >
                          Buy
                        </button>
                      </>
                    )}
                  </span>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
