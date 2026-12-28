import type { StationJournalEntry } from '@beltwork/domain'
import type { ObjectiveGoal } from '@beltwork/game-config'
import { describe, expect, it } from 'vitest'
import { journalEntryMatchOfGoal } from '../application/objectives/objective-progress.js'
import { toStationJournalRecord } from '../application/station-journal-records.js'
import { db } from '../db/client.js'
import { playerJournalEntries, players, stations } from '../db/schema.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { testGameCatalog } from '../test/testGameConfig.js'
import { DrizzleObjectiveJournal } from './objective-journal.js'
import { DrizzleStationJournal } from './station-journal.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'
const reader = new DrizzleObjectiveJournal(db)
const T0 = Date.parse('2026-03-11T18:00:00.000Z')
const MINUTE_MS = 60_000

type Owner = { readonly id: string; readonly playerId: string }

async function insertStation(x: number): Promise<Owner> {
  const [player] = await db
    .insert(players)
    .values({ displayName: 'Pilot', authType: 'guest' })
    .returning({ id: players.id })
  if (!player) {
    throw new Error('no player row')
  }
  const [station] = await db
    .insert(stations)
    .values({ playerId: player.id, x, y: 0 })
    .returning({ id: stations.id })
  if (!station) {
    throw new Error('no station row')
  }
  return { id: station.id, playerId: player.id }
}

/** As the settle sequence does, with the same records. */
async function writeJournal(owner: Owner, entries: readonly StationJournalEntry[]): Promise<void> {
  const journal = new DrizzleStationJournal()
  await db.transaction((tx) =>
    journal.append(
      tx,
      owner,
      entries.map((entry) => toStationJournalRecord(entry, testGameCatalog)),
    ),
  )
}

/** In minutes after `T0`. */
async function minutesOf(playerId: string, goals: readonly ObjectiveGoal[]) {
  const found = await reader.firstMatchedAt(playerId, goals.map(journalEntryMatchOfGoal))
  return found.map((at) => (at === null ? null : (at - T0) / MINUTE_MS))
}

const at = (minutes: number) => T0 + minutes * MINUTE_MS

