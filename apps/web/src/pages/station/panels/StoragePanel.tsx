import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useCatalog } from '../../../features/catalog/useCatalog'
import { marketSellPath } from '../../../features/market/sellShortcut'
import { iconFallbackPaths } from '../../../features/station/iconPaths'
import { hasBuiltTradeDock } from '../../../features/station/tradeDock'
import type { BuildingPanelProps } from './types'
import { BuildingPanelShell } from './BuildingPanelShell'
import { DiscardGoodsForm } from './DiscardGoodsForm'
import { PanelFigureList } from './status/PanelFigureList'
import { storageFigures } from './status/stationPanelFigures'
import { EmptyState } from '../../../components/feedback/StateMessages'

const resourceAmountFormat = new Intl.NumberFormat('en-US')

/** Formats a whole number of units with thousands separators, such as `12,500`. */
function formatResourceAmount(amount: number) {
  return resourceAmountFormat.format(amount)
}

/**
 * Storage: the station's use against its capacity (ADR-0007, section 8), and its inventory. The
 * next level shows the capacity it adds. With a built Trade Dock (decision D22), each resource has
 * a "Sell" shortcut that opens the market with a sale of it (`marketSellPath`); without one, the
 * panel says that selling needs a Trade Dock.
 *
 * Each resource the station holds also has a "Discard" button, the way out of a storage full of
 * goods that no hub buys. It opens a form under the resource that asks how much and confirms
 * (`DiscardGoodsForm`), one resource at a time.
 */
export function StoragePanel({ data, context }: BuildingPanelProps) {
  const { resources } = useCatalog()
  const status = context.stationStatus
  const canTrade = hasBuiltTradeDock(context.buildings)
  /** The resource whose discard form is open. */
  const [discardingKey, setDiscardingKey] = useState<string | null>(null)
  const openDiscardButtonRef = useRef<HTMLButtonElement | null>(null)

  /** Closes the discard form and gives the focus back to the button that opened it. */
  function closeDiscardForm() {
    openDiscardButtonRef.current?.focus()
    setDiscardingKey(null)
  }

  return (
    <BuildingPanelShell data={data} context={context}>
      {status ? <PanelFigureList title="Storage" figures={storageFigures(status)} /> : null}
      <div className="grid gap-2 rounded-md border border-slate-400/30 bg-slate-900/55 p-3 text-sm text-slate-100">
        <p className="m-0 text-slate-200">Inventory</p>

        {context.inventory.length > 0 ? (
          <ul className="m-0 grid list-none gap-2 p-0">
            {context.inventory.map((resource) => (
              <li key={resource.resourceKey} className="grid gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-2">
                    <img
                      src={resources.iconPath(resource.resourceKey)}
                      alt={`${resources.name(resource.resourceKey)} icon`}
                      className="h-7 w-7 shrink-0 rounded-sm border border-slate-500/40 bg-slate-900/60 object-cover"
                      onError={(event) => {
                        if (event.currentTarget.src.endsWith(iconFallbackPaths.resource)) {
                          return
                        }
                        event.currentTarget.src = iconFallbackPaths.resource
                      }}
                    />
                    <span className="truncate">{resources.name(resource.resourceKey)}</span>
                  </span>
                  <span className="flex items-center gap-2">
                    <span className="font-medium text-slate-200">
                      {formatResourceAmount(resource.amount)}
                    </span>
                    {canTrade ? (
                      <Link
                        to={marketSellPath(resource.resourceKey)}
                        aria-label={`Sell ${resources.name(resource.resourceKey)}`}
                        className="rounded border border-slate-300/30 px-2 py-0.5 text-xs text-slate-100 transition hover:bg-slate-700/40"
                      >
                        Sell
                      </Link>
                    ) : null}
                    {resource.amount > 0 ? (
                      <button
                        ref={
                          discardingKey === resource.resourceKey ? openDiscardButtonRef : undefined
                        }
                        type="button"
                        aria-label={`Discard ${resources.name(resource.resourceKey)}`}
                        aria-expanded={discardingKey === resource.resourceKey}
                        className="rounded border border-slate-300/30 px-2 py-0.5 text-xs text-slate-100 transition hover:bg-slate-700/40"
                        onClick={() =>
                          setDiscardingKey((open) =>
                            open === resource.resourceKey ? null : resource.resourceKey,
                          )
                        }
                      >
                        Discard
                      </button>
                    ) : null}
                  </span>
                </div>
                {discardingKey === resource.resourceKey && resource.amount > 0 ? (
                  <DiscardGoodsForm
                    resourceName={resources.name(resource.resourceKey)}
                    heldUnits={resource.amount}
                    isActionPending={context.isActionPending}
                    formatAmount={formatResourceAmount}
                    onDiscard={(amount) => {
                      closeDiscardForm()
                      void context.onDiscardGoods(resource.resourceKey, amount)
                    }}
                    onKeep={closeDiscardForm}
                  />
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState>No inventory available.</EmptyState>
        )}
        {context.inventory.length > 0 && !canTrade ? (
          <p className="m-0 text-xs text-slate-400">
            Build a Trade Dock to sell goods at the hubs.
          </p>
        ) : null}
      </div>
    </BuildingPanelShell>
  )
}
