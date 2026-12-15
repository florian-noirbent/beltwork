import { DomainError, type FactoryJob } from '@beltwork/domain'
import type { factoryJobs } from '../db/schema.js'

type FactoryJobRow = typeof factoryJobs.$inferSelect

/** The columns of a `factory_jobs` row that store the job itself, without its keys and dates. */
export type FactoryJobColumns = Pick<
  FactoryJobRow,
  | 'blueprintKey'
  | 'status'
  | 'blockedReason'
  | 'cycleStartedAt'
  | 'cycleDurationMs'
  | 'cycleOutputPermille'
  | 'cyclesCompleted'
  | 'targetCycles'
  | 'outputRemainder'
>

/** Orders remainder entries by resource key, so a row and a map list them alike. */
function byResourceKey([a]: [string, number], [b]: [string, number]): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function invalidRow(buildingId: string, message: string): DomainError<'invalid_station_state'> {
  return new DomainError(
    'invalid_station_state',
    `the stored factory job of building ${buildingId} ${message}`,
  )
}

/**
 * Turns the columns of a `factory_jobs` row into the job of a building. The checks of the table
 * make every branch that throws unreachable; they are kept so that the types need no assertion.
 *
 * @param buildingId Building of the job, for the error message.
 * @param row Stored job.
 * @returns The job: `running` with its cycle, `blocked` with its reason, or `completed`.
 * @throws DomainError `invalid_station_state` when a running job lacks a cycle column or a blocked
 *   job its reason.
 */
export function factoryJobFromRow(buildingId: string, row: FactoryJobColumns): FactoryJob {
  const fields = {
    blueprintId: row.blueprintKey,
    targetCycles: row.targetCycles,
    cyclesCompleted: row.cyclesCompleted,
    outputRemainders: new Map(Object.entries(row.outputRemainder).sort(byResourceKey)),
  }
  switch (row.status) {
    case 'running': {
      const { cycleStartedAt, cycleDurationMs, cycleOutputPermille } = row
      if (cycleStartedAt === null || cycleDurationMs === null || cycleOutputPermille === null) {
        throw invalidRow(buildingId, 'is running without a cycle')
      }
      return {
        ...fields,
        status: 'running',
        cycle: {
          startedAt: cycleStartedAt.getTime(),
          durationMs: cycleDurationMs,
          outputPermille: cycleOutputPermille,
        },
      }
    }
    case 'blocked':
      if (row.blockedReason === null) {
        throw invalidRow(buildingId, 'is blocked without a reason')
      }
      return { ...fields, status: 'blocked', blockedReason: row.blockedReason }
    case 'completed':
      return { ...fields, status: 'completed' }
  }
}

/**
 * Turns the job of a building into the columns of its `factory_jobs` row. The cycle columns are
 * set for a `running` job only, and `blocked_reason` for a `blocked` job only, as the checks of the
 * table require. The remainders are written as a JSON object in ascending key order.
 *
 * @param buildingId Building of the job, for the error message.
 * @param job A job of a state that `assertStationState` accepted.
 * @returns The columns.
 * @throws DomainError `invalid_station_state` for a `pending` job, which is never stored.
 */
export function factoryJobToColumns(buildingId: string, job: FactoryJob): FactoryJobColumns {
  if (job.status === 'pending') {
    throw new DomainError(
      'invalid_station_state',
      `the factory job of building ${buildingId} has not been through the start pass`,
    )
  }
  const cycle = job.status === 'running' ? job.cycle : null
  return {
    blueprintKey: job.blueprintId,
    status: job.status,
    blockedReason: job.status === 'blocked' ? job.blockedReason : null,
    cycleStartedAt: cycle ? new Date(cycle.startedAt) : null,
    cycleDurationMs: cycle ? cycle.durationMs : null,
    cycleOutputPermille: cycle ? cycle.outputPermille : null,
    cyclesCompleted: job.cyclesCompleted,
    targetCycles: job.targetCycles,
    outputRemainder: Object.fromEntries([...job.outputRemainders].sort(byResourceKey)),
  }
}

/**
 * Checks whether two jobs of one building store the same columns.
 *
 * @param before Job as loaded.
 * @param after Job to store.
 * @returns `true` when the rows of both jobs would be equal.
 */
export function factoryJobsEqual(before: FactoryJob, after: FactoryJob): boolean {
  if (
    before.status !== after.status ||
    before.blueprintId !== after.blueprintId ||
    before.targetCycles !== after.targetCycles ||
    before.cyclesCompleted !== after.cyclesCompleted ||
    before.outputRemainders.size !== after.outputRemainders.size
  ) {
    return false
  }
  for (const [resourceKey, remainder] of before.outputRemainders) {
    if (after.outputRemainders.get(resourceKey) !== remainder) {
      return false
    }
  }
  if (before.status === 'running' && after.status === 'running') {
    return (
      before.cycle.startedAt === after.cycle.startedAt &&
      before.cycle.durationMs === after.cycle.durationMs &&
      before.cycle.outputPermille === after.cycle.outputPermille
    )
  }
  if (before.status === 'blocked' && after.status === 'blocked') {
    return before.blockedReason === after.blockedReason
  }
  return true
}
