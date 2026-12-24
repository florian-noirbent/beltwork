import { type Quantity, toQuantity } from '../quantity.js'

export function quantityMap(entries: Iterable<readonly [string, number]>): Map<string, Quantity> {
  return new Map([...entries].map(([id, amount]) => [id, toQuantity(amount)]))
}
