import { useCatalog } from '../../../features/catalog/useCatalog'
import { iconFallbackPaths } from '../../../features/station/iconPaths'
import type { BuildingPanelProps } from './types'
import { BuildingPanelShell } from './BuildingPanelShell'
import { PanelFigureList } from './status/PanelFigureList'
import { storageFigures } from './status/stationPanelFigures'

const resourceAmountFormat = new Intl.NumberFormat('en-US')

/** Formats a whole number of units with thousands separators, such as `12,500`. */
function formatResourceAmount(amount: number) {
  return resourceAmountFormat.format(amount)
}

/**
 * Storage: the station's use against its capacity (ADR-0007, section 8), and its inventory. The
 * next level shows the capacity it adds.
 */
export function StoragePanel({ data, context }: BuildingPanelProps) {
  const { resources } = useCatalog()
  const status = context.stationStatus

  return (
    <BuildingPanelShell data={data} context={context}>
      {status ? <PanelFigureList title="Storage" figures={storageFigures(status)} /> : null}
      <div className="grid gap-2 rounded-md border border-slate-400/30 bg-slate-900/55 p-3 text-sm text-slate-100">
        <p className="m-0 text-slate-200">Inventory</p>

        {context.inventory.length > 0 ? (
          <ul className="m-0 grid list-none gap-2 p-0">
            {context.inventory.map((resource) => (
              <li key={resource.resourceKey} className="flex items-center justify-between gap-2">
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
                <span className="font-medium text-slate-200">
                  {formatResourceAmount(resource.amount)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="m-0 text-slate-300">No inventory available.</p>
        )}
      </div>
    </BuildingPanelShell>
  )
}
