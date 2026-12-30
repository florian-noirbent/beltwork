import type { InventoryRow } from '../../types/app'

/** More kinds at once than this would be a cloud. */
const MAX_KINDS = 3

/**
 * What the station holds more of than before, the largest gains first. `leaveOut` gives what is left to
 * show of a gain.
 */
export function goodsGained(
  previous: readonly InventoryRow[],
  next: readonly InventoryRow[],
  leaveOut: (resourceKey: string, amount: number) => number = (_, amount) => amount,
): InventoryRow[] {
  const before = new Map(previous.map(({ resourceKey, amount }) => [resourceKey, amount]))
  return next
    .map(({ resourceKey, amount }) => ({
      resourceKey,
      amount: amount - (before.get(resourceKey) ?? 0),
    }))
    .filter(({ amount }) => amount > 0)
    .map(({ resourceKey, amount }) => ({ resourceKey, amount: leaveOut(resourceKey, amount) }))
    .filter(({ amount }) => amount > 0)
    .sort((a, b) => b.amount - a.amount)
    .slice(0, MAX_KINDS)
}
