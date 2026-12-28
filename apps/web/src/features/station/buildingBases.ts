import measuredBases from './buildingBases.json'

/** As shares of the image's width and height. */
type BuildingBase = {
  left: number
  right: number
  bottom: number
  /** What to multiply the image's height by for its base to lie on the station's 30 degree grid. */
  flatten: number
}

const bases: Readonly<Record<string, BuildingBase | undefined>> = measuredBases

/** For an image that was not measured: what most of the art is close to. */
const DEFAULT_BASE: BuildingBase = { left: 0.05, right: 0.95, bottom: 0.93, flatten: 0.95 }

/** As measured by `npm run assets:measure`. */
export function getBuildingBase(iconPath: string): BuildingBase {
  const iconId = iconPath.slice(iconPath.lastIndexOf('/') + 1).replace(/\.\w+(\?.*)?$/, '')
  return bases[iconId] ?? DEFAULT_BASE
}
