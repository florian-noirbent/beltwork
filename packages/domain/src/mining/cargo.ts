import { toQuantity, type Quantity } from '../quantity.js'

/**
 * Splits a rig's cargo into whole units per resource, in proportion to an asteroid composition,
 * with the largest remainder method:
 *
 * 1. Each resource gets the whole part of `quantity * ratio / sum of ratios`.
 * 2. The units left over go one each to the resources with the largest fractional parts. Ties go
 *    to the resource key that sorts first by UTF-16 code unit (`<` on strings), on every machine.
 *
 * Resources with a ratio of zero or less are ignored, and resources that end with zero units are
 * left out of the result.
 *
 * @param quantity Whole units carried by the rig.
 * @param composition Ratio per resource key, such as `{ "iron_ore": 0.7, "water_ice": 0.3 }`. The
 *   ratios need not sum to 1.
 * @returns Units per resource key. Their sum is `quantity` when `quantity` is a whole number above
 *   zero and at least one ratio is above zero, and the map is empty otherwise.
 */
export function allocateResourceBreakdown(
  quantity: number,
  composition: Readonly<Record<string, number>>,
): Map<string, Quantity> {
  if (quantity <= 0) {
    return new Map()
  }

  const entries = Object.entries(composition).filter(([, ratio]) => ratio > 0)
  if (entries.length === 0) {
    return new Map()
  }

  const totalRatio = entries.reduce((accumulator, [, ratio]) => accumulator + ratio, 0)
  if (totalRatio <= 0) {
    return new Map()
  }

  const allocations = entries.map(([resourceKey, ratio]) => {
    const exact = (quantity * ratio) / totalRatio
    const base = Math.floor(exact)
    return {
      resourceKey,
      base,
      remainder: exact - base,
    }
  })

  let unallocated = quantity - allocations.reduce((sum, item) => sum + item.base, 0)
  allocations.sort((left, right) => {
    if (right.remainder !== left.remainder) {
      return right.remainder - left.remainder
    }
    // Compared by UTF-16 code unit, not with localeCompare: the order must not depend on the
    // locale of the machine. The keys of one composition are distinct, so they are never equal.
    return left.resourceKey < right.resourceKey ? -1 : 1
  })

  for (const item of allocations) {
    if (unallocated <= 0) {
      break
    }
    item.base += 1
    unallocated -= 1
  }

  return new Map(
    allocations
      .filter((item) => item.base > 0)
      .map((item) => [item.resourceKey, toQuantity(item.base, item.resourceKey)]),
  )
}
