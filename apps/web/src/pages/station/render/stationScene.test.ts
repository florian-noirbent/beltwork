import { describe, expect, it } from 'vitest'
import { createCanvasContextDouble } from '../../../test/fixtures/canvasContext'
import { getBuildingBase } from '../../../features/station/buildingBases'
import type { StationSlotEntity } from '../panels/types'
import { deckFloorOutline, stationSlotLayout } from '../slotLayout'
import { PLATFORM_PATH, stationDecorations } from '../stationArt'
import {
  drawStationScene,
  findDropSlotAt,
  findStationSlotAt,
  type StationSceneFrame,
} from './stationScene'

function createImage(width = 64, height = 64) {
  return {
    complete: true,
    naturalWidth: width,
    naturalHeight: height,
  } as HTMLImageElement
}

const STORAGE_ICON_PATH = '/img/icons/buildings/bld_storage.webp'

function createBuildingEntity(
  status: 'constructing' | 'idle' | 'upgrading',
): Extract<StationSlotEntity, { kind: 'building_slot' }> {
  const isRunning = status !== 'idle'
  return {
    kind: 'building_slot',
    slot: stationSlotLayout[0],
    building: {
      id: 'building-1',
      type: 'storage',
      level: status === 'constructing' ? 0 : 1,
      status,
      upgradeStartedAt: isRunning ? new Date(Date.now() - 30_000).toISOString() : null,
      upgradeFinishAt: isRunning ? new Date(Date.now() + 30_000).toISOString() : null,
      slotIndex: 1,
      factoryJob: null,
      nextLevel: null,
    },
    presentation: { name: 'Storage', iconPath: STORAGE_ICON_PATH },
  }
}

function buildFrame(overrides: Partial<StationSceneFrame> = {}): StationSceneFrame {
  return {
    width: 1024,
    height: 768,
    camera: { scale: 1, offsetX: 0, offsetY: 0 },
    entities: [],
    selectedSlotIndex: null,
    hoveredSlotIndex: null,
    swap: null,
    nowMs: Date.now(),
    ...overrides,
  }
}

function draw(overrides: Partial<StationSceneFrame>, loadedPaths: string[] = [STORAGE_ICON_PATH]) {
  const { context, spies } = createCanvasContextDouble()
  const cache = new Map(loadedPaths.map((path) => [path, createImage()]))
  drawStationScene(context, buildFrame(overrides), { cache, onImageReady: () => {} })
  return { context, spies, cache }
}

function drawOne(entity: StationSlotEntity) {
  return draw({ entities: [entity] })
}

describe('stationScene composition', () => {
  it('draws the platform, then each decoration, then the floor over their feet, then the buildings', () => {
    const decorationPaths = stationDecorations.map((decoration) => decoration.path)
    const { spies, cache } = draw({ entities: [createBuildingEntity('idle')] }, [
      PLATFORM_PATH,
      ...decorationPaths,
      STORAGE_ICON_PATH,
    ])

    expect(spies.drawImage.mock.calls.map(([image]) => image)).toEqual(
      [PLATFORM_PATH, ...decorationPaths, PLATFORM_PATH, STORAGE_ICON_PATH].map((path) =>
        cache.get(path),
      ),
    )
    // Only the floor is drawn again, not the ring the decorations stand on.
    expect(spies.lineTo.mock.calls).toEqual(deckFloorOutline.map(({ x, y }) => [x, y]))
    const [clipOrder] = spies.clip.mock.invocationCallOrder
    const drawOrder = spies.drawImage.mock.invocationCallOrder
    expect(spies.clip).toHaveBeenCalledTimes(1)
    expect(clipOrder).toBeGreaterThan(drawOrder[decorationPaths.length])
    expect(clipOrder).toBeLessThan(drawOrder[decorationPaths.length + 1])
    // The clip ends before the buildings, which rise above the floor.
    const [restoreOrder] = spies.restore.mock.invocationCallOrder
    expect(restoreOrder).toBeGreaterThan(drawOrder[decorationPaths.length + 1])
    expect(restoreOrder).toBeLessThan(drawOrder[decorationPaths.length + 2])
  })

  it('stands the base of a building on the middle of its pad, whatever its size', () => {
    for (const iconScale of [0.5, 1]) {
      const entity = createBuildingEntity('idle')
      entity.presentation.iconScale = iconScale
      const { spies } = drawOne(entity)
      const [, x, y, width, height] = spies.drawImage.mock.calls[0]
      const base = getBuildingBase(STORAGE_ICON_PATH)

      expect(x + ((base.left + base.right) / 2) * width).toBeCloseTo(entity.slot.x)
      // The front corner of the base is as far in front of the middle as the base is deep.
      const baseWidth = (base.right - base.left) * width
      const front = y + base.bottom * height
      expect(front - entity.slot.y).toBeCloseTo(
        (baseWidth / 2) * (entity.slot.height / entity.slot.width),
      )
      expect(baseWidth / entity.slot.width).toBeCloseTo(0.95 * iconScale)
    }
  })

  it('lights an empty pad only under the pointer or when selected', () => {
    const slot = stationSlotLayout[0]
    const entities: StationSlotEntity[] = [{ kind: 'empty_slot', slot }]

    expect(draw({ entities }).spies.fill).not.toHaveBeenCalled()
    expect(draw({ entities, hoveredSlotIndex: 1 }).spies.fill).toHaveBeenCalledTimes(1)
    expect(draw({ entities, selectedSlotIndex: 1 }).spies.fill).toHaveBeenCalledTimes(1)
  })
})

