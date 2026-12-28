import { loadGameCatalog } from '@beltwork/game-config/loader'
import { describe, expect, it } from 'vitest'
import { asteroid, AT, hoursLater, viewWith } from '../test-support/fixtures.js'
import { FakeGame } from '../test-support/session.js'
import { gameRules } from './rules.js'
import { readMap } from './view.js'

const rules = gameRules(await loadGameCatalog())

describe('readMap', () => {
  it('places each drifting asteroid at the instant, and tells which are in range then', async () => {
    const drifting = { positioned_at: hoursLater(-2), drift: { x: 50, y: 0 } }
    const view = viewWith({
      asteroids: [
        asteroid('leaving', { metals: 1 }, { ...drifting, x: 1_150 }),
        asteroid('near', { metals: 1 }, { ...drifting, x: 100 }),
      ],
    })

    const { asteroids } = await readMap(new FakeGame(view), rules, view.station, AT)

    expect(asteroids).toMatchObject([
      { id: 'leaving', x: 1_250, in_scan_range: false },
      { id: 'near', x: 200, in_scan_range: true },
    ])
  })
})
