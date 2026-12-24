/** In the order of the lifecycle. The database enum `building_status` holds the same values. */
export const BUILDING_STATUSES = ['constructing', 'idle', 'upgrading'] as const

export type BuildingStatus = (typeof BUILDING_STATUSES)[number]

/**
 * One construction or upgrade at a time (ADR-0005), so the build order is a real choice. A rule,
 * not a tuning value.
 */
export const CONSTRUCTION_QUEUE_SLOTS = 1

export function constructionJobCount(statuses: Iterable<BuildingStatus>): number {
  let jobs = 0
  for (const status of statuses) {
    if (status !== 'idle') {
      jobs += 1
    }
  }
  return jobs
}

export function isConstructionQueueFull(statuses: Iterable<BuildingStatus>): boolean {
  return constructionJobCount(statuses) >= CONSTRUCTION_QUEUE_SLOTS
}
