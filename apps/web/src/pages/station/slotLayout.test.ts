import { describe, expect, it } from 'vitest'
import {
  getCoverScale,
  getFittingView,
  ISO_RATIO,
  stationImageSize,
  stationPoint,
  stationSlotLayout,
} from './slotLayout'

describe('getFittingView', () => {
  it('shows the whole scene in a wide canvas, centred horizontally', () => {
    const view = getFittingView({ width: 3072, height: 1024 }, stationImageSize)

    expect(view).toEqual({ scale: 1, offset: { x: 768, y: 0 } })
  })

  it('shows the whole scene in a tall canvas, centred vertically', () => {
    const view = getFittingView({ width: 768, height: 2048 }, stationImageSize)

    expect(view).toEqual({ scale: 0.5, offset: { x: 0, y: 768 } })
  })

  it('is never larger than the scale that covers the canvas', () => {
    const canvasSize = { width: 390, height: 760 }

    expect(getFittingView(canvasSize, stationImageSize).scale).toBeLessThan(
      getCoverScale(canvasSize, stationImageSize),
    )
  })
})

describe('stationSlotLayout', () => {
  it('numbers ten pads, from the back of the deck to its front', () => {
    expect(stationSlotLayout.map((slot) => slot.slotIndex)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    const rows = stationSlotLayout.map((slot) => slot.y)
    expect(rows).toEqual([...rows].sort((a, b) => a - b))
  })

  it('gives every pad the proportions of the isometric grid', () => {
    for (const slot of stationSlotLayout) {
      expect(slot.height / slot.width).toBeCloseTo(ISO_RATIO)
    }
  })

  it('keeps the pads apart and inside the scene', () => {
    for (const slot of stationSlotLayout) {
      expect(slot.x - slot.width / 2).toBeGreaterThan(0)
      expect(slot.x + slot.width / 2).toBeLessThan(stationImageSize.width)
      for (const other of stationSlotLayout) {
        if (other === slot) {
          continue
        }
        // Two equal diamonds overlap when their centres are closer than one full diamond.
        const distance =
          Math.abs(other.x - slot.x) / slot.width + Math.abs(other.y - slot.y) / slot.height
        expect(distance).toBeGreaterThan(1)
      }
    }
  })
})

describe('stationPoint', () => {
  it('raises a point by its height without moving it sideways', () => {
    const ground = stationPoint(3, 2)
    const raised = stationPoint(3, 2, 1)

    expect(raised.x).toBe(ground.x)
    expect(raised.y).toBeLessThan(ground.y)
  })
})
