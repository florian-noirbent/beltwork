import measuredBases from './buildingBases.json'

/** Where the base of a building is on its image, as shares of the image's width and height. */
export type BuildingBase = {
  left: number
  right: number
  bottom: number
  /** What to multiply the image's height by for its base to lie on the station's 30 degree grid. */
  flatten: number
}

const bases: Readonly<Record<string, BuildingBase | undefined>> = measuredBases

/** A base for an image that was not measured: what most of the art is close to. */
const DEFAULT_BASE: BuildingBase = { left: 0.05, right: 0.95, bottom: 0.93, flatten: 0.95 }

/**
 * @param iconPath Path of a building image, such as `/img/icons/buildings/bld_refinery_lv5.webp`.
 * @returns The base measured on the image (`npm run assets:measure`), or a usual one.
 */
export function getBuildingBase(iconPath: string): BuildingBase {
  const iconId = iconPath.slice(iconPath.lastIndexOf('/') + 1).replace(/\.\w+$/, '')
  return bases[iconId] ?? DEFAULT_BASE
}
