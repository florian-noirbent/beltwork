import { describe, expect, it } from 'vitest'
import { getCoveringView, stationImageSize } from './slotLayout'

describe('getCoveringView', () => {
  it('scales the image to cover a wide canvas and centres it vertically', () => {
    const view = getCoveringView({ width: 3072, height: 1024 }, stationImageSize)

    expect(view).toEqual({ scale: 2, offset: { x: 0, y: -512 } })
  })

  it('scales the image to cover a tall canvas and centres it horizontally', () => {
    const view = getCoveringView({ width: 768, height: 2048 }, stationImageSize)

    expect(view).toEqual({ scale: 2, offset: { x: -1152, y: 0 } })
  })
})
