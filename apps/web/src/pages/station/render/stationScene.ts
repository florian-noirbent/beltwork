import { getBuildingBase } from '../../../features/station/buildingBases'
import type { StationSlotEntity } from '../panels/types'
import { constructionJobProgress } from '../panels/construction/constructionOrder'
import { loadImage } from '../../render/loadImage'
import {
  deckFloorOutline,
  stationImageSize,
  stationPoint,
  type StationImageSize,
} from '../slotLayout'
import { PLATFORM_PATH, stationDecorations } from '../stationArt'
import { spriteRect } from './spriteRect'

/** Width of the base of a full-size building against the width of its pad. */
const BUILDING_PAD_SHARE = 0.95
/** In grid units: the outer ring lies below the deck. */
const RING_HEIGHT = -0.6
/** Share of a building's width that is solid at any height, for the pointer. */
const BUILDING_BODY_SHARE = 0.7
/** How far below the top of its image a building's body starts, for the pointer. */
const BUILDING_BODY_TOP_SHARE = 0.15
/** Against the width of a pad. */
const BAR_PAD_SHARE = 0.55
/** How far a building under the pointer rises, in scene pixels. */
const HOVER_LIFT_PX = 6

/** Level 0 must read apart from a built building. */
const UNDER_CONSTRUCTION_STYLE = {
  iconAlpha: 0.45,
  iconFilter: 'grayscale(0.8)',
  outlineColor: 'rgba(252, 211, 77, 0.9)',
  outlineDash: [8, 6],
  progressColor: 'rgba(252, 211, 77, 0.95)',
} as const
const UPGRADE_PROGRESS_COLOR = 'rgba(56, 189, 248, 0.95)'

export type StationCameraState = {
  scale: number
  offsetX: number
  offsetY: number
}

/**
 * Keeps the scene covering the viewport where it is larger, and centred on each axis where it is
 * smaller.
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

export type StationSceneFrame = {
  width: number
  height: number
  camera: StationCameraState
  entities: readonly StationSlotEntity[]
  selectedSlotIndex: number | null
  hoveredSlotIndex: number | null
  nowMs: number
}

type StationImages = {
  cache: Map<string, HTMLImageElement>
  onImageReady: () => void
}

type Rect = { x: number; y: number; width: number; height: number }

/**
 * The slots are drawn from back to front. What is not the station stays transparent, because space
 * is drawn on a canvas below (`stationSpace.ts`).
 */
export function drawStationScene(
  context: CanvasRenderingContext2D,
  frame: StationSceneFrame,
  images: StationImages,
) {
  const { camera } = frame
  context.clearRect(0, 0, frame.width, frame.height)

  const platform = loadedImage(PLATFORM_PATH, images)
  if (platform) {
    drawPlatform(context, platform, camera)
  }

  for (const decoration of stationDecorations) {
    const image = loadedImage(decoration.path, images)
    if (image) {
      const { x, y } = decoration.position
      const rect = spriteRect(decoration, stationPoint(x, y, RING_HEIGHT), image, camera)
      context.drawImage(image, rect.x, rect.y, rect.width, rect.height)
    }
  }

  // The floor of the deck again: it lies above the ring, so it hides the feet of the decorations.
  if (platform) {
    context.save()
    traceDeckFloor(context, camera)
    context.clip()
    drawPlatform(context, platform, camera)
    context.restore()
  }

  // The bars come last, so a building in front never hides the progress of one behind it.
  const progressBars: Array<() => void> = []
  for (const entity of frame.entities) {
    if (entity.kind === 'empty_slot') {
      drawEmptyPad(context, entity, frame)
      continue
    }
    const rect = drawBuilding(context, entity, frame, images)
    progressBars.push(() => drawConstructionProgressBar(context, entity, rect, camera, frame.nowMs))
  }
  progressBars.forEach((draw) => draw())
}

function drawPlatform(
  context: CanvasRenderingContext2D,
  platform: HTMLImageElement,
  camera: StationCameraState,
) {
  context.drawImage(
    platform,
    camera.offsetX,
    camera.offsetY,
    stationImageSize.width * camera.scale,
    stationImageSize.height * camera.scale,
  )
}

