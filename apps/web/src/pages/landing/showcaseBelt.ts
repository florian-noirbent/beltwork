import { t } from '@lingui/core/macro'
import type { CraftColors } from '../map/render/mapCanvas'
import {
  getAsteroidIconPath,
  getHubIconPath,
  getStationIconPath,
} from '../../features/station/iconPaths'

/**
 * The example belt of the landing page. Positions are shares of the view, so the belt fills any
 * shape of screen.
 */

type Point = { x: number; y: number }

export type BeltBody = Point & {
  id: string
  iconPath: string
  size: 'small' | 'medium' | 'large'
  label?: string
}

const asteroid = (id: string, template: string, x: number, y: number): BeltBody => ({
  id,
  iconPath: getAsteroidIconPath(`ast_${template}`, id),
  size: 'small',
  x,
  y,
})

const station = (id: string, tier: number, x: number, y: number): BeltBody => ({
  id,
  iconPath: getStationIconPath(tier, id),
  size: 'medium',
  x,
  y,
})

/** The visitor's own station. */
export const HOME = { x: 0.5, y: 0.56 }
const MARS = { x: 0.86, y: 0.26 }
const MOON = { x: 0.13, y: 0.76 }

export const beltBodies: readonly BeltBody[] = [
  { id: 'mars', iconPath: getHubIconPath('mars'), size: 'large', label: t`Mars hub`, ...MARS },
  { id: 'moon', iconPath: getHubIconPath('moon'), size: 'large', label: t`Moon hub`, ...MOON },
  { ...station('home', 4, HOME.x, HOME.y), size: 'large', label: t`Your station` },
  station('north', 2, 0.29, 0.2),
  station('east', 3, 0.77, 0.7),
  station('west', 1, 0.08, 0.36),
  asteroid('a', 'metal_rich', 0.4, 0.33),
  asteroid('b', 'common_chondrite', 0.63, 0.38),
  asteroid('c', 'icy_rare', 0.61, 0.84),
  asteroid('d', 'carbonaceous', 0.36, 0.72),
  asteroid('e', 'conductor_veined', 0.68, 0.14),
  asteroid('f', 'common_chondrite', 0.21, 0.5),
  asteroid('g', 'metal_rich', 0.93, 0.56),
  asteroid('h', 'carbonaceous', 0.5, 0.12),
  asteroid('i', 'common_chondrite', 0.9, 0.88),
]

const RIG: CraftColors = {
  route: 'rgba(110, 168, 255, 0.45)',
  craft: 'rgba(129, 231, 237, 0.95)',
}
const FREIGHTER: CraftColors = {
  route: 'rgba(196, 181, 253, 0.5)',
  craft: 'rgba(196, 181, 253, 0.95)',
}

type BeltRoute = {
  from: Point
  to: Point
  colors: CraftColors
  /** Out and back. */
  periodMs: number
  /** Share of the period the craft has flown at the start. */
  phase: number
}

const bodyAt = (id: string): Point => {
  const body = beltBodies.find((candidate) => candidate.id === id)
  if (!body) {
    throw new Error(`The example belt has no body "${id}".`)
  }
  return body
}

export const beltRoutes: readonly BeltRoute[] = [
  { from: HOME, to: bodyAt('a'), colors: RIG, periodMs: 16_000, phase: 0.2 },
  { from: HOME, to: bodyAt('c'), colors: RIG, periodMs: 19_000, phase: 0.35 },
  { from: HOME, to: MARS, colors: FREIGHTER, periodMs: 34_000, phase: 0.3 },
  { from: bodyAt('east'), to: bodyAt('g'), colors: RIG, periodMs: 14_000, phase: 0.6 },
  { from: bodyAt('north'), to: bodyAt('a'), colors: RIG, periodMs: 15_000, phase: 0.75 },
  { from: bodyAt('west'), to: MOON, colors: FREIGHTER, periodMs: 28_000, phase: 0.1 },
]

/** Where the craft of a route is, as shares of the view. */
export function craftPosition({ from, to, periodMs, phase }: BeltRoute, timeMs: number): Point {
  const cycle = (timeMs / periodMs + phase) % 1
  const progress = cycle < 0.5 ? cycle * 2 : 2 - cycle * 2
  return { x: from.x + (to.x - from.x) * progress, y: from.y + (to.y - from.y) * progress }
}
