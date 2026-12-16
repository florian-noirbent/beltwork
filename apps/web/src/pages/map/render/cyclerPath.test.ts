import { describe, expect, it } from 'vitest'
import { createCanvasContextDouble } from '../../../test/fixtures/canvasContext'
import type { PlacedMapCycler } from '../../../types/app'
import { drawCyclerPath } from './cyclerPath'

describe('drawCyclerPath', () => {
  const camera = { scale: 0.5, offsetX: 10, offsetY: 20 }
  const cycler: PlacedMapCycler = {
    id: 'week-1',
    opensAtMs: 0,
    closesAtMs: 1,
    path: { entry: { x: 0, y: 3000 }, exit: { x: 10_000, y: 6000 } },
    x: 4000,
    y: 4200,
  }

  it('draws the part flown, dashed, from the entry point to the cycler, then the part ahead, solid, to the exit point', () => {
    const { context, spies } = createCanvasContextDouble()

    drawCyclerPath(context, camera, cycler)

    const screen = (x: number, y: number) => [x * 0.5 + 10, y * 0.5 + 20]
    expect(spies.setLineDash.mock.calls).toEqual([[[4, 6]], [[]]])
    expect(spies.moveTo.mock.calls).toEqual([screen(0, 3000), screen(4000, 4200)])
    expect(spies.lineTo.mock.calls).toEqual([screen(4000, 4200), screen(10_000, 6000)])
    expect(spies.stroke).toHaveBeenCalledTimes(2)
    // Each segment restores the context it changed.
    expect(spies.save).toHaveBeenCalledTimes(2)
    expect(spies.restore).toHaveBeenCalledTimes(2)
  })
})
