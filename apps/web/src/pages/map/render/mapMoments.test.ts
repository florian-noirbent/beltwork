import { describe, expect, it } from 'vitest'
import { createCanvasContextDouble } from '../../../test/fixtures/canvasContext'
import { drawMapMoment, isMapMomentOver, type MapMoment } from './mapMoments'

const camera = { scale: 2, offsetX: 10, offsetY: 0 }
const scan: MapMoment = {
  kind: 'scan',
  at: { x: 0, y: 0 },
  target: { x: 100, y: 0 },
  radius: 18,
  startedAtMs: 1_000,
}

function arcs(moment: MapMoment, nowMs: number, isStill = false) {
  const { context, spies } = createCanvasContextDouble()
  drawMapMoment(context, moment, camera, nowMs, isStill)
  return spies.arc.mock.calls.map(([x, y, radius]) => ({ x, y, radius }))
}

describe('map moments', () => {
  it('lets the ring of a scan grow from the scanner until it meets the asteroid', () => {
    expect(arcs(scan, 900)).toEqual([])
    const [early] = arcs(scan, 1_100)
    const [late] = arcs(scan, 1_740)
    expect(early).toMatchObject({ x: 10, y: 0 })
    expect(late.radius).toBeGreaterThan(early.radius)
    expect(late.radius).toBeLessThanOrEqual(200)
    expect(arcs(scan, 1_900)[0]).toMatchObject({ x: 210, y: 0 })
    expect(isMapMomentOver(scan, 2_499)).toBe(false)
    expect(isMapMomentOver(scan, 2_500)).toBe(true)
  })

  it('lights up one mark in place with reduced motion', () => {
    expect(arcs(scan, 1_100, true)).toEqual([{ x: 210, y: 0, radius: 18 }])
    expect(arcs(scan, 2_000, true)).toEqual(arcs(scan, 1_100, true))
  })
})
