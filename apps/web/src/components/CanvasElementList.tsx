export type CanvasElementListItem = {
  /** Unique among the items: what `onSelect` receives. */
  key: string
  label: string
  group: string
}

type CanvasElementListProps = {
  title: string
  items: readonly CanvasElementListItem[]
  selectedKey: string | null
  onSelect: (key: string) => void
}

/**
 * A keyboard path into a canvas page, whose elements only a pointer can select: a folded list that
 * names every element as a button. The selected item is marked with `aria-current`.
 */
export function CanvasElementList({ title, items, selectedKey, onSelect }: CanvasElementListProps) {
  const groups = groupItems(items)

  return (
    <details className="pointer-events-auto rounded-md bg-slate-900/90 text-xs text-slate-200">
      <summary className="cursor-pointer px-2 py-1">
        {title} ({items.length})
      </summary>
      <div className="grid max-h-[60vh] w-64 gap-2 overflow-y-auto px-2 pb-2">
        {groups.map(([group, groupItemsOfKind]) => (
          <div key={group} className="grid gap-1">
            <p className="m-0 pt-1 font-semibold text-sky-100">{group}</p>
            <ul aria-label={group} className="m-0 grid list-none gap-1 p-0">
              {groupItemsOfKind.map((item) => (
                <li key={item.key}>
                  <button
                    type="button"
                    aria-current={item.key === selectedKey ? 'true' : undefined}
                    onClick={() => onSelect(item.key)}
                    className={`w-full rounded border px-2 py-1 text-left transition hover:bg-slate-700/60 ${item.key === selectedKey ? 'border-sky-300/50 bg-sky-500/20 text-sky-50' : 'border-slate-300/14'}`}
                  >
                    {item.label}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </details>
  )
}

function groupItems(items: readonly CanvasElementListItem[]): [string, CanvasElementListItem[]][] {
  const groups = new Map<string, CanvasElementListItem[]>()
  for (const item of items) {
    const group = groups.get(item.group)
    if (group === undefined) {
      groups.set(item.group, [item])
    } else {
      group.push(item)
    }
  }
  return [...groups]
}
