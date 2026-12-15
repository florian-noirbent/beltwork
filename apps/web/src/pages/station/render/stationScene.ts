import type { StationSlotEntity } from '../panels/types'
import { withStationEntityRenderer } from '../panels/entityRenderers'
import { stationImageSize, type StationImageSize } from '../slotLayout'
import { loadImage } from '../../render/loadImage'
import { getIconPath } from '../../../features/station/iconPaths'

const EMPTY_PLATFORM_PATH = getIconPath('building', 'empty_platform')
const BUILDING_HIT_CENTER_OFFSET_Y_FACTOR = 0.3

export type StationCameraState = {
  scale: number
  offsetX: number
  offsetY: number
}

/**
 * Keeps the station image covering the viewport where it is larger than the viewport, and centred
 * on each axis where it is smaller.
 *
 * @param offsetX Requested horizontal offset of the image, in screen pixels.
 * @param offsetY Requested vertical offset of the image, in screen pixels.
 * @param scale Current zoom.
 * @param viewportWidth Canvas width in pixels.
 * @param viewportHeight Canvas height in pixels.
 * @param imageSize Unscaled size of the station image.
 * @returns The clamped offset.
 */
export function clampCameraOffset(
  offsetX: number,
  offsetY: number,
  scale: number,
  viewportWidth: number,
  viewportHeight: number,
  imageSize: StationImageSize,
) {
  const scaledImageWidth = imageSize.width * scale
  const scaledImageHeight = imageSize.height * scale

  const minOffsetX =
    scaledImageWidth > viewportWidth
      ? viewportWidth - scaledImageWidth
      : (viewportWidth - scaledImageWidth) / 2
  const maxOffsetX = scaledImageWidth > viewportWidth ? 0 : (viewportWidth - scaledImageWidth) / 2
  const minOffsetY =
    scaledImageHeight > viewportHeight
      ? viewportHeight - scaledImageHeight
      : (viewportHeight - scaledImageHeight) / 2
  const maxOffsetY =
    scaledImageHeight > viewportHeight ? 0 : (viewportHeight - scaledImageHeight) / 2

  return {
    x: Math.min(maxOffsetX, Math.max(minOffsetX, offsetX)),
    y: Math.min(maxOffsetY, Math.max(minOffsetY, offsetY)),
  }
}

export function drawStationScene(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  camera: StationCameraState,
  background: HTMLImageElement,
  entities: StationSlotEntity[],
  selectedSlotIndex: number | null,
  hoveredSlotIndex: number | null,
  imageCache: Map<string, HTMLImageElement>,
  onImageReady: () => void,
  nowMs: number,
) {
  context.clearRect(0, 0, width, height)
  context.fillStyle = '#030712'
  context.fillRect(0, 0, width, height)

  context.drawImage(
    background,
    camera.offsetX,
    camera.offsetY,
    stationImageSize.width * camera.scale,
    stationImageSize.height * camera.scale,
  )

  for (const entity of entities) {
    drawSlotOverlay(
      context,
      entity,
      camera,
      selectedSlotIndex,
      hoveredSlotIndex,
      imageCache,
      onImageReady,
      nowMs,
    )
  }
}

function resolveOverlayRect(
  slotX: number,
  slotY: number,
  slotWidth: number,
  slotHeight: number,
  image: HTMLImageElement | null,
) {
  if (!image || !image.complete || image.naturalWidth <= 0 || image.naturalHeight <= 0) {
    return {
      x: slotX - slotWidth / 2,
      y: slotY - slotHeight / 2,
      width: slotWidth,
      height: slotHeight,
    }
  }

  const imageRatio = image.naturalWidth / image.naturalHeight
  if (!Number.isFinite(imageRatio) || imageRatio <= 0) {
    return {
      x: slotX - slotWidth / 2,
      y: slotY - slotHeight / 2,
      width: slotWidth,
      height: slotHeight,
    }
  }

  let width = slotWidth
  let height = width / imageRatio

  if (height > slotHeight) {
    height = slotHeight
    width = height * imageRatio
  }

  return {
    x: slotX - width / 2,
    y: slotY - height / 2,
    width,
    height,
  }
}

function scaleRectFromBottomCenter(
  rect: { x: number; y: number; width: number; height: number },
  anchorX: number,
  anchorBottomY: number,
  factor: number,
) {
  const width = rect.width * factor
  const height = rect.height * factor
  return {
    x: anchorX - width / 2,
    y: anchorBottomY - height,
    width,
    height,
  }
}

