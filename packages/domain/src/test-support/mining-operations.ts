import type { MiningOperation } from '../mining/operation.js'

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * Rigs away for tests that read only how many rigs a station has out, such as its power balance:
 * `count` operations launched at `at` that mine at a common chondrite until a day later, so no
 * phase ends within the hours a test simulates.
 *
 * @param count How many rigs are away.
 * @param at The launch instant of every operation.
 * @returns Active operations in launch order, with ids `away-0`, `away-1` and so on.
 */
export function rigsAwayOperations(count: number, at: number): MiningOperation[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `away-${index}`,
    asteroidId: `asteroid-away-${index}`,
    asteroidTemplateId: 'common_chondrite',
    phase: 'mining',
    startedAt: at,
    phaseStartedAt: at,
    phaseFinishAt: at + DAY_MS,
    completedAt: null,
    cargoCapacity: 600,
    travelMs: 0,
    miningRateUnitsPerMin: 60,
    quantity: 0,
    quantityTarget: 600,
    returnReason: null,
    estimatedAsteroidRemainingUnits: null,
    asteroidRemainingUnitsAtLaunch: null,
  }))
}
