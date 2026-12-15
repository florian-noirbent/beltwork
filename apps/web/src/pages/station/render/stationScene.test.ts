import { describe, expect, it } from 'vitest'
import { createCanvasContextDouble } from '../../../test/fixtures/canvasContext'
import type { StationSlotEntity } from '../panels/types'
import { drawStationScene } from './stationScene'

function createImage(width = 64, height = 64) {
  return {
    complete: true,
    naturalWidth: width,
    naturalHeight: height,
  } as HTMLImageElement
}

const STORAGE_ICON_PATH = '/assets/icons/buildings/bld_storage.png'

function createBuildingEntity(status: 'constructing' | 'idle' | 'upgrading'): StationSlotEntity {
  const isRunning = status !== 'idle'
  return {
    kind: 'building_slot',
    slot: {
      slotIndex: 1,
      x: 300,
      y: 250,
      width: 140,
      height: 120,
    },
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

function drawOne(entity: StationSlotEntity) {
  const { context, spies } = createCanvasContextDouble()
  const imageCache = new Map<string, HTMLImageElement>([[STORAGE_ICON_PATH, createImage()]])

  drawStationScene(
    context,
    1024,
    768,
    { scale: 1, offsetX: 0, offsetY: 0 },
    createImage(1024, 768),
    [entity],
    null,
    null,
    imageCache,
    () => {},
    Date.now(),
  )

  return { context, spies }
}

describe('stationScene upgrade progress rendering', () => {
  it('does not draw progress bar for idle buildings', () => {
    const { context, spies } = createCanvasContextDouble()
    const imageCache = new Map<string, HTMLImageElement>([[STORAGE_ICON_PATH, createImage()]])

    drawStationScene(
      context,
      1024,
      768,
      { scale: 1, offsetX: 0, offsetY: 0 },
      createImage(1024, 768),
      [createBuildingEntity('idle')],
      null,
      null,
      imageCache,
      () => {},
      Date.now(),
    )

    expect(spies.fillRect).toHaveBeenCalledTimes(1)
  })

  it('draws progress bar for upgrading buildings', () => {
    const { context, spies } = createCanvasContextDouble()
    const imageCache = new Map<string, HTMLImageElement>([[STORAGE_ICON_PATH, createImage()]])

    drawStationScene(
      context,
      1024,
      768,
      { scale: 1, offsetX: 0, offsetY: 0 },
      createImage(1024, 768),
      [createBuildingEntity('upgrading')],
      null,
      null,
      imageCache,
      () => {},
      Date.now(),
    )

    expect(spies.fillRect).toHaveBeenCalledTimes(3)
  })

  it('draws a building under construction faded, in a dashed outline, with an amber bar', () => {
    const { context, spies } = drawOne(createBuildingEntity('constructing'))

    // The double's save and restore are spies, so its fields keep the last value drawn with.
    expect(context.globalAlpha).toBe(0.45)
    expect(spies.setLineDash).toHaveBeenCalledWith([8, 6])
    expect(spies.stroke).toHaveBeenCalledTimes(1)
    // Background, progress track and progress fill.
    expect(spies.fillRect).toHaveBeenCalledTimes(3)
    expect(context.fillStyle).toBe('rgba(252, 211, 77, 0.95)')
  })

  it('draws an upgrading building at full opacity with a blue bar and no outline', () => {
    const { context, spies } = drawOne(createBuildingEntity('upgrading'))

    expect(context.globalAlpha).toBe(1)
    expect(spies.setLineDash).not.toHaveBeenCalled()
    expect(context.fillStyle).toBe('rgba(56, 189, 248, 0.95)')
  })
})
