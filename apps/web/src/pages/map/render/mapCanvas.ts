import type { ActiveMiningOperationRow, MapElement, MapElementRef } from '../../../types/app'
import { loadImage } from '../../render/loadImage'
import type { WithMapEntityRenderer } from '../panels/types'
import { asteroidIconSize } from './asteroidSize'
import type { WorldBounds } from './mapCamera'

export type CameraState = {
  scale: number
  offsetX: number
  offsetY: number
}

type MiningOverlayInput = {
  playerStation: { id: string; x: number; y: number } | null
  operations: ActiveMiningOperationRow[]
  /** Where each rig flies to (`rigTarget`). */
  targetByOperationId: ReadonlyMap<string, { x: number; y: number }>
  nowMs: number
}

export function drawBackgroundAndWorldBorder(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  camera: CameraState,
  worldBounds: WorldBounds,
) {
  // The ambient layer under this canvas (`ambient.ts`) paints the sky, so this one stays clear.
  context.clearRect(0, 0, width, height)

  context.strokeStyle = 'rgba(150, 180, 220, 0.14)'
  context.lineWidth = 1
  context.strokeRect(
    worldBounds.minX * camera.scale + camera.offsetX,
    worldBounds.minY * camera.scale + camera.offsetY,
    (worldBounds.maxX - worldBounds.minX) * camera.scale,
    (worldBounds.maxY - worldBounds.minY) * camera.scale,
  )
}

function drawIconOrFallback(
  context: CanvasRenderingContext2D,
  image: HTMLImageElement,
  x: number,
  y: number,
  size: number,
  fallbackColor: string,
  glow: string | null = null,
) {
  context.save()
  if (glow) {
    context.shadowColor = glow
    context.shadowBlur = size * 0.45
  }
  if (image.complete && image.naturalWidth > 0) {
    context.drawImage(image, x - size / 2, y - size / 2, size, size)
    context.restore()
    return
  }

  // A disk in the entity's colour while its art loads or is missing.
  if (typeof context.createRadialGradient === 'function') {
    const gradient = context.createRadialGradient(x - size / 10, y - size / 10, 0, x, y, size / 3)
    gradient.addColorStop(0, 'rgba(255, 255, 255, 0.55)')
    gradient.addColorStop(0.35, fallbackColor)
    gradient.addColorStop(1, fallbackColor)
    context.fillStyle = gradient
  } else {
    context.fillStyle = fallbackColor
  }
  context.beginPath()
  context.arc(x, y, size / 3, 0, Math.PI * 2)
  context.fill()
  context.restore()
}

/** How much larger an entity under the pointer is drawn. */
const HOVER_SCALE = 1.14

export function drawEntity(
  context: CanvasRenderingContext2D,
  element: MapElement,
  withRenderer: WithMapEntityRenderer,
  camera: CameraState,
  imageCache: Map<string, HTMLImageElement>,
  onImageReady: () => void,
  selectedRef: MapElementRef | null,
  hoveredRef: MapElementRef | null = null,
) {
  const isSelected =
    selectedRef !== null && selectedRef.type === element.type && selectedRef.id === element.data.id
  const isHovered =
    hoveredRef !== null && hoveredRef.type === element.type && hoveredRef.id === element.data.id
  const { coordinates, iconSize, iconPath, fallbackColor, selectionStyle } = withRenderer(
    element,
    (renderer, data) => ({
      coordinates: renderer.getCoordinates(data),
      iconSize: renderer.getIconSize(data, camera.scale),
      iconPath: renderer.getIconPath(data),
      fallbackColor: renderer.getFallbackColor(data),
      // Only the selected entity draws a selection ring.
      selectionStyle: isSelected ? renderer.getSelectionStyle(data) : null,
    }),
  )
  const icon = loadImage(iconPath, imageCache, onImageReady)

  const x = coordinates.x * camera.scale + camera.offsetX
  const y = coordinates.y * camera.scale + camera.offsetY
  drawIconOrFallback(
    context,
    icon,
    x,
    y,
    isHovered ? iconSize * HOVER_SCALE : iconSize,
    fallbackColor,
    isHovered || isSelected ? 'rgba(91, 224, 230, 0.55)' : null,
  )

  if (selectionStyle) {
    const radius = iconSize * selectionStyle.radiusScale
    context.save()
    context.strokeStyle = selectionStyle.strokeStyle
    context.lineWidth = selectionStyle.lineWidth
    context.beginPath()
    context.arc(x, y, radius, 0, Math.PI * 2)
    // Four short ticks outside the ring, like a targeting reticle.
    for (let quarter = 0; quarter < 4; quarter += 1) {
      const angle = (quarter * Math.PI) / 2 - Math.PI / 4
      context.moveTo(x + Math.cos(angle) * (radius + 4), y + Math.sin(angle) * (radius + 4))
      context.lineTo(x + Math.cos(angle) * (radius + 9), y + Math.sin(angle) * (radius + 9))
    }
    context.stroke()
    context.restore()
  }
}

