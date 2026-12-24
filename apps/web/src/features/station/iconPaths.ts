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
 *
 * Several entities have more than one image: a building has a look per stage of levels
 * (`<icon>_lv<level>`), an asteroid template and a station tier have variants (`<icon>_v<n>`), and
 * the cycler has one image per faction. The helpers below pick among the images that exist, from
 * the list the build serves (`virtual:beltwork-icons`), so art that is not generated yet falls back
 * to the base image instead of a broken one. A variant is picked from a hash of the entity's id, so
 * one entity always shows the same image.
 */

import type { HubOperator } from '@beltwork/contracts'
import { availableIcons } from 'virtual:beltwork-icons'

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
  portrait: 'players',
} as const

/** A family of generated icons. */
export type IconFamily = keyof typeof iconFamilyFolders

/**
 * The icons that exist, as `<folder>/<icon id>`, such as `asteroids/ast_icy_rare_v2`. Tests pass
 * their own.
 */
export type AvailableIcons = ReadonlySet<string>

const servedIcons: AvailableIcons = new Set(availableIcons)

function exists(family: IconFamily, iconId: string, available: AvailableIcons): boolean {
  return available.has(`${iconFamilyFolders[family]}/${iconId}`)
}

/**
 * A stable 32-bit hash of an id (FNV-1a), so an entity keeps its variant from one load to the next.
 *
 * @param id Any id, such as a UUID.
 * @returns A whole number from 0 to 2^32 - 1.
 */
