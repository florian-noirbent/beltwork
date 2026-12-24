import { DomainError, type FactoryJob } from '@beltwork/domain'
import type { factoryJobs } from '../db/schema.js'

type FactoryJobRow = typeof factoryJobs.$inferSelect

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

/** So that a row and a map list the entries alike. */
function byResourceKey([a]: [string, number], [b]: [string, number]): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function invalidRow(buildingId: string, message: string): DomainError<'invalid_station_state'> {
  return new DomainError(
    'invalid_station_state',
    `the stored factory job of building ${buildingId} ${message}`,
  )
}

/** The checks of the table make every branch that throws unreachable. */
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
 * The cycle columns are set for a `running` job only, and `blocked_reason` for a `blocked` job
 * only.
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
