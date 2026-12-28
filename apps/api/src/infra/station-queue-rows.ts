import type { StationState } from '@beltwork/domain'
import type { stations } from '../db/schema.js'

export type StationQueues = Pick<StationState, 'waitingBuilds' | 'waitingTrips'>
type QueueColumns = Pick<typeof stations.$inferSelect, 'waitingBuilds' | 'waitingTrips'>

export function stationQueuesFromRow(row: QueueColumns): StationQueues {
  return {
    waitingBuilds: row.waitingBuilds.map((job) => ({
      id: job.id,
      buildingId: job.building_id,
      buildingType: job.building_type,
      slotIndex: job.slot_index,
      level: job.level,
    })),
    waitingTrips: row.waitingTrips.map((trip) => ({ id: trip.id, asteroidId: trip.asteroid_id })),
  }
}

export function stationQueueColumns(state: StationQueues): QueueColumns {
  return {
    waitingBuilds: state.waitingBuilds.map((job) => ({
      id: job.id,
      building_id: job.buildingId,
      building_type: job.buildingType,
      slot_index: job.slotIndex,
      level: job.level,
    })),
    waitingTrips: state.waitingTrips.map((trip) => ({ id: trip.id, asteroid_id: trip.asteroidId })),
  }
}
