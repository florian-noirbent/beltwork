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

function createBuildingEntity(status: 'idle' | 'upgrading'): StationSlotEntity {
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
      level: 1,
      status,
      upgradeStartedAt: status === 'upgrading' ? new Date(Date.now() - 30_000).toISOString() : null,
      upgradeFinishAt: status === 'upgrading' ? new Date(Date.now() + 30_000).toISOString() : null,
      slotIndex: 1,
      factoryJob: null,
    },
    presentation: { name: 'Storage', iconPath: STORAGE_ICON_PATH },
  }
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
})
