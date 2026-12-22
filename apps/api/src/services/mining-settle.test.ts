import type { StationSnapshotResponse } from '@beltwork/contracts'
import { allocateResourceBreakdown } from '@beltwork/domain'
import { asc, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { STATION_WAKE_EVENT_TYPE } from '../application/ports/station-wake-schedule.js'
import { db } from '../db/client.js'
import { domainEvents, miningOperations, playerJournalEntries } from '../db/schema.js'
import { createTestServices } from '../test/createTestServices.js'
import { insertBuilding } from '../test/stationFixtures.js'
import {
  insertMiningAsteroid,
  launchRig,
  seedMiningStation,
  selectAsteroidUnits,
  type TestMiningStation,
} from '../test/miningFixtures.js'
import { createTestClock, TEST_CLOCK_START, type TestClock } from '../test/testClock.js'
import { clearTestDatabaseWithIssuingHubs } from '../test/contractFixtures.js'
import type { AppServices } from '../types/api.js'
import { asteroidCompositionForTemplate } from './mining-config.service.js'
import { processDueDomainEventById, processDueDomainEventsOnce } from './domain-events.service.js'
import { stationEventScope } from './domain-events/event-scope.js'
import {
  STATION_MINING_RIG_ARRIVED_EVENT_TYPE,
  recallMiningOperationForPlayer,
} from './mining.service.js'
import { getMapSnapshot, scanAsteroidForPlayer } from './map.service.js'
import { getStationSnapshotForPlayer } from './station.service.js'
import { testRigCargoUnits } from '../test/testGameConfig.js'

/**
 * Acceptance tests of roadmap item `P5-09`: mining is part of the station simulation, so a trip is
 * settled on request like any other timer of the station. The worker only makes the journal
 * entries appear on time while the owner is away; a read, a command or a late worker reach the
 * same state.
 */

const runDbTests = process.env.RUN_DB_TESTS === '1'

const SECOND = 1_000
const DAY = 86_400_000
/** The asteroid lies 300 map units from the station: one minute of flight each way. */
const TRAVEL_MS = 60 * SECOND

type Trip = {
  clock: TestClock
  services: AppServices
  station: TestMiningStation
  operationId: string
  asteroidId: string
  /** The rig's arrival at the asteroid. */
  arrivalAt: number
}

/**
 * Launches the rig of a new station at the clock start, to an asteroid 300 map units away.
 *
 * @param asteroidUnits Units on the asteroid before the launch.
 */
async function launchTrip(asteroidUnits = 1_000): Promise<Trip> {
  await clearTestDatabaseWithIssuingHubs()
  const clock = createTestClock(TEST_CLOCK_START)
  const services = createTestServices({ clock })
  const station = await seedMiningStation(0, 0)
  const asteroidId = await insertMiningAsteroid(300, 0, asteroidUnits)
  const { operationId, arrival } = await launchRig(services, station, asteroidId)
  expect(arrival.dueAt.getTime()).toBe(TEST_CLOCK_START.getTime() + TRAVEL_MS)
  return { clock, services, station, operationId, asteroidId, arrivalAt: arrival.dueAt.getTime() }
}

/** Processes the station's wake rows one after the other, each at its due time. */
async function runWorker(trip: Trip): Promise<void> {
  for (;;) {
    const [wake] = await db
      .select({ id: domainEvents.id, dueAt: domainEvents.dueAt })
      .from(domainEvents)
      .where(eq(domainEvents.stationId, trip.station.stationId))
      .orderBy(asc(domainEvents.dueAt))
      .limit(1)
    if (!wake) {
      return
    }
    trip.clock.set(wake.dueAt)
    expect(await processDueDomainEventById(trip.services, wake.id)).toBe('processed')
  }
}

/** What a trip left: the station as a read shows it, its journal and its operation. */
async function tripOutcome(trip: Trip) {
  const snapshot = await getStationSnapshotForPlayer(trip.services, trip.station.playerId)
  const journal = await db
    .select({
      eventType: playerJournalEntries.eventType,
      description: playerJournalEntries.description,
      occurredAt: playerJournalEntries.occurredAt,
      metadataJson: playerJournalEntries.metadataJson,
    })
    .from(playerJournalEntries)
    .where(eq(playerJournalEntries.stationId, trip.station.stationId))
    .orderBy(asc(playerJournalEntries.occurredAt))
  const [operation] = await db
    .select({
      status: miningOperations.status,
      quantity: miningOperations.quantity,
      completedAt: miningOperations.completedAt,
      returnReason: miningOperations.returnReason,
    })
    .from(miningOperations)
    .where(eq(miningOperations.id, trip.operationId))
  // The ids of the operation and the asteroid differ from one trip to the next.
  const withoutIds = journal.map(({ metadataJson, ...entry }) => {
    const metadata = { ...(metadataJson as Record<string, unknown>) }
    delete metadata.operation_id
    delete metadata.asteroid_id
    return { ...entry, metadata }
  })
  return { inventory: snapshot?.inventory, journal: withoutIds, operation }
}

/**
 * The mining entries of a journal, by type and instant. The station's reactor burns the water the
 * rig brings home and runs dry, and its cargo takes storage over capacity, so the journal also holds
 * the constraint entries of roadmap item `P4-07`, which these tests leave out.
 */
function miningEntries(journal: readonly { eventType: string; occurredAt: Date }[]) {
  return journal
    .filter(({ eventType }) => eventType.startsWith('station.mining.'))
    .map(({ eventType, occurredAt }) => ({ eventType, occurredAt }))
}

/** The cargo of a full rig from a common chondrite, as the snapshot lists it. */
function fullCargo(services: AppServices): StationSnapshotResponse['inventory'] {
  const composition = asteroidCompositionForTemplate(services.catalog, 'common_chondrite') ?? {}
  return [...allocateResourceBreakdown(testRigCargoUnits(), composition)]
    .map(([resource_key, amount]) => ({ resource_key, amount: Number(amount) }))
    .sort((left, right) => left.resource_key.localeCompare(right.resource_key))
}

describe.runIf(runDbTests)('mining settled on request', () => {
  it('brings the cargo home on a read with the worker stopped, with journal entries at the phase times', async () => {
    const trip = await launchTrip()
    const cargoUnits = testRigCargoUnits()
    const { miningSpeedUnitsPerMin } = trip.services.miningDockRig
    const miningMs = (cargoUnits / miningSpeedUnitsPerMin) * 60_000
    const homeAt = trip.arrivalAt + miningMs + TRAVEL_MS

    // No worker runs: the clock moves a day past the launch and the player reads the station.
    trip.clock.set(new Date(TEST_CLOCK_START.getTime() + DAY))
    const outcome = await tripOutcome(trip)

    // The reactor of the station burns the water of the cargo from the return on: 90 units last
    // half an hour, so a day later only the other resources are left (P4-03).
    expect(outcome.inventory).toEqual(
      fullCargo(trip.services).map((line) =>
        line.resource_key === 'water' ? { ...line, amount: 0 } : line,
      ),
    )
    expect(outcome.operation).toEqual({
      status: 'returning',
      quantity: cargoUnits,
      completedAt: new Date(homeAt),
      returnReason: 'cargo_full',
    })
    expect(miningEntries(outcome.journal)).toEqual([
      { eventType: 'station.mining.rig.arrived.v1', occurredAt: new Date(trip.arrivalAt) },
      { eventType: 'station.mining.rig.returned.v1', occurredAt: new Date(homeAt) },
    ])
    // Nothing is under way any more, so the station has no wake row.
    expect(
      await db
        .select({ id: domainEvents.id })
        .from(domainEvents)
        .where(eq(domainEvents.stationId, trip.station.stationId)),
    ).toEqual([])
  })

  it('gives the same inventory, journal and operation with the worker running', async () => {
    const stopped = await launchTrip()
    stopped.clock.set(new Date(TEST_CLOCK_START.getTime() + DAY))
    const withoutWorker = await tripOutcome(stopped)

    const running = await launchTrip()
    await runWorker(running)
    running.clock.set(new Date(TEST_CLOCK_START.getTime() + DAY))
    const withWorker = await tripOutcome(running)

    expect(withWorker).toEqual(withoutWorker)
    expect(miningEntries(withWorker.journal)).toHaveLength(2)
  })

  it('recalls a rig whose arrival is overdue as a mining rig, with the units it mined', async () => {
    const trip = await launchTrip()
    const reserved = testRigCargoUnits()
    expect(await selectAsteroidUnits(trip.asteroidId)).toEqual({
      remainingUnits: 1_000 - reserved,
      isDepleted: false,
    })

    // The worker is stopped: no event brings the rig to the asteroid. The player recalls it 30.5
    // seconds after its arrival time, when it has mined 30 whole units at 60 per minute.
    trip.clock.set(new Date(trip.arrivalAt + 30_500))
    const minedUnits = Math.floor(
      (30_500 / 60_000) * trip.services.miningDockRig.miningSpeedUnitsPerMin,
    )
    const snapshot = await recallMiningOperationForPlayer(trip.services, trip.station.playerId, {
      operationId: trip.operationId,
    })

    expect(snapshot.active_mining_operations).toMatchObject([
      {
        id: trip.operationId,
        status: 'returning',
        quantity: minedUnits,
        phase_started_at: trip.clock.now().toISOString(),
        phase_finish_at: new Date(trip.clock.now().getTime() + TRAVEL_MS).toISOString(),
      },
    ])
    expect(await selectAsteroidUnits(trip.asteroidId)).toEqual({
      remainingUnits: 1_000 - minedUnits,
      isDepleted: false,
    })
    const journal = (await tripOutcome(trip)).journal
    expect(miningEntries(journal)).toEqual([
      { eventType: 'station.mining.rig.arrived.v1', occurredAt: new Date(trip.arrivalAt) },
    ])
  })

  it('handles a queued event of the old mining types by settling the station at its due time', async () => {
    const trip = await launchTrip()
    // A station whose rig was launched before this change: an arrival event and no wake row.
    await db.delete(domainEvents).where(eq(domainEvents.stationId, trip.station.stationId))
    const phaseStartedAt = TEST_CLOCK_START.toISOString()
    await db.insert(domainEvents).values({
      ...stationEventScope(trip.station.stationId),
      eventType: STATION_MINING_RIG_ARRIVED_EVENT_TYPE,
      payloadJson: { operation_id: trip.operationId, phase_started_at: phaseStartedAt },
      idempotencyKey: `${STATION_MINING_RIG_ARRIVED_EVENT_TYPE}:${trip.operationId}:${phaseStartedAt}`,
      dueAt: new Date(trip.arrivalAt),
    })

    trip.clock.set(new Date(trip.arrivalAt + 10 * 60 * SECOND))
    await processDueDomainEventsOnce(trip.services)

    const [operation] = await db
      .select({ status: miningOperations.status, phaseStartedAt: miningOperations.phaseStartedAt })
      .from(miningOperations)
      .where(eq(miningOperations.id, trip.operationId))
    expect(operation).toEqual({ status: 'mining', phaseStartedAt: new Date(trip.arrivalAt) })
    const queued = await db
      .select({ eventType: domainEvents.eventType, dueAt: domainEvents.dueAt })
      .from(domainEvents)
      .where(eq(domainEvents.stationId, trip.station.stationId))
    const cargoUnits = testRigCargoUnits()
    const { miningSpeedUnitsPerMin } = trip.services.miningDockRig
    expect(queued).toEqual([
      {
        eventType: STATION_WAKE_EVENT_TYPE,
        dueAt: new Date(trip.arrivalAt + (cargoUnits / miningSpeedUnitsPerMin) * 60_000),
      },
    ])
  })

  it('keeps a depleted asteroid on the map while a rig works it, and hides it once the rig is home', async () => {
    // The launch reserves the asteroid's last 100 units and depletes it at once (ADR-0010).
    const trip = await launchTrip(100)
    expect(await selectAsteroidUnits(trip.asteroidId)).toEqual({
      remainingUnits: 0,
      isDepleted: true,
    })
    const observer = await seedMiningStation(900, 900)
    const mapAsteroidIds = async (playerId: string) =>
      (
        await getMapSnapshot(trip.services, {
          playerId,
          area: null,
          at: trip.services.clock.now().getTime(),
        })
      ).asteroids.map((entry) => entry.id)

    // The rig's owner and any other player still see it during the whole trip.
    expect(await mapAsteroidIds(trip.station.playerId)).toEqual([trip.asteroidId])
    expect(await mapAsteroidIds(observer.playerId)).toEqual([trip.asteroidId])
    trip.clock.set(new Date(trip.arrivalAt + 60 * SECOND))
    await getStationSnapshotForPlayer(trip.services, trip.station.playerId)
    expect(await mapAsteroidIds(observer.playerId)).toEqual([trip.asteroidId])

    // Once a settle has brought the rig home, the depleted asteroid leaves the map.
    trip.clock.set(new Date(TEST_CLOCK_START.getTime() + DAY))
    await getStationSnapshotForPlayer(trip.services, trip.station.playerId)
    expect(await mapAsteroidIds(trip.station.playerId)).toEqual([])
    expect(await mapAsteroidIds(observer.playerId)).toEqual([])
  })

  it('lets a player scan a depleted asteroid while the map shows it, and no longer afterwards', async () => {
    const trip = await launchTrip(100)
    const observer = await seedMiningStation(900, 900)
    // A scan needs a built scanner; both stations lie within its range of the asteroid.
    await insertBuilding(trip.station.stationId, 'scanner_survey', 3)
    await insertBuilding(observer.stationId, 'scanner_survey', 3)

    // The map shows the asteroid to everyone during the trip, so everyone can scan it: it has no
    // unit left that a rig does not hold.
    trip.clock.set(new Date(trip.arrivalAt))
    expect(await scanAsteroidForPlayer(trip.services, observer.playerId, trip.asteroidId)).toEqual({
      scanned: true,
      asteroid_id: trip.asteroidId,
      remaining_units: 0,
      scanned_at: new Date(trip.arrivalAt).toISOString(),
    })

    // Once the rig is home the map no longer shows the asteroid, and a scan finds none.
    trip.clock.set(new Date(TEST_CLOCK_START.getTime() + DAY))
    await getStationSnapshotForPlayer(trip.services, trip.station.playerId)
    await expect(
      scanAsteroidForPlayer(trip.services, observer.playerId, trip.asteroidId),
    ).rejects.toMatchObject({ code: 'asteroid_not_found' })
    await expect(
      scanAsteroidForPlayer(trip.services, trip.station.playerId, trip.asteroidId),
    ).rejects.toMatchObject({ code: 'asteroid_not_found' })
  })
})
