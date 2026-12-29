import { describe, expect, it } from 'vitest'
import { createCanvasContextDouble } from '../../../test/fixtures/canvasContext'
import type { MapAsteroid } from '../../../types/app'
import { drawScanArea, drawScanRangeMarkers, inRangeRingRadius } from './scanArea'

const camera = { scale: 0.5, offsetX: 100, offsetY: 50 }

describe('drawScanArea', () => {
  it('draws the disk of the scan range around the station, at the camera scale', () => {
    const { context, spies } = createCanvasContextDouble()

    drawScanArea(context, camera, { x: 200, y: 400, rangeUnits: 1200 })

    expect(spies.arc).toHaveBeenCalledOnce()
    expect(spies.arc).toHaveBeenCalledWith(200, 250, 600, 0, Math.PI * 2)
    expect(spies.fill).toHaveBeenCalledOnce()
    expect(spies.stroke).toHaveBeenCalledOnce()
    expect(spies.save).toHaveBeenCalledOnce()
    expect(spies.restore).toHaveBeenCalledOnce()
  })

  it('draws nothing without a scan area', () => {
    const { context, spies } = createCanvasContextDouble()

    drawScanArea(context, camera, null)

    expect(spies.arc).not.toHaveBeenCalled()
    expect(spies.save).not.toHaveBeenCalled()
  })
})

describe('drawScanRangeMarkers', () => {
  it('rings the asteroids in range and leaves the others plain', () => {
    const { context, spies } = createCanvasContextDouble()
    const asteroids: MapAsteroid[] = [
      { id: 'near', x: 300, y: 400, isScanned: false, inScanRange: true, drift: { x: 0, y: 0 } },
      { id: 'far', x: 9000, y: 9000, isScanned: false, inScanRange: false, drift: { x: 0, y: 0 } },
      { id: 'edge', x: 1400, y: 400, isScanned: true, inScanRange: true, drift: { x: 0, y: 0 } },
    ]

    drawScanRangeMarkers(context, camera, asteroids)

    expect(spies.arc.mock.calls).toEqual([
      [250, 250, inRangeRingRadius(camera.scale), 0, Math.PI * 2],
      [800, 250, inRangeRingRadius(camera.scale), 0, Math.PI * 2],
    ])
    expect(spies.stroke).toHaveBeenCalledTimes(2)
  })
})
