import { describe, expect, it } from 'vitest'
import { createCanvasContextDouble } from '../../../test/fixtures/canvasContext'
import { drawMiningWork } from './miningWork'

const camera = { scale: 1, offsetX: 0, offsetY: 0 }

function draw(timeMs: number) {
  const { context, spies } = createCanvasContextDouble()
  drawMiningWork(context, camera, { station: { x: 200, y: 0 }, asteroid: { x: 0, y: 0 } }, timeMs)
  return spies
}

describe('drawMiningWork', () => {
  it('puts the rig beside its asteroid, on the side of the station', () => {
    const [x, y] = draw(0).arc.mock.calls[0]
    expect(x).toBeGreaterThan(18)
    expect(x).toBeLessThan(60)
    expect(y).toBe(0)
  })

  it('lets chips fly only while the clock runs', () => {
    expect(draw(500).fillRect).toHaveBeenCalled()
    expect(draw(0).fillRect).not.toHaveBeenCalled()
  })
})
