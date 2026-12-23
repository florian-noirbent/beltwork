/** Whole units (or an estimate of them) by resource id. */
export type Units = ReadonlyMap<string, number>

/** Adds units of a resource to a mutable count. */
export function addUnits(units: Map<string, number>, resource: string, amount: number): void {
  units.set(resource, (units.get(resource) ?? 0) + amount)
}

/** The units of a resource, zero when there are none. */
export function unitsOf(units: Units, resource: string): number {
  return units.get(resource) ?? 0
}

/** A share given in thousandths. */
export function permille(value: number): number {
  return value / 1000
}
