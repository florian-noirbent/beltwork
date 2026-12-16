import type { ActiveMiningOperationRow, MapElement, MapElementRef } from '../../../types/app'
import { loadImage } from '../../render/loadImage'
import type { WithMapEntityRenderer } from '../panels/types'

const MAP_EDGE_MARGIN_PX = 32

export type CameraState = {
  scale: number
  offsetX: number
  offsetY: number
}

export type WorldBounds = {
  minX: number
  maxX: number
  minY: number
  maxY: number
}

type MiningOverlayInput = {
  playerStation: { id: string; x: number; y: number } | null
  operations: ActiveMiningOperationRow[]
  asteroidById: Map<string, { x: number; y: number }>
  nowMs: number
}

export function clampMapCameraOffset(
  offsetX: number,
  offsetY: number,
  scale: number,
  viewportWidth: number,
  viewportHeight: number,
  worldBounds: WorldBounds,
) {
  const worldLeft = worldBounds.minX * scale
  const worldRight = worldBounds.maxX * scale
  const worldTop = worldBounds.minY * scale
  const worldBottom = worldBounds.maxY * scale

  const worldWidth = worldRight - worldLeft
  const worldHeight = worldBottom - worldTop
  const paddedWorldWidth = worldWidth + MAP_EDGE_MARGIN_PX * 2
  const paddedWorldHeight = worldHeight + MAP_EDGE_MARGIN_PX * 2

  const centeredOffsetX = (viewportWidth - (worldLeft + worldRight)) / 2
  const centeredOffsetY = (viewportHeight - (worldTop + worldBottom)) / 2

  const minOffsetX = viewportWidth - MAP_EDGE_MARGIN_PX - worldRight
  const maxOffsetX = MAP_EDGE_MARGIN_PX - worldLeft
  const minOffsetY = viewportHeight - MAP_EDGE_MARGIN_PX - worldBottom
  const maxOffsetY = MAP_EDGE_MARGIN_PX - worldTop

  return {
    x:
      paddedWorldWidth <= viewportWidth
        ? centeredOffsetX
        : Math.min(maxOffsetX, Math.max(minOffsetX, offsetX)),
    y:
      paddedWorldHeight <= viewportHeight
        ? centeredOffsetY
        : Math.min(maxOffsetY, Math.max(minOffsetY, offsetY)),
  }
}

export function drawBackgroundAndWorldBorder(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  camera: CameraState,
  worldBounds: WorldBounds,
) {
  context.clearRect(0, 0, width, height)
  context.fillStyle = '#050915'
  context.fillRect(0, 0, width, height)

  context.strokeStyle = 'rgba(125, 149, 179, 0.16)'
  context.lineWidth = 1
  context.strokeRect(
    worldBounds.minX * camera.scale + camera.offsetX,
    worldBounds.minY * camera.scale + camera.offsetY,
    (worldBounds.maxX - worldBounds.minX) * camera.scale,
    (worldBounds.maxY - worldBounds.minY) * camera.scale,
  )
}

export function drawIconOrFallback(
  context: CanvasRenderingContext2D,
  image: HTMLImageElement,
  x: number,
  y: number,
  size: number,
  fallbackColor: string,
) {
  if (image.complete && image.naturalWidth > 0) {
    context.drawImage(image, x - size / 2, y - size / 2, size, size)
    return
  }

  context.fillStyle = fallbackColor
  context.beginPath()
  context.arc(x, y, size / 3, 0, Math.PI * 2)
  context.fill()
}

export function drawEntity(
  context: CanvasRenderingContext2D,
  element: MapElement,
  withRenderer: WithMapEntityRenderer,
  camera: CameraState,
  imageCache: Map<string, HTMLImageElement>,
  onImageReady: () => void,
  selectedRef: MapElementRef | null,
) {
  const isSelected =
    selectedRef !== null && selectedRef.type === element.type && selectedRef.id === element.data.id
  const { coordinates, iconSize, iconPath, fallbackColor, selectionStyle } = withRenderer(
    element,
    (renderer, data) => ({
      coordinates: renderer.getCoordinates(data),
      iconSize: renderer.getIconSize(data),
      iconPath: renderer.getIconPath(data),
      fallbackColor: renderer.getFallbackColor(data),
      // Only the selected entity draws a selection ring.
      selectionStyle: isSelected ? renderer.getSelectionStyle(data) : null,
    }),
  )
  const icon = loadImage(iconPath, imageCache, onImageReady)

  const x = coordinates.x * camera.scale + camera.offsetX
  const y = coordinates.y * camera.scale + camera.offsetY
  drawIconOrFallback(context, icon, x, y, iconSize, fallbackColor)

  if (selectionStyle) {
    context.strokeStyle = selectionStyle.strokeStyle
    context.lineWidth = selectionStyle.lineWidth
    context.beginPath()
    context.arc(x, y, iconSize * selectionStyle.radiusScale, 0, Math.PI * 2)
    context.stroke()
  }
}

export function drawMiningOperationOverlays(
  context: CanvasRenderingContext2D,
  camera: CameraState,
  input: MiningOverlayInput,
) {
  if (!input.playerStation) {
    return
  }

  for (const operation of input.operations) {
    const asteroidCoordinates = input.asteroidById.get(operation.asteroidId)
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
      context.strokeStyle = 'rgba(96, 165, 250, 0.9)'
      context.lineWidth = 2
      context.beginPath()
      context.arc(asteroidScreenX, asteroidScreenY, 24, 0, Math.PI * 2)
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

/** The colours of a craft drawn on its route: the dashed route line and the craft's dot. */
export type CraftColors = {
  route: string
  craft: string
}

/** The colours of a mining rig. */
const RIG_COLORS: CraftColors = {
  route: 'rgba(96, 165, 250, 0.82)',
  craft: 'rgba(96, 165, 250, 0.95)',
}

/**
 * Draws a craft away from the station, such as a mining rig or a freighter: the dashed line of its
 * route and a dot where it is. All points are in screen pixels.
 *
 * @param context The 2D context of the map canvas.
 * @param routeStart One end of the route, the station.
 * @param routeEnd The other end of the route, the destination.
 * @param craft Where the craft is.
 * @param colors The colours of the route and of the craft.
 */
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

  context.fillStyle = colors.craft
  context.beginPath()
  context.arc(craft.x, craft.y, 4, 0, Math.PI * 2)
  context.fill()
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

export function findNearestEntityHit(
  worldX: number,
  worldY: number,
  entities: MapElement[],
  scale: number,
  withRenderer: WithMapEntityRenderer,
): MapElementRef | null {
  const candidates: Array<{ item: MapElementRef; distanceSquared: number }> = []

  for (const element of entities) {
    const { coordinates, hitRadius } = withRenderer(element, (renderer, data) => ({
      coordinates: renderer.getCoordinates(data),
      hitRadius: renderer.getHitRadius(data, scale),
    }))
    const dx = coordinates.x - worldX
    const dy = coordinates.y - worldY
    const distanceSquared = dx * dx + dy * dy

    if (distanceSquared <= hitRadius * hitRadius) {
      candidates.push({
        item: { type: element.type, id: element.data.id },
        distanceSquared,
      })
    }
  }

  if (candidates.length === 0) {
    return null
  }

  candidates.sort((a, b) => a.distanceSquared - b.distanceSquared)
  return candidates[0].item
}
