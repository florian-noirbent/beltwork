import { Trans } from '@lingui/react/macro'
import type { CatalogRecipeLine } from '../../../../features/catalog/catalog'
import { useCatalog } from '../../../../features/catalog/useCatalog'
import { iconFallbackPaths } from '../../../../features/station/iconPaths'

type RecipeLinesProps = {
  title: string
  lines: readonly CatalogRecipeLine[]
  /** When given, each line also shows what the station holds. */
  heldByResource?: ReadonlyMap<string, number>
}

/** A line whose resource the station holds too little of for one cycle is drawn in amber. */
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
                  className="h-6 w-6 shrink-0 bw-icon-tile"
                  onError={(event) => {
                    if (event.currentTarget.src.endsWith(iconFallbackPaths.resource)) {
                      return
                    }
                    event.currentTarget.src = iconFallbackPaths.resource
                  }}
                />
                <span className="min-w-0 leading-tight">
                  {line.amount} {resources.name(line.resourceId)}
                </span>
              </span>
              {heldByResource ? (
                <span className="shrink-0 text-xs text-slate-300">
                  <Trans>held {held}</Trans>
                </span>
              ) : null}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
