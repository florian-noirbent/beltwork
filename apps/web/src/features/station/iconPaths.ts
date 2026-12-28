/**
 * Paths of the generated icons: the WebP copies that `build/optimizedImages.ts` writes.
 *
 * The catalog gives most entries their icon id. The helpers below pick among the looks and variants
 * that exist (`virtual:beltwork-images`), so art that is not generated yet falls back to a base
 * image. A variant is picked from a hash of the entity's id, so one entity always shows the same
 * image.
 */

import type { HubOperator } from '@beltwork/contracts'
import { imageVersions } from 'virtual:beltwork-images'
import { getImagePath } from '../assets/imagePath'

const ICON_ROOT = 'icons'

/** `ressources` is the folder name the generator uses. */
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

export type IconFamily = keyof typeof iconFamilyFolders

/** As `<folder>/<icon id>`, such as `asteroids/ast_icy_rare_v2`. */
type AvailableIcons = ReadonlySet<string>

const servedIcons: AvailableIcons = new Set(
  Object.keys(imageVersions)
    .filter((name) => name.startsWith(`${ICON_ROOT}/`))
    .map((name) => name.slice(ICON_ROOT.length + 1)),
)

function exists(family: IconFamily, iconId: string, available: AvailableIcons): boolean {
  return available.has(`${iconFamilyFolders[family]}/${iconId}`)
}

/** FNV-1a: an entity keeps its variant from one load to the next. */
export function hashId(id: string): number {
  let hash = 0x811c9dc5
  for (let index = 0; index < id.length; index += 1) {
    hash ^= id.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

/** The variants are counted from `_v1` up to the first that is missing. */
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

export function getIconPath(family: IconFamily, iconId: string): string {
  return getImagePath(`${ICON_ROOT}/${iconFamilyFolders[family]}/${iconId}`)
}

/** For an icon that is unknown or fails to load. */
export const iconFallbackPaths: Readonly<Record<IconFamily, string>> = {
  resource: getIconPath('resource', 'res_metals'),
  building: getIconPath('building', 'bld_refinery'),
  blueprint: getIconPath('blueprint', 'bp_refine_metal_plates'),
  asteroid: getIconPath('asteroid', 'ast_common_chondrite'),
  station: getIconPath('station', 'default_station'),
  // The hub and cycler icons may not be generated yet. The map draws a coloured disk while an icon
  // fails to load, so these fallbacks only serve an `<img>`.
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
 * The look of the highest stage at or below the level whose image exists, else the base icon, and
 * the level that look starts at.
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

/** As a fraction of the size of its last look. */
export const BUILDING_BASE_SCALE = 0.5

/**
 * Every look fills its image, so a later, bigger look would otherwise shrink everything in it: the
 * scale grows with the level the look starts at.
 */
export function buildingIconScale(fromLevel: number, maxLevel: number): number {
  if (maxLevel <= 1) {
    return 1
  }
  const progress = Math.min(1, Math.max(0, (fromLevel - 1) / (maxLevel - 1)))
  return BUILDING_BASE_SCALE + (1 - BUILDING_BASE_SCALE) * progress
}

/** A variant of the template, or its icon when it has none. */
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

export function getDefaultAsteroidIconPath(): string {
  return getIconPath('asteroid', 'ast_default')
}

/**
 * A variant of the tier or of the highest tier below that has some, else the default station icon.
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

/** One per operator (`hub_mars` and `hub_moon` of `gameconfig/game_assets.json`). */
export function getHubIconPath(operator: HubOperator): string {
  return getIconPath('hub', `hub_${operator}`)
}

/**
 * Which faction's ship flies a week's cycler. It is cosmetic: a hash of the week's id picks it, so
 * every player sees the same ship.
 */
export function cyclerFaction(weekId: string): HubOperator {
  return hashId(weekId) % 2 === 0 ? 'mars' : 'moon'
}

/** The icon of the faction, or the Aldrin Cycler's when it does not exist. */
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
