/**
 * Every status a building of a station can have, in the order of its lifecycle. The database
 * stores them as the enum `building_status`, whose values a test checks against this list.
 */
export const BUILDING_STATUSES = ['constructing', 'idle', 'upgrading'] as const

/**
 * What a building of a station is doing, as the construction rules see it: `constructing` from
 * the build order until level 1 is reached, `upgrading` from the upgrade order until the next
 * level is reached, and `idle` otherwise.
 */
export type BuildingStatus = (typeof BUILDING_STATUSES)[number]

/**
 * Construction jobs a station can run at once (decision D4, ADR-0005): one, as in OGame, so the
 * build order is a real choice. A construction and an upgrade are both jobs. It is a rule and not
 * a tuning value, so it is not in `gameconfig/`; a later queue upgrade would make it a building
 * stat.
 */
export const CONSTRUCTION_QUEUE_SLOTS = 1

/**
 * Counts the construction jobs running on a station.
 *
 * @param statuses Status of each building of the station.
 * @returns Number of buildings that are constructing or upgrading.
 */
export function constructionJobCount(statuses: Iterable<BuildingStatus>): number {
  let jobs = 0
  for (const status of statuses) {
    if (status !== 'idle') {
      jobs += 1
    }
  }
  return jobs
}

/**
 * Checks whether a station's construction queue is full, so that no construction or upgrade may
 * start until the running job completes or is cancelled.
 *
 * @param statuses Status of each building of the station.
 * @returns `true` when the running jobs use every slot of {@link CONSTRUCTION_QUEUE_SLOTS}.
 */
export function isConstructionQueueFull(statuses: Iterable<BuildingStatus>): boolean {
  return constructionJobCount(statuses) >= CONSTRUCTION_QUEUE_SLOTS
}
