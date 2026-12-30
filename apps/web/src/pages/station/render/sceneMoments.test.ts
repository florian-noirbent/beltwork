import { describe, expect, it } from 'vitest'
import { createCanvasContextDouble } from '../../../test/fixtures/canvasContext'
import { stationSlotLayout } from '../slotLayout'
import { drawSceneMoment, isSceneMomentOver, type SceneMoment } from './sceneMoments'

const camera = { scale: 1, offsetX: 0, offsetY: 0 }
const moment: SceneMoment = {
  kind: 'finished',
  slot: stationSlotLayout[0],
  label: 'Level 3',
  startedAtMs: 1_000,
}

function draw(nowMs: number, isStill = false) {
  const { context, spies } = createCanvasContextDouble()
  drawSceneMoment(context, moment, camera, nowMs, isStill)
  return spies
}

describe('scene moments', () => {
  it('waits for its start and ends', () => {
    expect(draw(900).fillText).not.toHaveBeenCalled()
    expect(isSceneMomentOver(moment, 2_000)).toBe(false)
    expect(isSceneMomentOver(moment, 3_000)).toBe(true)
  })

  it('shows only the words, in one place, with reduced motion', () => {
    const early = draw(1_300, true)
    const late = draw(2_000, true)
    expect(early.fillText.mock.calls).toEqual(late.fillText.mock.calls)
    expect(early.fillText.mock.calls[0]?.[0]).toBe('Level 3')
    expect(early.fill).not.toHaveBeenCalled()
  })
})
