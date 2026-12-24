import type { MiningOperation } from '../mining/operation.js'

const DAY_MS = 24 * 60 * 60 * 1000

/** They mine until a day later, so no phase ends within the hours a test simulates. */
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