describe.runIf(runDbTests)('DrizzleObjectiveJournal', () => {
  it('finds the earliest entry that the settle sequence writes for each goal kind', async () => {
    await clearTestDatabase()
    const owner = await insertStation(0)
    await writeJournal(owner, [
      {
        kind: 'mining_rig_arrived',
        occurredAt: at(5),
        operationId: 'op-1',
        asteroidId: 'ast-1',
        outcome: 'depleted_destination',
      },
      {
        kind: 'mining_rig_arrived',
        occurredAt: at(9),
        operationId: 'op-2',
        asteroidId: 'ast-2',
        outcome: 'started_mining',
      },
      {
        kind: 'building_construction_completed',
        occurredAt: at(3),
        buildingId: 'b-1',
        buildingType: 'radiators',
      },
      {
        kind: 'building_upgrade_completed',
        occurredAt: at(30),
        buildingId: 'b-2',
        buildingType: 'storage',
        level: 2,
      },
      {
        kind: 'building_upgrade_completed',
        occurredAt: at(50),
        buildingId: 'b-2',
        buildingType: 'storage',
        level: 3,
      },
      {
        kind: 'factory_batch_finished',
        occurredAt: at(25),
        buildingId: 'b-3',
        buildingType: 'refinery',
        blueprintId: 'refine_metal_plates',
        cyclesCompleted: 2,
      },
      {
        kind: 'trade_trip_arrived',
        occurredAt: at(40),
        tripId: 'trip-1',
        hubId: 'ares_depot',
        releasedCredits: 0,
      },
      {
        kind: 'trade_trip_arrived',
        occurredAt: at(45),
        tripId: 'trip-2',
        hubId: 'ares_depot',
        releasedCredits: 1_250,
      },
    ])

    expect(
      await minutesOf(owner.playerId, [
        { kind: 'rig_reaches_asteroid' },
        { kind: 'building_built', building_id: 'radiators' },
        { kind: 'building_built', building_id: 'refinery' },
        { kind: 'building_upgraded', level: 2 },
        { kind: 'building_upgraded', level: 3 },
        { kind: 'building_upgraded', level: 4 },
        { kind: 'building_upgraded', building_id: 'storage', level: 2 },
        { kind: 'building_upgraded', building_id: 'refinery', level: 2 },
        { kind: 'blueprint_produced', blueprint_id: 'refine_metal_plates' },
        { kind: 'blueprint_produced', blueprint_id: 'refine_wire_spools' },
        { kind: 'hub_sale' },
      ]),
    ).toEqual([5, 3, null, 30, 50, null, 30, null, 25, null, 45])
  })

  it('counts the first cycle of a job that never finishes, and a batch of one cycle', async () => {
    await clearTestDatabase()
    const owner = await insertStation(0)
    const job = { buildingId: 'b-1', buildingType: 'refinery' }
    await writeJournal(owner, [
      {
        kind: 'factory_first_cycle_finished',
        occurredAt: at(4),
        ...job,
        blueprintId: 'refine_metal_plates',
      },
      {
        kind: 'factory_batch_finished',
        occurredAt: at(8),
        ...job,
        blueprintId: 'refine_wire_spools',
        cyclesCompleted: 1,
      },
    ])

    expect(
      await minutesOf(owner.playerId, [
        { kind: 'blueprint_produced', blueprint_id: 'refine_metal_plates' },
        { kind: 'blueprint_produced', blueprint_id: 'refine_wire_spools' },
      ]),
    ).toEqual([4, 8])
  })

  it('does not count a contract reward as a sale, nor the entries of another player', async () => {
    await clearTestDatabase()
    const owner = await insertStation(0)
    const other = await insertStation(500)
    await writeJournal(owner, [
      {
        kind: 'delivery_trip_arrived',
        occurredAt: at(10),
        tripId: 'trip-1',
        contractWeekId: 'week-1',
        rewardCredits: 9_000,
      },
    ])
    await writeJournal(other, [
      {
        kind: 'trade_trip_arrived',
        occurredAt: at(12),
        tripId: 'trip-2',
        hubId: 'ares_depot',
        releasedCredits: 800,
      },
      {
        kind: 'building_construction_completed',
        occurredAt: at(3),
        buildingId: 'b-1',
        buildingType: 'radiators',
      },
    ])

    const goals: ObjectiveGoal[] = [
      { kind: 'hub_sale' },
      { kind: 'building_built', building_id: 'radiators' },
    ]
    expect(await minutesOf(owner.playerId, goals)).toEqual([null, null])
    expect(await minutesOf(other.playerId, goals)).toEqual([12, 3])
  })

  it('skips a row whose bounded value is not a number instead of failing', async () => {
    await clearTestDatabase()
    const owner = await insertStation(0)
    await db.insert(playerJournalEntries).values([
      {
        playerId: owner.playerId,
        stationId: owner.id,
        eventType: 'station.building.upgrade.finalize.v1',
        importance: 'important',
        description: 'Storage upgraded.',
        occurredAt: new Date(at(1)),
        metadataJson: { building_type: 'storage', level: 'two' },
      },
      {
        playerId: owner.playerId,
        stationId: owner.id,
        eventType: 'station.building.upgrade.finalize.v1',
        importance: 'important',
        description: 'Storage upgraded.',
        occurredAt: new Date(at(2)),
        metadataJson: { building_type: 'storage' },
      },
    ])

    expect(await minutesOf(owner.playerId, [{ kind: 'building_upgraded', level: 2 }])).toEqual([
      null,
    ])
  })

  it('matches nothing for an unknown player, and answers an empty list for no match', async () => {
    await clearTestDatabase()
    expect(
      await reader.firstMatchedAt('00000000-0000-4000-8000-000000000000', [
        journalEntryMatchOfGoal({ kind: 'hub_sale' }),
      ]),
    ).toEqual([null])
    expect(await reader.firstMatchedAt('00000000-0000-4000-8000-000000000000', [])).toEqual([])
  })
})
