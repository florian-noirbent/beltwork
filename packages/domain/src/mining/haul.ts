/** A rig reserves what it can carry, at most what the asteroid has left (ADR-0010). */
export function miningHaulUnits(cargoUnits: number, availableUnits: number): number {
  return Math.max(0, Math.min(cargoUnits, availableUnits))
}
