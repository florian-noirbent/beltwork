import { loadGameCatalog } from '@beltwork/game-config/loader'
import { describe, expect, it } from 'vitest'
import { profileWith, viewWith } from '../test-support/fixtures.js'
import type { Need } from './demand.js'
import { discardsFor } from './discard.js'
import { gameRules } from './rules.js'

const catalog = await loadGameCatalog()
const rules = gameRules(catalog)
const profile = profileWith(catalog, { storage_high_permille: 500, water_reserve_units: 100 })

/** In a storage of 10 m3 whose mark is 5 m3. */
function discards(inventory: Record<string, number>, usedCm3: number, needs: Need[] = []) {
  const storage = { used_cm3: usedCm3, capacity_cm3: 10_000_000, over_capacity: false }
  return discardsFor(viewWith({ inventory, status: { storage } }), rules, profile, needs, null)
}

describe('discardsFor', () => {
  it('throws away just enough of the goods with the least value for their room', () => {
    // 400 water are 4 m3 and 250 metals 2 m3. Water is worth less for its room.
    expect(discards({ water: 400, metals: 250 }, 6_000_000)).toEqual(new Map([['water', 101]]))
  })

  it('spares what a need takes as long as something else can go', () => {
    const needs: Need[] = [['water', 400]]
    expect(discards({ water: 400, metals: 250 }, 6_000_000, needs)).toEqual(
      new Map([['metals', 126]]),
    )
  })

  it('takes from the needs when nothing is spare, but never from the reserve', () => {
    expect(discards({ water: 900 }, 9_000_000, [['water', 900]])).toEqual(new Map([['water', 401]]))
    expect(discards({ water: 100 }, 9_000_000)).toEqual(new Map())
  })

  it('throws nothing away below the mark', () => {
    expect(discards({ water: 400 }, 4_000_000)).toEqual(new Map())
  })
})