function traceDeckFloor(context: CanvasRenderingContext2D, camera: StationCameraState) {
  context.beginPath()
  for (const { x, y } of deckFloorOutline) {
    context.lineTo(x * camera.scale + camera.offsetX, y * camera.scale + camera.offsetY)
  }
  context.closePath()
}

/** `null` while the image loads and when it does not exist. */
function loadedImage(path: string, { cache, onImageReady }: StationImages) {
  const image = loadImage(path, cache, onImageReady)
  return image.complete && image.naturalWidth > 0 ? image : null
}

function tracePad(
  context: CanvasRenderingContext2D,
  slot: StationSlotEntity['slot'],
  camera: StationCameraState,
) {
  const x = slot.x * camera.scale + camera.offsetX
  const y = slot.y * camera.scale + camera.offsetY
  const halfWidth = (slot.width / 2) * camera.scale
  const halfHeight = (slot.height / 2) * camera.scale
  context.beginPath()
  context.moveTo(x, y - halfHeight)
  context.lineTo(x + halfWidth, y)
  context.lineTo(x, y + halfHeight)
  context.lineTo(x - halfWidth, y)
  context.lineTo(x, y - halfHeight)
}

/** The pad itself is painted on the platform: an empty one is only lit under the pointer. */
function drawEmptyPad(
  context: CanvasRenderingContext2D,
  { slot }: StationSlotEntity,
  frame: StationSceneFrame,
) {
  const isSelected = frame.selectedSlotIndex === slot.slotIndex
  if (!isSelected && frame.hoveredSlotIndex !== slot.slotIndex) {
    return
  }
  tracePad(context, slot, frame.camera)
  context.fillStyle = isSelected ? 'rgba(91, 224, 230, 0.2)' : 'rgba(91, 224, 230, 0.12)'
  context.fill()
}

/**
 * In scene pixels. The base of the building, as measured on its image, is centred on the pad and
 * takes the share of it that its level gives.
 */
function buildingRect(entity: Extract<StationSlotEntity, { kind: 'building_slot' }>): Rect {
  const { slot, presentation } = entity
  const share = BUILDING_PAD_SHARE * (presentation.iconScale ?? 1)
  const base = getBuildingBase(presentation.iconPath)
  const width = (slot.width * share) / (base.right - base.left)
  const height = width * base.flatten
  return {
    x: slot.x - ((base.left + base.right) / 2) * width,
    y: slot.y + (slot.height / 2) * share - base.bottom * height,
    width,
    height,
  }
}

function drawBuilding(
  context: CanvasRenderingContext2D,
  entity: Extract<StationSlotEntity, { kind: 'building_slot' }>,
  frame: StationSceneFrame,
  images: StationImages,
): Rect {
  const { camera } = frame
  const { slot, building, presentation } = entity
  const isSelected = frame.selectedSlotIndex === slot.slotIndex
  const isHovered = frame.hoveredSlotIndex === slot.slotIndex
  const isUnderConstruction = building.status === 'constructing'
  const sceneRect = buildingRect(entity)
  const rect: Rect = {
    x: sceneRect.x * camera.scale + camera.offsetX,
    // A building under the pointer rises a little off its pad.
    y: (sceneRect.y - (isHovered ? HOVER_LIFT_PX : 0)) * camera.scale + camera.offsetY,
    width: sceneRect.width * camera.scale,
    height: sceneRect.height * camera.scale,
  }

  if (isUnderConstruction) {
    drawUnderConstructionOutline(context, entity, camera)
  }

  const image = loadedImage(presentation.iconPath, images)
  if (!image) {
    context.fillStyle =
      isSelected || isHovered ? 'rgba(30, 41, 59, 0.95)' : 'rgba(15, 23, 42, 0.92)'
    tracePad(context, slot, camera)
    context.fill()

    context.fillStyle = 'rgba(226, 232, 240, 0.96)'
    context.font = `${Math.max(10, Math.round(18 * camera.scale))}px "Segoe UI"`
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    context.fillText(
      presentation.name.charAt(0),
      slot.x * camera.scale + camera.offsetX,
      slot.y * camera.scale + camera.offsetY,
    )
    return rect
  }

  context.save()
  if (isSelected || isHovered) {
    context.filter = isSelected
      ? 'brightness(1.22) saturate(1.16)'
      : 'brightness(1.14) saturate(1.1)'
    context.shadowColor = isSelected ? 'rgba(56, 189, 248, 0.6)' : 'rgba(56, 189, 248, 0.4)'
    context.shadowBlur = isSelected ? 16 : 10
  }
  if (isUnderConstruction) {
    context.globalAlpha = UNDER_CONSTRUCTION_STYLE.iconAlpha
    context.filter = UNDER_CONSTRUCTION_STYLE.iconFilter
  }
  context.drawImage(image, rect.x, rect.y, rect.width, rect.height)
  context.restore()
  return rect
}

