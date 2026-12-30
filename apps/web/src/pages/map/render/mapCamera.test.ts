import { describe, expect, it } from 'vitest'
import {
  clampMapCameraOffset,
  initialMapView,
  MAP_INITIAL_SCALE,
  MAP_MAX_SCALE,
  MAP_MIN_SCALE,
  zoomMapViewAt,
  revealOffset,
} from './mapCamera'

describe('initialMapView', () => {
  it('puts the anchor in the middle of the canvas at the initial scale', () => {
    const view = initialMapView({ width: 1000, height: 800 }, { x: 2000, y: 3000 })

    expect(view.scale).toBe(MAP_INITIAL_SCALE)
    expect(view.offset.x + 2000 * view.scale).toBe(500)
    expect(view.offset.y + 3000 * view.scale).toBe(400)
  })

  it('zooms out so the scan area fits the canvas, never in beyond the initial scale', () => {
    const view = initialMapView({ width: 1000, height: 800 }, { x: 2000, y: 3000 }, 1000)

    expect(view.scale).toBeCloseTo((800 * 0.86) / 2000, 6)
    expect(view.offset.x + 2000 * view.scale).toBe(500)
    expect(initialMapView({ width: 1000, height: 800 }, { x: 0, y: 0 }, 10).scale).toBe(
      MAP_INITIAL_SCALE,
    )
  })
})

describe('zoomMapViewAt', () => {
  it('keeps the world point under the pointer while it zooms out and in', () => {
    const view = { scale: 1, offset: { x: -1500, y: -2600 } }
    const pointer = { x: 500, y: 400 }
    const worldUnderPointer = { x: 2000, y: 3000 }

    const zoomedOut = zoomMapViewAt(view, pointer, 100)
    expect(zoomedOut.scale).toBeCloseTo(0.9)
    expect(zoomedOut.offset.x + worldUnderPointer.x * zoomedOut.scale).toBeCloseTo(pointer.x)
    expect(zoomedOut.offset.y + worldUnderPointer.y * zoomedOut.scale).toBeCloseTo(pointer.y)

    const zoomedIn = zoomMapViewAt(view, pointer, -100)
    expect(zoomedIn.scale).toBeCloseTo(1.1)
    expect(zoomedIn.offset.x + worldUnderPointer.x * zoomedIn.scale).toBeCloseTo(pointer.x)
  })

  it('stays within the scale limits', () => {
    const origin = { x: 0, y: 0 }

    expect(zoomMapViewAt({ scale: MAP_MIN_SCALE, offset: origin }, origin, 100).scale).toBe(
      MAP_MIN_SCALE,
    )
    expect(zoomMapViewAt({ scale: MAP_MAX_SCALE, offset: origin }, origin, -100).scale).toBe(
      MAP_MAX_SCALE,
    )
  })
})

describe('clampMapCameraOffset', () => {
  it('clamps offsets within world bounds with edge margin', () => {
    const worldBounds = { minX: 0, maxX: 10000, minY: 0, maxY: 10000 }

    const clampedRight = clampMapCameraOffset(500, 500, 1, 1000, 800, worldBounds)
    expect(clampedRight).toEqual({ x: 32, y: 32 })

    const clampedLeft = clampMapCameraOffset(-9500, -9500, 1, 1000, 800, worldBounds)
    expect(clampedLeft).toEqual({ x: -9032, y: -9232 })
  })

  it('centers camera when world (plus margin) is smaller than viewport', () => {
    const worldBounds = { minX: 0, maxX: 100, minY: 0, maxY: 80 }
    const centered = clampMapCameraOffset(999, -999, 1, 500, 400, worldBounds)
    expect(centered).toEqual({ x: 200, y: 160 })
  })
})

describe('revealOffset', () => {
  const view = { scale: 1, offset: { x: 0, y: 0 } }
  const free = { width: 900, height: 700 }

  it('leaves the view alone while the point is in the free part', () => {
    expect(revealOffset(view, { x: 400, y: 300 }, free)).toEqual({ x: 0, y: 0 })
  })

  it('moves a point from under the panel by the shortest way', () => {
    expect(revealOffset(view, { x: 1000, y: 300 }, free)).toEqual({ x: -190, y: 0 })
    expect(revealOffset({ scale: 2, offset: { x: 10, y: 0 } }, { x: 0, y: 0 }, free)).toEqual({
      x: 90,
      y: 90,
    })
  })

  it('does not move sideways when the panel covers the screen', () => {
    expect(revealOffset(view, { x: 200, y: 300 }, { width: 30, height: 700 })).toEqual({
      x: 0,
      y: 0,
    })
  })
})
