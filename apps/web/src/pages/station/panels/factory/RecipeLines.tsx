import type { CatalogRecipeLine } from '../../../../features/catalog/catalog'
import { useCatalog } from '../../../../features/catalog/useCatalog'
import { iconFallbackPaths } from '../../../../features/station/iconPaths'

type RecipeLinesProps = {
  /** Heading of the list, such as `Inputs per cycle`. */
  title: string
  lines: readonly CatalogRecipeLine[]
  /** Units held of each resource, by id. When given, each line also shows what the station holds. */
  heldByResource?: ReadonlyMap<string, number>
}

/**
 * The input or output lines of a blueprint: icon, catalog name and units per cycle, and the units
 * held when `heldByResource` is given. A line whose resource the station holds too little of for
 * one cycle is drawn in amber.
 */
export function RecipeLines({ title, lines, heldByResource }: RecipeLinesProps) {
  const { resources } = useCatalog()

  return (
    <div className="grid gap-1">
      <p className="m-0 text-xs uppercase tracking-wide text-slate-400">{title}</p>
      <ul aria-label={title} className="m-0 grid list-none gap-1 p-0">
        {lines.map((line) => {
          const held = heldByResource?.get(line.resourceId) ?? 0
          const isShort = heldByResource !== undefined && held < line.amount
          return (
            <li
              key={line.resourceId}
              className={`flex items-center justify-between gap-2 ${isShort ? 'text-amber-200' : 'text-slate-100'}`}
            >
              <span className="flex min-w-0 items-center gap-2">
                <img
                  src={resources.iconPath(line.resourceId)}
                  alt=""
                  className="h-6 w-6 shrink-0 rounded-sm border border-slate-500/40 bg-slate-900/60 object-cover"
                  onError={(event) => {
                    if (event.currentTarget.src.endsWith(iconFallbackPaths.resource)) {
                      return
                    }
                    event.currentTarget.src = iconFallbackPaths.resource
                  }}
                />
                <span className="truncate">
                  {line.amount} {resources.name(line.resourceId)}
                </span>
              </span>
              {heldByResource ? (
                <span className="shrink-0 text-xs text-slate-300">held {held}</span>
              ) : null}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
