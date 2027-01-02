import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useCatalog } from '../../features/catalog/useCatalog'
import type { MarketTradeLine } from '../../features/market/api'
import type { MarketCommodity } from '../../features/market/marketModels'
import { formatPriceChange, formatUnitPrice } from './marketFormat'
import { notBoughtMark, notSoldMark } from './marketPresentation'
import { ChangedValue } from '../../components/effects/ChangedValue'
import { EmptyState } from '../../components/feedback/StateMessages'

type TradeSide = MarketTradeLine['side']

type CommodityTableProps = {
  commodities: readonly MarketCommodity[]
  chartResourceId: string | null
  onSelectChart: (resourceId: string) => void
  /** `null` when a line cannot be added. */
  onAddLine: ((resourceId: string, side: TradeSide) => void) | null
  /** The side of the trip's line, by resource id. A trip trades a commodity at most once. */
  linedSides: ReadonlyMap<string, TradeSide>
}

const headerCellClassName =
  'px-1 py-1 text-left text-xs font-normal uppercase text-slate-400 sm:px-2'
const cellClassName = 'px-1 py-1 align-middle sm:px-2'

/**
 * A price is the button that adds a sale or a purchase at it. The change of the day is left out
 * on a narrow window, so that the prices never scroll out of view.
 *
 * A click anywhere else on a row selects the commodity for the chart. The name is a button, so that
 * the keyboard and screen readers can do it too: its click bubbles to the row.
 */
export function CommodityTable({
  commodities,
  chartResourceId,
  onSelectChart,
  onAddLine,
  linedSides,
}: CommodityTableProps) {
  const { resources } = useCatalog()

  if (commodities.length === 0) {
    return (
      <EmptyState>
        <Trans>This hub trades nothing yet.</Trans>
      </EmptyState>
    )
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm text-slate-100">
        <caption className="sr-only">
          <Trans>Commodities, estimated prices per unit</Trans>
        </caption>
        <thead>
          <tr>
            <th className={headerCellClassName}>
              <Trans>Commodity</Trans>
            </th>
            <th className={headerCellClassName}>
              <Trans>Sell at</Trans>
            </th>
            <th className={headerCellClassName}>
              <Trans>Buy at</Trans>
            </th>
            <th className={`${headerCellClassName} max-sm:hidden`}>
              <Trans>24h</Trans>
            </th>
          </tr>
        </thead>
        <tbody className="bw-stagger">
          {commodities.map((commodity) => {
            const name = resources.name(commodity.resourceId)
            const change = commodity.spotPriceChange24hCredits
            const priceCell = (
              side: TradeSide,
              priceCredits: number | null,
              mark: string | null,
            ) => (
              <td className={cellClassName}>
                {mark !== null || priceCredits === null ? (
                  <span className="text-xs text-amber-200">{mark}</span>
                ) : onAddLine === null ? (
                  <ChangedValue value={priceCredits}>{formatUnitPrice(priceCredits)}</ChangedValue>
                ) : (
                  <PriceButton
                    label={side === 'sale' ? t`Sell ${name}` : t`Buy ${name}`}
                    priceCredits={priceCredits}
                    // Once the trip has a line, its form comes next.
                    guideTarget={
                      side === 'sale' && linedSides.size === 0
                        ? `sell:${commodity.resourceId}`
                        : undefined
                    }
                    isLined={linedSides.get(commodity.resourceId) === side}
                    onAdd={() => onAddLine(commodity.resourceId, side)}
                  />
                )}
              </td>
            )
            return (
              <tr
                key={commodity.resourceId}
                aria-label={name}
                onClick={() => onSelectChart(commodity.resourceId)}
                className={`cursor-pointer border-t border-slate-400/12 transition-colors duration-150 ${commodity.resourceId === chartResourceId ? 'bg-sky-500/10' : 'hover:bg-slate-700/25'}`}
              >
                <th scope="row" className={`${cellClassName} text-left font-normal`}>
                  <button
                    type="button"
                    aria-pressed={commodity.resourceId === chartResourceId}
                    className="flex items-center gap-1.5 text-left sm:gap-2"
                  >
                    <img
                      src={resources.iconPath(commodity.resourceId)}
                      alt=""
                      className="bw-icon-tile h-6 w-6 shrink-0"
                    />
                    {name}
                  </button>
                </th>
                {priceCell('sale', commodity.bidPriceCredits, notBoughtMark(commodity))}
                {priceCell('purchase', commodity.askPriceCredits, notSoldMark(commodity))}
                <td
                  className={`${cellClassName} max-sm:hidden ${change > 0 ? 'text-emerald-300' : change < 0 ? 'text-rose-300' : 'text-slate-300'}`}
                >
                  {formatPriceChange(change)}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

type PriceButtonProps = {
  /** Such as `Sell Water`. The price follows it in the accessible name. */
  label: string
  priceCredits: number
  isLined: boolean
  guideTarget?: string
  onAdd: () => void
}

function PriceButton({ label, priceCredits, isLined, guideTarget, onAdd }: PriceButtonProps) {
  const price = formatUnitPrice(priceCredits)
  return (
    <button
      type="button"
      aria-label={t`${label} at ${price}`}
      aria-pressed={isLined}
      data-guide={guideTarget}
      className={`rounded-md border px-2 py-1 whitespace-nowrap transition max-sm:px-1.5 max-sm:text-xs ${isLined ? 'border-sky-300/60 bg-sky-500/25 text-sky-50' : 'border-slate-300/18 bg-slate-800/50 hover:border-sky-300/40 hover:bg-slate-700/60'}`}
      onClick={(event) => {
        event.stopPropagation()
        onAdd()
      }}
    >
      <ChangedValue value={priceCredits}>{price}</ChangedValue>
    </button>
  )
}
