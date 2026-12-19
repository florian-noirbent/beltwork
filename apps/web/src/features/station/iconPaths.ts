/**
 * Paths of the generated icons.
 *
 * The sources are the PNGs under `public/assets/icons`; the client loads the WebP copy of each at
 * the size it draws it, under `/img/icons` (`build/optimizedImages.ts`).
 *
 * Each family of icons has its own folder, the one `scripts/generate-assets-openai.mjs` writes to.
 * Which icon a resource, building type or blueprint uses is not decided here: the catalog
 * (`features/catalog`) gives each entry its icon id, from `gameconfig/`. Asteroid, station, hub and
 * cycler icons are not in the catalog, so their paths are built here.
 */

import type { HubOperator } from '@beltwork/contracts'

const ICON_ROOT = '/img/icons'

/** Folder of each icon family. `ressources` is the folder name the generator uses. */
const iconFamilyFolders = {
  resource: 'ressources',
  building: 'buildings',
  blueprint: 'blueprints',
  asteroid: 'asteroids',
  station: 'stations',
  hub: 'hubs',
  cycler: 'cyclers',
} as const

/** A family of generated icons. */
export type IconFamily = keyof typeof iconFamilyFolders

/**
 * Builds the path of a generated icon.
 *
 * @param family The family of the icon, which picks its folder.
 * @param iconId The icon id, such as `res_metals`, without extension.
 * @returns The public path of the icon, such as `/img/icons/ressources/res_metals.webp`.
 */
export function getIconPath(family: IconFamily, iconId: string): string {
  return `${ICON_ROOT}/${iconFamilyFolders[family]}/${iconId}.webp`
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
  // The hub icons are not generated yet (`gameconfig/README.md`, "Icon generation"), so a hub
  // falls back to the station icon, which is.
  hub: getIconPath('station', 'default_station'),
  // The cycler icon is not generated yet either. The map draws an amber disk while an icon fails
  // to load, so this fallback only serves an `<img>`.
  cycler: getIconPath('station', 'default_station'),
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

/**
 * @param operator Who runs the hub.
 * @returns The icon of a hub on the map: one per operator, such as
 *   `/img/icons/hubs/hub_mars.webp` (entries `hub_mars` and `hub_moon` of
 *   `gameconfig/game_assets.json`).
 */
export function getHubIconPath(operator: HubOperator): string {
  return getIconPath('hub', `hub_${operator}`)
}

/**
 * @returns The icon of the Aldrin Cycler on the map, `/img/icons/cyclers/aldrin_cycler.webp`
 *   (entry `aldrin_cycler` of `gameconfig/game_assets.json`).
 */
export function getCyclerIconPath(): string {
  return getIconPath('cycler', 'aldrin_cycler')
}
