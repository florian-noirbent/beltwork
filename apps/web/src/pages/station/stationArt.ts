import { getImagePath } from '../../features/assets/imagePath'
import type { ShipKind } from './stationShips'

/**
 * The separate images the station scene is composed of. Each element is placed on the grid of
 * `slotLayout.ts` on its own. Pipes, containers and berths are painted on the platform. The sources
 * are the PNGs under `public/assets/station`.
 */

const STATION_ART_ROOT = 'station'

export const PLATFORM_PATH = getImagePath(`${STATION_ART_ROOT}/platform`)

export type StationSprite = {
  path: string
  /** In grid units. */
  widthUnits: number
  /** The point of the image that stands on the grid position, as shares of its width and height. */
  anchor: { x: number; y: number }
}

/** Where the lamp is on the image, and how it blinks. */
type SpriteLamp = {
  x: number
  y: number
  color: string
  periodMs: number
  /** Share of the period the lamp is lit. */
  duty: number
}

type StationDecoration = StationSprite & {
  id: string
  /** On the outer ring, in grid units. The floor of the deck hides what reaches over it. */
  position: { x: number; y: number }
  lamp?: SpriteLamp
}

function sprite(name: string, widthUnits: number, anchorX: number, anchorY: number): StationSprite {
  return {
    path: getImagePath(`${STATION_ART_ROOT}/${name}`),
    widthUnits,
    anchor: { x: anchorX, y: anchorY },
  }
}

const RED = '#ff5d5d'
const AMBER = '#ffbf57'

const solarRight = sprite('solar-right', 3.5, 0.5, 0.78)

/** The only decoration the player can open (`ControlTowerPanel`). */
export const controlTower: StationDecoration = {
  id: 'tower',
  position: { x: -4.7, y: -8.9 },
  ...sprite('tower', 2.9, 0.502, 0.866),
  lamp: { x: 0.704, y: 0.075, color: RED, periodMs: 3400, duty: 0.12 },
}

/** From back to front. */
export const stationDecorations: readonly StationDecoration[] = [
  controlTower,
  {
    id: 'generator',
    position: { x: -1.5, y: -8.8 },
    ...sprite('generator', 2.6, 0.503, 0.713),
    lamp: { x: 0.145, y: 0.5, color: AMBER, periodMs: 5200, duty: 0.6 },
  },
  {
    id: 'tanks',
    position: { x: 1.7, y: -8.8 },
    ...sprite('tanks', 2.9, 0.516, 0.737),
  },
  {
    id: 'antenna',
    position: { x: 5, y: -8.9 },
    ...sprite('antenna', 2.3, 0.5, 0.883),
    lamp: { x: 0.485, y: 0.022, color: RED, periodMs: 2600, duty: 0.14 },
  },
  {
    id: 'crane',
    position: { x: 8.5, y: -7.8 },
    ...sprite('crane', 4.4, 0.285, 0.84),
  },
  {
    id: 'solar-left',
    position: { x: -9.95, y: -5.95 },
    ...sprite('solar-left', 3.5, 0.5, 0.78),
  },
  { id: 'solar-right-back', position: { x: 11.05, y: -4.95 }, ...solarRight },
  {
    id: 'dish',
    position: { x: -13.3, y: -2.8 },
    ...sprite('dish', 3.7, 0.648, 0.848),
  },
  { id: 'solar-right-front', position: { x: 13.4, y: -2.6 }, ...solarRight },
]

/** Ships fly to the lower right in their images; the freighter flies to the upper right. */
export const shipSprites: Readonly<Record<ShipKind, StationSprite>> = {
  rig: sprite('rig', 2.9, 0.42, 0.62),
  freighter: sprite('freighter', 4.6, 0.5, 0.66),
  shuttle: sprite('shuttle', 2.6, 0.5, 0.62),
}