function drawUnderConstructionOutline(
  context: CanvasRenderingContext2D,
  { slot }: StationSlotEntity,
  camera: StationCameraState,
) {
  context.save()
  context.strokeStyle = UNDER_CONSTRUCTION_STYLE.outlineColor
  context.lineWidth = 2
  context.setLineDash([...UNDER_CONSTRUCTION_STYLE.outlineDash])
  tracePad(context, slot, camera)
  context.stroke()
  context.restore()
}

/** Amber for a construction, blue for an upgrade. An idle building gets no bar. */
function drawConstructionProgressBar(
  context: CanvasRenderingContext2D,
  entity: Extract<StationSlotEntity, { kind: 'building_slot' }>,
  rect: Rect,
  camera: StationCameraState,
  nowMs: number,
) {
  const jobProgress = constructionJobProgress(entity.building, nowMs)
  if (!jobProgress) {
    return
  }

  const { progress } = jobProgress
  // One width for every level, so a small building's bar reads as well as a large one's.
  const barWidth = Math.max(24, entity.slot.width * BAR_PAD_SHARE * camera.scale)
  const barHeight = Math.max(4, barWidth * 0.07)
  const barX = rect.x + (rect.width - barWidth) / 2
  const barY = rect.y + Math.max(0, rect.height * 0.04) - barHeight

  context.fillStyle = 'rgba(51, 65, 85, 0.95)'
  context.fillRect(barX, barY, barWidth, barHeight)

  context.fillStyle =
    entity.building.status === 'constructing'
      ? UNDER_CONSTRUCTION_STYLE.progressColor
      : UPGRADE_PROGRESS_COLOR
  context.fillRect(barX, barY, barWidth * progress, barHeight)
}

function isOnPad(slot: StationSlotEntity['slot'], sceneX: number, sceneY: number): boolean {
  return (
    Math.abs(sceneX - slot.x) / (slot.width / 2) + Math.abs(sceneY - slot.y) / (slot.height / 2) <=
    1
  )
}

/** The part of a building that stands up from its pad. */
function isOnBuildingBody(entity: StationSlotEntity, sceneX: number, sceneY: number): boolean {
  if (entity.kind !== 'building_slot') {
    return false
  }
  const rect = buildingRect(entity)
  return (
    Math.abs(sceneX - entity.slot.x) <= (rect.width * BUILDING_BODY_SHARE) / 2 &&
    sceneY >= rect.y + rect.height * BUILDING_BODY_TOP_SHARE &&
    sceneY <= entity.slot.y
  )
}

/** The pad under the point, or the building that stands in front of it. */
export function findStationSlotAt(
  sceneX: number,
  sceneY: number,
  entities: readonly StationSlotEntity[],
): number | null {
  for (let index = entities.length - 1; index >= 0; index -= 1) {
    const entity = entities[index]
    if (isOnPad(entity.slot, sceneX, sceneY) || isOnBuildingBody(entity, sceneX, sceneY)) {
      return entity.slot.slotIndex
    }
  }
  return null
}