/** Between a mined asteroid's icon and the dashed ring around it. */
const MINING_RING_GAP_PX = 6

export function drawMiningOperationOverlays(
  context: CanvasRenderingContext2D,
  camera: CameraState,
  input: MiningOverlayInput,
) {
  if (!input.playerStation) {
    return
  }

  const miningRingRadius = asteroidIconSize(camera.scale) / 2 + MINING_RING_GAP_PX
  for (const operation of input.operations) {
    const asteroidCoordinates = input.targetByOperationId.get(operation.id)
    if (!asteroidCoordinates) {
      continue
    }

    const stationScreenX = input.playerStation.x * camera.scale + camera.offsetX
    const stationScreenY = input.playerStation.y * camera.scale + camera.offsetY
    const asteroidScreenX = asteroidCoordinates.x * camera.scale + camera.offsetX
    const asteroidScreenY = asteroidCoordinates.y * camera.scale + camera.offsetY

    if (operation.status === 'mining') {
      context.save()
      context.setLineDash([4, 4])
      context.strokeStyle = 'rgba(129, 231, 237, 0.85)'
      context.lineWidth = 2
      context.beginPath()
      context.arc(asteroidScreenX, asteroidScreenY, miningRingRadius, 0, Math.PI * 2)
      context.stroke()
      context.restore()
      continue
    }

    if (operation.status !== 'flying_to_destination' && operation.status !== 'returning') {
      continue
    }

    const progress = resolvePhaseProgress(
      operation.phaseStartedAt,
      operation.phaseFinishAt,
      input.nowMs,
    )
    const returnOriginProgress = clampUnitInterval(operation.returnOriginProgress ?? 1)
    const returnOriginX = stationScreenX + (asteroidScreenX - stationScreenX) * returnOriginProgress
    const returnOriginY = stationScreenY + (asteroidScreenY - stationScreenY) * returnOriginProgress
    const startX = operation.status === 'flying_to_destination' ? stationScreenX : returnOriginX
    const startY = operation.status === 'flying_to_destination' ? stationScreenY : returnOriginY
    const endX = operation.status === 'flying_to_destination' ? asteroidScreenX : stationScreenX
    const endY = operation.status === 'flying_to_destination' ? asteroidScreenY : stationScreenY

    drawCraftOnRoute(
      context,
      { x: stationScreenX, y: stationScreenY },
      { x: asteroidScreenX, y: asteroidScreenY },
      { x: startX + (endX - startX) * progress, y: startY + (endY - startY) * progress },
      RIG_COLORS,
    )
  }
}

export type CraftColors = {
  route: string
  craft: string
}

const RIG_COLORS: CraftColors = {
  route: 'rgba(110, 168, 255, 0.45)',
  craft: 'rgba(129, 231, 237, 0.95)',
}

const MAX_TRAIL_PX = 90
const TRAIL_HALF_WIDTH_PX = 2.6

