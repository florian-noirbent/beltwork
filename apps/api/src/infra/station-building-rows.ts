import { stationBuildingStatus, type FactoryJob, type StationBuildingState } from '@beltwork/domain'
import type { stationBuildings } from '../db/schema.js'

type StationBuildingRow = typeof stationBuildings.$inferSelect

/** The columns of a `station_buildings` row that the aggregate holds. */
type StoredBuilding = Pick<
  StationBuildingRow,
  'id' | 'buildingType' | 'slotIndex' | 'level' | 'status' | 'upgradeStartedAt' | 'finishAt'
>

/**
 * Turns a `station_buildings` row into a building of the aggregate. A row whose `status` is not the
 * one its level and timer give is refused: loading it would change it on its next save.
 */
export function buildingFromRow(row: StoredBuilding, job: FactoryJob | null): StationBuildingState {
  if ((row.upgradeStartedAt === null) !== (row.finishAt === null)) {
    throw new Error(
      `building ${row.id} stores only one of upgrade_started_at and finish_at, it needs both or neither`,
    )
  }
  const building: StationBuildingState = {
    id: row.id,
    buildingType: row.buildingType,
    slotIndex: row.slotIndex,
    level: row.level,
    upgrade:
      row.upgradeStartedAt === null || row.finishAt === null
        ? null
        : { startedAt: row.upgradeStartedAt.getTime(), finishAt: row.finishAt.getTime() },
    job,
  }
  const status = stationBuildingStatus(building)
  if (row.status !== status) {
    throw new Error(`building ${row.id} is stored as ${row.status} but its state is ${status}`)
  }
  return building
}

/** The columns of a building's row, its id, station and dates aside. */
export function buildingColumns(building: StationBuildingState): Omit<StoredBuilding, 'id'> {
  return {
    buildingType: building.buildingType,
    slotIndex: building.slotIndex,
    level: building.level,
    status: stationBuildingStatus(building),
    upgradeStartedAt: building.upgrade ? new Date(building.upgrade.startedAt) : null,
    finishAt: building.upgrade ? new Date(building.upgrade.finishAt) : null,
  }
}

/** Whether two buildings with the same id store different values. */
export function buildingChanged(
  before: StationBuildingState,
  after: StationBuildingState,
): boolean {
  return (
    before.buildingType !== after.buildingType ||
    before.slotIndex !== after.slotIndex ||
    before.level !== after.level ||
    before.upgrade?.startedAt !== after.upgrade?.startedAt ||
    before.upgrade?.finishAt !== after.upgrade?.finishAt
  )
}
