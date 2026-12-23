import {
  miningRateMultiplierForLevel,
  miningRateUnitsPerMin,
  miningRigCargoForLevel,
} from '@beltwork/domain'
import { beforeAll, describe, expect, it } from 'vitest'
import { loadApiGameConfig, type ApiGameConfig } from './game-config.js'

/**
 * The mining rate of roadmap item `P5-02` on the repository's `gameconfig/`. The domain's table of
 * hauls by template and docks level (`packages/domain/src/mining/rate.test.ts`) uses copies of
 * the rig speed, the docks' rate scaling and the yield multipliers, because the domain may not load
 * the config. These tests read the real files: a config change that moves those numbers fails
 * here, and the copies must follow it.
 */
describe('mining rate on the repository config', () => {
  let config: ApiGameConfig

  beforeAll(async () => {
    config = await loadApiGameConfig()
  })

  it('has the rig speed and docks rate scaling that the domain table copies', () => {
    expect(config.miningDockRig.miningSpeedUnitsPerMin).toBe(60)
    expect(config.miningDockRig.miningRateScaling).toEqual({
      stat: 'mining_rate_multiplier',
      base: 1,
      per_level_multiplier: 1.09,
    })
  })

  it('sends a small rig from new docks and a larger one from every level after', () => {
    const { catalog, miningDockRig } = config
    const maxLevel = catalog.buildingsById.get('mining_docks')?.max_level ?? 0
    const cargo = Array.from({ length: maxLevel }, (_, index) =>
      miningRigCargoForLevel(index + 1, miningDockRig.rigCargoScaling),
    )
    expect(cargo).toEqual([150, 250, 350, 450, 550, 650, 750, 850, 950, 1050])
  })

  it('has the yield multipliers that the domain table copies', () => {
    expect(
      Object.fromEntries(
        config.catalog.config.asteroids.asteroid_templates.map((template) => [
          template.id,
          template.yield_multiplier,
        ]),
      ),
    ).toEqual({
      common_chondrite: 1,
      carbonaceous: 0.95,
      metal_rich: 1.15,
      conductor_veined: 1.05,
      icy_rare: 1.3,
    })
  })

  it('gives a rig from docks at level 10 at an icy rare body 169.407676 units per minute', () => {
    expect(
      miningRateUnitsPerMin({
        rigSpeedUnitsPerMin: config.miningDockRig.miningSpeedUnitsPerMin,
        docksRateMultiplier: miningRateMultiplierForLevel(
          10,
          config.miningDockRig.miningRateScaling,
        ),
        yieldMultiplier:
          config.catalog.asteroidTemplatesById.get('icy_rare')?.yield_multiplier ?? 0,
      }),
    ).toBe(169.407676)
  })
})