describe('findStationSlotAt', () => {
  const emptySlots: StationSlotEntity[] = stationSlotLayout.map((slot) => ({
    kind: 'empty_slot',
    slot,
  }))

  it('finds a pad anywhere on its diamond, and nothing between the pads', () => {
    for (const { slotIndex, x, y, width, height } of stationSlotLayout) {
      expect(findStationSlotAt(x, y, emptySlots)).toBe(slotIndex)
      expect(findStationSlotAt(x + width * 0.45, y, emptySlots)).toBe(slotIndex)
      expect(findStationSlotAt(x, y - height * 0.45, emptySlots)).toBe(slotIndex)
      // The corner of the box around the diamond is off the pad.
      expect(findStationSlotAt(x + width * 0.45, y + height * 0.45, emptySlots)).not.toBe(slotIndex)
    }
  })

  it('finds a tall building by its upper part, above its pad', () => {
    const building = createBuildingEntity('idle')
    const entities = emptySlots.map((entity) =>
      entity.slot.slotIndex === 9 ? { ...building, slot: entity.slot } : entity,
    )
    const pad = stationSlotLayout[8]

    expect(findStationSlotAt(pad.x, pad.y - pad.height * 0.7, emptySlots)).toBeNull()
    expect(findStationSlotAt(pad.x, pad.y - pad.height * 0.7, entities)).toBe(9)
  })
})

describe('stationScene swap mode', () => {
  it('outlines every pad, and fills the pads of the held building and of its target', () => {
    const entities: StationSlotEntity[] = stationSlotLayout.map((slot) => ({
      kind: 'empty_slot',
      slot,
    }))

    const { spies } = draw({
      entities,
      swap: { heldSlotIndex: 1, heldAt: null, targetSlotIndex: 4 },
    })

    expect(spies.stroke).toHaveBeenCalledTimes(10)
    expect(spies.fill).toHaveBeenCalledTimes(2)
  })

  it('draws a dragged building with its base under the pointer', () => {
    const entity = createBuildingEntity('idle')
    const still = drawOne(entity).spies.drawImage.mock.calls[0]
    const heldAt = { x: entity.slot.x + 200, y: entity.slot.y + 100 }

    const dragged = draw({
      entities: [entity],
      swap: { heldSlotIndex: 1, heldAt, targetSlotIndex: null },
    }).spies.drawImage.mock.calls[0]

    expect(dragged[1]).toBeCloseTo(Number(still[1]) + 200)
    // It is lifted by the 6 pixels of a building under the pointer.
    expect(dragged[2]).toBeCloseTo(Number(still[2]) + 100 - 6)
  })

  it('drops on the pad under the pointer, also where a building in front hides it', () => {
    const building = createBuildingEntity('idle')
    const entities: StationSlotEntity[] = stationSlotLayout.map((slot) =>
      slot.slotIndex === 9 ? { ...building, slot } : { kind: 'empty_slot', slot },
    )
    const behind = stationSlotLayout[4]
    const front = stationSlotLayout[8]
    const hidden = { x: front.x - front.width * 0.25, y: behind.y + behind.height * 0.1 }

    expect(findStationSlotAt(hidden.x, hidden.y, entities)).toBe(9)
    expect(findDropSlotAt(hidden.x, hidden.y, entities)).toBe(5)
    expect(findDropSlotAt(0, 0, entities)).toBeNull()
  })
})

describe('stationScene upgrade progress rendering', () => {
  it('does not draw progress bar for idle buildings', () => {
    const { spies } = drawOne(createBuildingEntity('idle'))

    expect(spies.fillRect).not.toHaveBeenCalled()
  })

  it('draws the track and the fill of a progress bar for upgrading buildings', () => {
    const { spies } = drawOne(createBuildingEntity('upgrading'))

    expect(spies.fillRect).toHaveBeenCalledTimes(2)
  })

  it('draws a building under construction faded, in a dashed outline, with an amber bar', () => {
    const { context, spies } = drawOne(createBuildingEntity('constructing'))

    // The double's save and restore are spies, so its fields keep the last value drawn with.
    expect(context.globalAlpha).toBe(0.45)
    expect(spies.setLineDash).toHaveBeenCalledWith([8, 6])
    expect(spies.stroke).toHaveBeenCalledTimes(1)
    // Progress track and progress fill.
    expect(spies.fillRect).toHaveBeenCalledTimes(2)
    expect(context.fillStyle).toBe('rgba(252, 211, 77, 0.95)')
  })

  it('draws an upgrading building at full opacity with a blue bar and no outline', () => {
    const { context, spies } = drawOne(createBuildingEntity('upgrading'))

    expect(context.globalAlpha).toBe(1)
    expect(spies.setLineDash).not.toHaveBeenCalled()
    expect(context.fillStyle).toBe('rgba(56, 189, 248, 0.95)')
  })
})
