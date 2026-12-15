/**
 * Paths of the generated icons under `public/assets/icons`.
 *
 * Each family of icons has its own folder, the one `scripts/generate-assets-openai.mjs` writes to.
 * Which icon a resource, building type or blueprint uses is not decided here: the catalog
 * (`features/catalog`) gives each entry its icon id, from `gameconfig/`. Asteroid and station
 * icons are not in the catalog, so their paths are built here.
 */

const ICON_ROOT = '/assets/icons'

/** Folder of each icon family. `ressources` is the folder name the generator uses. */
const iconFamilyFolders = {
  resource: 'ressources',
  building: 'buildings',
  blueprint: 'blueprints',
  asteroid: 'asteroids',
  station: 'stations',
} as const

/** A family of generated icons. */
export type IconFamily = keyof typeof iconFamilyFolders

/**
 * Builds the path of a generated icon.
 *
 * @param family The family of the icon, which picks its folder.
 * @param iconId The icon id, such as `res_metals`, without extension.
 * @returns The public path of the PNG, such as `/assets/icons/ressources/res_metals.png`.
 */
export function getIconPath(family: IconFamily, iconId: string): string {
  return `${ICON_ROOT}/${iconFamilyFolders[family]}/${iconId}.png`
}

/**
 * Icon shown for each family when the icon of an entry is unknown or fails to load.
 */
export const iconFallbackPaths: Readonly<Record<IconFamily, string>> = {
  resource: getIconPath('resource', 'res_metals'),
  building: getIconPath('building', 'bld_refinery'),
  blueprint: getIconPath('blueprint', 'bp_refine_metal_plates'),
  asteroid: getIconPath('asteroid', 'ast_common_chondrite'),
  station: getIconPath('station', 'default_station'),
}

/**
 * @param asteroidIconId The icon id of an asteroid template, such as `ast_metal_rich`.
 * @returns The path of the asteroid icon.
 */
export function getAsteroidIconPath(asteroidIconId: string): string {
  return getIconPath('asteroid', asteroidIconId)
}

/** @returns The icon of an asteroid whose template the player does not know. */
export function getDefaultAsteroidIconPath(): string {
  return getIconPath('asteroid', 'ast_default')
}

/** @returns The icon of a station on the map. */
export function getStationIconPath(): string {
  return iconFallbackPaths.station
}
