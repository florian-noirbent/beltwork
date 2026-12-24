/** Indexes items by their `id`. */
export function byId<T extends { readonly id: string }>(items: readonly T[]): Map<string, T> {
  return new Map(items.map((item) => [item.id, item]))
}

/**
 * What a save must write to turn the rows of `before` into those of `after`. Deletes follow the
 * order of `before`, updates and inserts the order of `after`.
 */
export function diffByKey<T>(
  before: ReadonlyMap<string, T>,
  after: ReadonlyMap<string, T>,
  changed: (before: T, after: T) => boolean,
): { deleted: string[]; updated: [string, T][]; inserted: [string, T][] } {
  const updated: [string, T][] = []
  const inserted: [string, T][] = []
  for (const [key, value] of after) {
    const previous = before.get(key)
    if (previous === undefined) {
      inserted.push([key, value])
    } else if (changed(previous, value)) {
      updated.push([key, value])
    }
  }
  return { deleted: [...before.keys()].filter((key) => !after.has(key)), updated, inserted }
}
