import { type Quantity, toQuantity } from '../quantity.js'

/**
 * Builds a station inventory from plain whole numbers, for test fixtures.
 *
 * @param entries Resource ids and amounts.
 * @returns The inventory, every amount checked by `toQuantity`.
 */
export function quantityMap(entries: Iterable<readonly [string, number]>): Map<string, Quantity> {
  return new Map([...entries].map(([id, amount]) => [id, toQuantity(amount)]))
}