function drawSlotOverlay(
  context: CanvasRenderingContext2D,
  entity: StationSlotEntity,
  camera: StationCameraState,
  selectedSlotIndex: number | null,
  hoveredSlotIndex: number | null,
  imageCache: Map<string, HTMLImageElement>,
  onImageReady: () => void,
  nowMs: number,
) {
  const { slot } = entity
  const slotX = slot.x * camera.scale + camera.offsetX
  const slotY = slot.y * camera.scale + camera.offsetY
  const slotWidth = slot.width * camera.scale
  const slotHeight = slot.height * camera.scale

  const isSelected = selectedSlotIndex === slot.slotIndex
  const isHovered = hoveredSlotIndex === slot.slotIndex
  const slotImage =
    entity.kind === 'building_slot'
      ? loadImage(entity.presentation.iconPath, imageCache, onImageReady)
      : loadImage(EMPTY_PLATFORM_PATH, imageCache, onImageReady)
  const baseOverlayRect = resolveOverlayRect(slotX, slotY, slotWidth, slotHeight, slotImage)
  const overlayRect =
    entity.kind === 'building_slot'
      ? scaleRectFromBottomCenter(baseOverlayRect, slotX, slotY + slotHeight / 2, 1.8)
      : baseOverlayRect
  const overlayRadius = Math.max(
    10,
    Math.min(28, Math.min(overlayRect.width, overlayRect.height) * 0.14),
  )
  const isHighlighted = isSelected || isHovered

  if (slotImage && slotImage.complete && slotImage.naturalWidth > 0) {
    context.save()
    context.beginPath()
    context.roundRect(
      overlayRect.x,
      overlayRect.y,
      overlayRect.width,
      overlayRect.height,
      overlayRadius,
    )
    context.clip()

    if (isHighlighted) {
      context.filter = isSelected
        ? 'brightness(1.22) saturate(1.16)'
        : 'brightness(1.14) saturate(1.1)'
      context.shadowColor = isSelected ? 'rgba(56, 189, 248, 0.42)' : 'rgba(56, 189, 248, 0.3)'
      context.shadowBlur = isSelected ? 16 : 10
    }

    context.drawImage(
      slotImage,
      overlayRect.x,
      overlayRect.y,
      overlayRect.width,
      overlayRect.height,
    )
    context.restore()
  } else if (entity.kind === 'building_slot') {
    context.fillStyle = isHighlighted ? 'rgba(30, 41, 59, 0.95)' : 'rgba(15, 23, 42, 0.92)'
    context.beginPath()
    context.roundRect(
      overlayRect.x,
      overlayRect.y,
      overlayRect.width,
      overlayRect.height,
      overlayRadius,
    )
    context.fill()

    context.fillStyle = 'rgba(226, 232, 240, 0.96)'
    context.font = `${Math.max(10, Math.round(18 * camera.scale))}px "Segoe UI"`
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    context.fillText(
      'B',
      overlayRect.x + overlayRect.width / 2,
      overlayRect.y + overlayRect.height / 2,
    )
  } else {
    context.fillStyle = isHighlighted ? 'rgba(30, 41, 59, 0.55)' : 'rgba(15, 23, 42, 0.24)'
    context.beginPath()
    context.roundRect(
      overlayRect.x,
      overlayRect.y,
      overlayRect.width,
      overlayRect.height,
      overlayRadius,
    )
    context.fill()
  }

  if (entity.kind === 'building_slot') {
    drawUpgradeProgressBar(context, entity, overlayRect, nowMs)
  }
}

function drawUpgradeProgressBar(
  context: CanvasRenderingContext2D,
  entity: Extract<StationSlotEntity, { kind: 'building_slot' }>,
  overlayRect: { x: number; y: number; width: number; height: number },
  nowMs: number,
) {
  const { status, upgradeStartedAt, upgradeFinishAt } = entity.building
  if (status !== 'upgrading' || !upgradeStartedAt || !upgradeFinishAt) {
    return
  }

  const startedAtMs = Date.parse(upgradeStartedAt)
  const finishAtMs = Date.parse(upgradeFinishAt)
  const durationMs = finishAtMs - startedAtMs
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    return
  }

  const progress = Math.max(0, Math.min(1, (nowMs - startedAtMs) / durationMs))
  const barHorizontalPadding = Math.max(4, overlayRect.width * 0.1)
  const barHeight = Math.max(4, overlayRect.height * 0.06)
  const barWidth = Math.max(10, overlayRect.width - barHorizontalPadding * 2)
  const barX = overlayRect.x + barHorizontalPadding
  const barY = overlayRect.y + Math.max(4, overlayRect.height * 0.06)

  context.fillStyle = 'rgba(15, 23, 42, 0.85)'
  context.fillRect(barX, barY, barWidth, barHeight)

  context.fillStyle = 'rgba(56, 189, 248, 0.95)'
  context.fillRect(barX, barY, barWidth * progress, barHeight)
}

export function findNearestStationSlotHit(
  worldX: number,
  worldY: number,
  entities: StationSlotEntity[],
  scale: number,
): number | null {
  const candidates: Array<{ slotIndex: number; distanceSquared: number }> = []

  for (const entity of entities) {
    const slotX = entity.slot.x
    const slotY =
      entity.kind === 'building_slot'
        ? entity.slot.y - entity.slot.height * BUILDING_HIT_CENTER_OFFSET_Y_FACTOR
        : entity.slot.y
    const hitRadius = withStationEntityRenderer(entity, (renderer, data) =>
      renderer.getHitRadius(data, scale),
    )
    const dx = slotX - worldX
    const dy = slotY - worldY
    const distanceSquared = dx * dx + dy * dy

    if (distanceSquared <= hitRadius * hitRadius) {
      candidates.push({ slotIndex: entity.slot.slotIndex, distanceSquared })
    }
  }

  if (candidates.length === 0) {
    return null
  }

  candidates.sort((a, b) => a.distanceSquared - b.distanceSquared)
  return candidates[0].slotIndex
}
