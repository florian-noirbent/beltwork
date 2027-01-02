import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { stationSmallButtonClassName } from '../../../components/styles'
import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useCatalog } from '../../../features/catalog/useCatalog'
import { marketSellPath } from '../../../features/market/sellShortcut'
import { iconFallbackPaths } from '../../../features/station/iconPaths'
import { hasBuiltTradeDock } from '../../../features/station/tradeDock'
import type { BuildingPanelProps } from './types'
import { BuildingPanelShell } from './BuildingPanelShell'
import { DiscardGoodsForm } from './DiscardGoodsForm'
import { PanelGauge } from './status/PanelGauge'
import { EmptyState } from '../../../components/feedback/StateMessages'
import { numberFormat } from '../../../i18n/format'

const resourceAmountFormat = numberFormat()

function formatResourceAmount(amount: number) {
  return resourceAmountFormat.format(amount)
}

/**
 * The station's use against its capacity (ADR-0007, section 8), and its inventory. Selling needs a
 * built Trade Dock. Discarding is the way out of a storage full of goods that no hub buys.
 */
export function StoragePanel({ data, context }: BuildingPanelProps) {
  const { resources } = useCatalog()
  const status = context.stationStatus
  const canTrade = hasBuiltTradeDock(context.buildings)
  /** The resource whose discard form is open. */
  const [discardingKey, setDiscardingKey] = useState<string | null>(null)
  const openDiscardButtonRef = useRef<HTMLButtonElement | null>(null)

  /** Gives the focus back to the button that opened the form. */
  function closeDiscardForm() {
    openDiscardButtonRef.current?.focus()
    setDiscardingKey(null)
  }

  return (
    <BuildingPanelShell data={data} context={context}>
      {status ? (
        <PanelGauge
          status={status}
          gaugeId="storage"
          note={
            status.storage.overCapacity
              ? t`Over capacity: factories wait and no rig launches`
              : null
          }
        />
      ) : null}
      <div className="grid grid-cols-1 gap-2 rounded-md border border-slate-400/30 bg-slate-900/55 p-3 text-sm text-slate-100 max-sm:p-2">
        <p className="m-0 text-slate-200">
          <Trans>Inventory</Trans>
        </p>

        {context.inventory.length > 0 ? (
          <ul className="bw-stagger m-0 grid grid-cols-1 list-none gap-2 p-0">
            {context.inventory.map((resource) => (
              <li key={resource.resourceKey} className="grid grid-cols-1 gap-2">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <img
                      src={resources.iconPath(resource.resourceKey)}
                      alt={t`${resources.name(resource.resourceKey)} icon`}
                      className="h-7 w-7 shrink-0 bw-icon-tile"
                      onError={(event) => {
                        if (event.currentTarget.src.endsWith(iconFallbackPaths.resource)) {
                          return
                        }
                        event.currentTarget.src = iconFallbackPaths.resource
                      }}
                    />
                    <span className="min-w-0 leading-tight wrap-break-word">
                      {resources.name(resource.resourceKey)}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5">
                    <span className="font-medium text-slate-200">
                      {formatResourceAmount(resource.amount)}
                    </span>
                    {canTrade ? (
                      <Link
                        to={marketSellPath(resource.resourceKey)}
                        aria-label={t`Sell ${resources.name(resource.resourceKey)}`}
                        className={stationSmallButtonClassName}
                      >
                        <Trans>Sell</Trans>
                      </Link>
                    ) : null}
                    {resource.amount > 0 ? (
                      <button
                        ref={
                          discardingKey === resource.resourceKey ? openDiscardButtonRef : undefined
                        }
                        type="button"
                        aria-label={t`Discard ${resources.name(resource.resourceKey)}`}
                        aria-expanded={discardingKey === resource.resourceKey}
                        className={stationSmallButtonClassName}
                        onClick={() =>
                          setDiscardingKey((open) =>
                            open === resource.resourceKey ? null : resource.resourceKey,
                          )
                        }
                      >
                        <Trans>Discard</Trans>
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
          <EmptyState>
            <Trans>No inventory available.</Trans>
          </EmptyState>
        )}
        {context.inventory.length > 0 && !canTrade ? (
          <p className="m-0 text-xs text-slate-400">
            <Trans>Build a Trade Dock to sell goods at the hubs.</Trans>
          </p>
        ) : null}
      </div>
    </BuildingPanelShell>
  )
}