export function hashId(id: string): number {
  let hash = 0x811c9dc5
  for (let index = 0; index < id.length; index += 1) {
    hash ^= id.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

/**
 * Picks one of the variants `<iconId>_v1`, `<iconId>_v2`... that exist, from a hash of an id. The
 * variants are counted from `_v1` up to the first that is missing.
 *
 * @returns The variant's icon id, or `null` when `<iconId>_v1` does not exist.
 */
function pickVariant(
  family: IconFamily,
  iconId: string,
  entityId: string,
  available: AvailableIcons,
): string | null {
  let count = 0
  while (exists(family, `${iconId}_v${String(count + 1)}`, available)) {
    count += 1
  }
  return count === 0 ? null : `${iconId}_v${String((hashId(entityId) % count) + 1)}`
}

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
  // The hub and cycler icons may not be generated yet (`gameconfig/README.md`, "Icon
  // generation"), so they fall back to the station icon, which is. The map draws a coloured disk
  // while an icon fails to load, so these fallbacks only serve an `<img>`.
  hub: getIconPath('station', 'default_station'),
  cycler: getIconPath('station', 'default_station'),
  portrait: getIconPath('portrait', 'player_commander_v1'),
}

/**
 * @param portrait A commander portrait, from 1 to `COMMANDER_PORTRAIT_COUNT` (the profile's
 *   `portrait`).
 * @returns Its image, such as `/img/icons/players/player_commander_v7.webp` (entry
 *   `player_commander` of `gameconfig/game_assets.json`).
 */
export function getCommanderPortraitPath(portrait: number): string {
  return getIconPath('portrait', `player_commander_v${String(portrait)}`)
}

/**
 * @param buildingIconId The icon id of a building type, such as `bld_refinery`.
 * @param level The building's built level.
 * @param available The icons that exist.
 * @returns The look of the highest stage at or below the level whose image exists
 *   (`bld_refinery_lv5` at level 6, when it exists), else the base icon.
 */
export function getBuildingIconPath(
  buildingIconId: string,
  level: number,
  available: AvailableIcons = servedIcons,
): string {
  return getBuildingIcon(buildingIconId, level, available).iconPath
}

/**
 * @param buildingIconId The icon id of a building type, such as `bld_refinery`.
 * @param level The building's built level.
 * @param available The icons that exist.
 * @returns The path of the look `getBuildingIconPath` picks, and the level that look starts at:
 *   1 for the base icon.
 */
export function getBuildingIcon(
  buildingIconId: string,
  level: number,
  available: AvailableIcons = servedIcons,
): { iconPath: string; fromLevel: number } {
  for (let stage = Math.floor(level); stage >= 2; stage -= 1) {
    const stageIconId = `${buildingIconId}_lv${String(stage)}`
    if (exists('building', stageIconId, available)) {
      return { iconPath: getIconPath('building', stageIconId), fromLevel: stage }
    }
  }
  return { iconPath: getIconPath('building', buildingIconId), fromLevel: 1 }
}

/** The size of the base look of a building on its pad, as a fraction of the size of its last look. */
export const BUILDING_BASE_SCALE = 0.5

/**
 * How large to draw a building's look on its pad. Every look fills its image, so a later, bigger
 * look would otherwise shrink everything in it: the scale grows with the level the look starts
 * at, from {@link BUILDING_BASE_SCALE} for the base icon to nearly 1 for the look of the last
 * levels, and keeps one scale across the stages.
 *
 * @param fromLevel The level the drawn look starts at (1 for the base icon).
 * @param maxLevel The building type's maximum level.
 * @returns A factor from `BUILDING_BASE_SCALE` to 1.
 */
export function buildingIconScale(fromLevel: number, maxLevel: number): number {
  if (maxLevel <= 1) {
    return 1
  }
  const progress = Math.min(1, Math.max(0, (fromLevel - 1) / (maxLevel - 1)))
  return BUILDING_BASE_SCALE + (1 - BUILDING_BASE_SCALE) * progress
}

/**
 * @param asteroidIconId The icon id of an asteroid template, such as `ast_metal_rich`.
 * @param asteroidId The asteroid's id, which picks its variant.
 * @param available The icons that exist.
 * @returns The path of one of the template's variants (`ast_metal_rich_v3`), or of the template's
 *   icon when it has none.
 */
export function getAsteroidIconPath(
  asteroidIconId: string,
  asteroidId: string = '',
  available: AvailableIcons = servedIcons,
): string {
  return getIconPath(
    'asteroid',
    pickVariant('asteroid', asteroidIconId, asteroidId, available) ?? asteroidIconId,
  )
}

/** @returns The icon of an asteroid whose template the player does not know. */
export function getDefaultAsteroidIconPath(): string {
  return getIconPath('asteroid', 'ast_default')
}

/**
 * @param tier The station's visual tier (`station_tiers` of `gameconfig/buildings.json`).
 * @param stationId The station's id, which picks its variant.
 * @param available The icons that exist.
 * @returns One of the variants of the tier (`station_t2_v4`); when the tier has none yet, one of
 *   the highest tier below that has some; else the default station icon.
 */
export function getStationIconPath(
  tier: number = 1,
  stationId: string = '',
  available: AvailableIcons = servedIcons,
): string {
  for (let candidate = Math.floor(tier); candidate >= 1; candidate -= 1) {
    const variant = pickVariant('station', `station_t${String(candidate)}`, stationId, available)
    if (variant !== null) {
      return getIconPath('station', variant)
    }
  }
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
 * Which faction's ship flies a week's cycler. One cycler collects the deliveries of both issuers
 * (ADR-0011, section 2), so the faction is cosmetic: a hash of the week's id picks it, and every
 * player sees the same ship that week.
 *
 * @param weekId The contract week's id.
 * @returns `mars` or `moon`.
 */
export function cyclerFaction(weekId: string): HubOperator {
  return hashId(weekId) % 2 === 0 ? 'mars' : 'moon'
}

/**
 * @param weekId The contract week's id, which picks the faction's ship.
 * @param available The icons that exist.
 * @returns The icon of the faction's cycler (`/img/icons/cyclers/cycler_mars.webp`, entries
 *   `cycler_mars` and `cycler_moon` of `gameconfig/game_assets.json`) when it exists, else the
 *   Aldrin Cycler's (`aldrin_cycler`).
 */
export function getCyclerIconPath(
  weekId: string = '',
  available: AvailableIcons = servedIcons,
): string {
  const factionIconId = `cycler_${cyclerFaction(weekId)}`
  return getIconPath(
    'cycler',
    exists('cycler', factionIconId, available) ? factionIconId : 'aldrin_cycler',
  )
}
