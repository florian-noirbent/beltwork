/**
 * Units a launch reserves on an asteroid (decision D15, ADR-0010): as many as the rig carries, at
 * most the units the asteroid has left. The launch (`launchMiningOperation`) and the trip preview
 * (`previewMiningTrip`) both read the haul here, so the preview shows the haul the launch fixes.
 *
 * @param cargoUnits Units the rig carries at most.
 * @param availableUnits Units on the asteroid that no operation holds, 0 for a depleted asteroid.
 * @returns `min(cargoUnits, availableUnits)`, and 0 when either is 0 or less.
 */
export function miningHaulUnits(cargoUnits: number, availableUnits: number): number {
  return Math.max(0, Math.min(cargoUnits, availableUnits))
}
