/** One element of a canvas that the list lets the keyboard select. */
export type CanvasElementListItem = {
  /** Unique among the items: what `onSelect` receives. */
  key: string
  /** The text of the button, which names the element. */
  label: string
  /** The heading the item is listed under, such as "Asteroids". Groups keep their first order. */
  group: string
}

type CanvasElementListProps = {
  /** The text of the toggle, such as "Map elements". */
  title: string
  items: readonly CanvasElementListItem[]
  /** The key of the selected item, or `null`. */
  selectedKey: string | null
  onSelect: (key: string) => void
}

/**
 * A keyboard path into a canvas page (roadmap item `P8-03`). The map and the station draw their
 * elements on a canvas, which a pointer selects and which the keyboard cannot reach. This folded
 * list names every element as a button, grouped by kind: Tab reaches the toggle, Enter or Space
 * opens it, and a button selects its element as a click on the canvas would, which opens the
 * details panel. The selected item is marked with `aria-current`.
 *
 * It is a native `<details>`, so it folds without script and the browser announces its state.
 *
 * @param props The title, the items, the selected key and the selection callback.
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
                    className={`w-full rounded border px-2 py-1 text-left transition hover:bg-slate-700/60 ${item.key === selectedKey ? 'border-sky-300/50 bg-sky-500/20 text-sky-50' : 'border-slate-300/20'}`}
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

/** The items by group, in the order each group first appears. */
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
