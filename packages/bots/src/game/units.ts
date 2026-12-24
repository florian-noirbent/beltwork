export type Units = ReadonlyMap<string, number>

export function addUnits(units: Map<string, number>, resource: string, amount: number): void {
  units.set(resource, (units.get(resource) ?? 0) + amount)
}

export function unitsOf(units: Units, resource: string): number {
  return units.get(resource) ?? 0
}

export function permille(value: number): number {
  return value / 1000
}
