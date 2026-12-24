import { toQuantity, type Quantity } from '../quantity.js'

/**
 * Splits a cargo into whole units in proportion to a composition, with the largest remainder
 * method. Ties go to the resource key that sorts first by code unit. Resources that end with zero
 * units are left out.
 */
export function allocateResourceBreakdown(
  quantity: number,
  composition: Readonly<Record<string, number>>,
): Map<string, Quantity> {
  if (quantity <= 0) {
    return new Map()
  }

  // By UTF-16 code unit, not with localeCompare, so the order does not depend on the machine. It
  // comes before the sum, whose rounding depends on the order of its terms.
  const entries = Object.entries(composition)
    .filter(([, ratio]) => ratio > 0)
    .sort(([left], [right]) => (left < right ? -1 : 1))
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
  // The sort is stable, so ties stay in the order of the keys.
  allocations.sort((left, right) => right.remainder - left.remainder)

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