/** All points are in screen pixels. */
export function drawCraftOnRoute(
  context: CanvasRenderingContext2D,
  routeStart: { x: number; y: number },
  routeEnd: { x: number; y: number },
  craft: { x: number; y: number },
  colors: CraftColors,
) {
  context.save()
  context.setLineDash([6, 6])
  context.strokeStyle = colors.route
  context.lineWidth = 2
  context.beginPath()
  context.moveTo(routeStart.x, routeStart.y)
  context.lineTo(routeEnd.x, routeEnd.y)
  context.stroke()
  context.restore()

  // A fading trail that tapers behind the craft, then the craft as a glowing dot.
  const towardEnd = Math.hypot(routeEnd.x - craft.x, routeEnd.y - craft.y)
  const towardStart = Math.hypot(routeStart.x - craft.x, routeStart.y - craft.y)
  const from = towardEnd >= towardStart ? routeStart : routeEnd
  const to = from === routeStart ? routeEnd : routeStart
  const length = Math.hypot(to.x - from.x, to.y - from.y)
  if (length > 0 && typeof context.createLinearGradient === 'function') {
    const trail = Math.min(MAX_TRAIL_PX, Math.hypot(craft.x - from.x, craft.y - from.y))
    const direction = { x: (to.x - from.x) / length, y: (to.y - from.y) / length }
    const tailX = craft.x - direction.x * trail
    const tailY = craft.y - direction.y * trail
    const gradient = context.createLinearGradient(tailX, tailY, craft.x, craft.y)
    gradient.addColorStop(0, 'rgba(0, 0, 0, 0)')
    gradient.addColorStop(1, colors.craft)
    context.save()
    context.fillStyle = gradient
    context.beginPath()
    context.moveTo(tailX, tailY)
    context.lineTo(
      craft.x - direction.y * TRAIL_HALF_WIDTH_PX,
      craft.y + direction.x * TRAIL_HALF_WIDTH_PX,
    )
    context.lineTo(
      craft.x + direction.y * TRAIL_HALF_WIDTH_PX,
      craft.y - direction.x * TRAIL_HALF_WIDTH_PX,
    )
    context.closePath()
    context.fill()
    context.restore()
  }

  context.save()
  context.shadowColor = colors.craft
  context.shadowBlur = 10
  if (typeof context.createRadialGradient === 'function') {
    // A white-hot core in the craft's colour.
    const core = context.createRadialGradient(craft.x, craft.y, 0, craft.x, craft.y, 4)
    core.addColorStop(0, 'rgba(255, 255, 255, 0.95)')
    core.addColorStop(0.45, colors.craft)
    core.addColorStop(1, colors.craft)
    context.fillStyle = core
  } else {
    context.fillStyle = colors.craft
  }
  context.beginPath()
  context.arc(craft.x, craft.y, 4, 0, Math.PI * 2)
  context.fill()
  context.restore()
}

function resolvePhaseProgress(
  phaseStartedAt: string,
  phaseFinishAt: string | null,
  nowMs: number,
): number {
  const phaseStartedAtMs = Date.parse(phaseStartedAt)
  const phaseFinishAtMs = phaseFinishAt ? Date.parse(phaseFinishAt) : Number.NaN
  if (!Number.isFinite(phaseStartedAtMs) || !Number.isFinite(phaseFinishAtMs)) {
    return 0
  }

  const totalDurationMs = Math.max(1, phaseFinishAtMs - phaseStartedAtMs)
  return clampUnitInterval((nowMs - phaseStartedAtMs) / totalDurationMs)
}

function clampUnitInterval(value: number): number {
  return Math.max(0, Math.min(1, value))
}

/** Every element under a place, the nearest first. */
export function findEntityHits(
  worldX: number,
  worldY: number,
  entities: readonly MapElement[],
  scale: number,
  withRenderer: WithMapEntityRenderer,
): MapElementRef[] {
  return entities
    .flatMap((element) => {
      const { coordinates, hitRadius } = withRenderer(element, (renderer, data) => ({
        coordinates: renderer.getCoordinates(data),
        hitRadius: renderer.getHitRadius(data, scale),
      }))
      const distance = Math.hypot(coordinates.x - worldX, coordinates.y - worldY)
      return distance <= hitRadius
        ? [{ ref: { type: element.type, id: element.data.id }, distance }]
        : []
    })
    .sort((a, b) => a.distance - b.distance)
    .map(({ ref }) => ref)
}

/**
 * What a tap selects. Stations may lie over each other: the player's own is on top, and a tap
 * takes the one after `previous`, which the tap before took at the same place.
 */
export function pickHit(
  hits: readonly MapElementRef[],
  previous: MapElementRef | null,
  playerStationId: string | null,
): MapElementRef | null {
  const [nearest] = hits
  if (nearest?.type !== 'station') {
    return nearest ?? null
  }
  const stations = hits
    .filter(({ type }) => type === 'station')
    .sort((a, b) => Number(b.id === playerStationId) - Number(a.id === playerStationId))
  const previousIndex =
    previous?.type === 'station' ? stations.findIndex(({ id }) => id === previous.id) : -1
  return stations[(previousIndex + 1) % stations.length] ?? nearest
}
