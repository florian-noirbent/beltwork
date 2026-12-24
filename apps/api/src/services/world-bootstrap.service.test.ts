import { asc, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db, pool } from '../db/client.js'
import {
  accounts,
  asteroid,
  contracts,
  contractWeeks,
  domainEvents,
  hubCommodities,
  hubTrades,
} from '../db/schema.js'
import { mapRules } from '../map/config.js'
import { cyclerPath, isFarEnoughFromPoints, weekOf } from '@beltwork/domain'
import { testGameCatalog } from '../test/testGameConfig.js'
import { createTestClock } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { ASTEROID_BELT_TOP_UP_EVENT_TYPE } from './asteroid-belt.service.js'
import { CONTRACT_WEEK_OPEN_EVENT_TYPE } from './contract.service.js'
import { IDEMPOTENCY_KEYS_CLEANUP_EVENT_TYPE } from './idempotency-keys-cleanup.service.js'
import { GUEST_CLEANUP_EVENT_TYPE } from './guest-cleanup.service.js'
import { bootstrapWorld, describeWorldBootstrapReport } from './world-bootstrap.service.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'
const services = { db, catalog: testGameCatalog, clock: createTestClock() }
const mapConfig = mapRules(testGameCatalog)
const target = mapConfig.asteroidSpawnRules.targetNonDepletedAsteroids

/** The report of a belt top-up in which the guarantee and the placement left nothing short. */
function beltReport(before: number, generated: number) {
  return { target, before, generated, guaranteed: 0, stationsShort: 0, unplaced: 0 }
}

/** Every asteroid row, in a stable order, to compare two states of the world. */
function snapshotAsteroids() {
  return db.select().from(asteroid).orderBy(asc(asteroid.id))
}

/** Every account row, in a stable order. */
function snapshotAccounts() {
  return db.select().from(accounts).orderBy(asc(accounts.id))
}

/** The rows of the world events the bootstrap schedules, with their scope. */
function snapshotWorldEvents(eventType: string) {
  return db
    .select({
      scopeType: domainEvents.scopeType,
      stationId: domainEvents.stationId,
      eventType: domainEvents.eventType,
      idempotencyKey: domainEvents.idempotencyKey,
      dueAt: domainEvents.dueAt,
    })
    .from(domainEvents)
    .where(eq(domainEvents.eventType, eventType))
}

/** Every contract week, contract and row of the week opening event, in a stable order. */
async function snapshotContractState() {
  return {
    weeks: await db.select().from(contractWeeks).orderBy(asc(contractWeeks.opensAt)),
    contracts: await db
      .select()
      .from(contracts)
      .orderBy(asc(contracts.hubId), asc(contracts.resourceId)),
    openEvents: await snapshotWorldEvents(CONTRACT_WEEK_OPEN_EVENT_TYPE),
  }
}

/** The rows of the idempotency key cleanup event. */
const snapshotCleanupEvents = () => snapshotWorldEvents(IDEMPOTENCY_KEYS_CLEANUP_EVENT_TYPE)

/** The rows of the belt top-up event. */
const snapshotBeltEvents = () => snapshotWorldEvents(ASTEROID_BELT_TOP_UP_EVENT_TYPE)

/** Every hub commodity and hub history row, in a stable order. */
async function snapshotHubState() {
  return {
    commodities: await db
      .select()
      .from(hubCommodities)
      .orderBy(asc(hubCommodities.hubId), asc(hubCommodities.resourceId)),
    trades: await db.select().from(hubTrades).orderBy(asc(hubTrades.id)),
  }
}

const contractsConfig = testGameCatalog.config.contracts
const issuerCount = contractsConfig.issuers.length
const templateCount = contractsConfig.issuers.reduce(
  (count, issuer) => count + issuer.templates.length,
  0,
)
const hubCount = testGameCatalog.config.hubs.hubs.length
const commodityCount = testGameCatalog.config.hubs.hubs.reduce(
  (count, hub) => count + hub.commodities.length,
  0,
)

/** A migrated database with no row at all: `clearTestDatabase` creates the treasury too. */
async function clearToEmptyDatabase() {
  await clearTestDatabase()
  await pool.query('truncate table ledger_entries, accounts')
}

async function countNonDepleted(): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(asteroid)
    .where(eq(asteroid.isDepleted, false))
  return row?.count ?? 0
}

describe.runIf(runDbTests)('bootstrapWorld', () => {
  it('fills an empty belt to its target, with the map spacing between asteroids and from hubs, schedules the belt top-up, creates the treasury and the hubs and schedules the key cleanup', async () => {
    await clearToEmptyDatabase()

    const report = await bootstrapWorld(services)

    expect(report.asteroidBelt).toEqual(beltReport(0, target))
    expect(report.asteroidBeltSchedule).toEqual({ topUpEvent: 'created' })
    expect(report.systemAccounts).toEqual({ treasury: 'created' })
    expect(report.hubs).toMatchObject({
      createdCommodities: commodityCount,
      retunedCommodities: [],
    })
    expect(report.hubs.createdHubs).toHaveLength(hubCount)
    const week = weekOf(services.clock.now().getTime())
    expect(report.contracts).toEqual({
      createdAccounts: contractsConfig.issuers.map((issuer) => issuer.hub_id),
      currentWeek: 'created',
      nextOpensAt: week.closesAt,
      openEvent: 'created',
    })
    expect(report.idempotencyKeys).toEqual({ cleanupEvent: 'created' })
    expect(report.guests).toEqual({ cleanupEvent: 'created' })
    expect(report.chat).toEqual({ cleanupEvent: 'created' })
    expect(report.oldRows).toEqual({ cleanupEvent: 'created' })
    expect(report.netWorth).toEqual({ counted: 0 })
    expect(describeWorldBootstrapReport(report)).toEqual([
      `Asteroid belt: generated ${target}, non-depleted ${target}/${target}.`,
      'Asteroid belt: scheduled the top-up event.',
      'System accounts: created the treasury.',
      `Hubs: created ${hubCount} hubs and ${commodityCount} commodities, retuned 0 commodities.`,
      `Contracts: created ${issuerCount} contract accounts, created the current week, scheduled the week opening.`,
      'Idempotency keys: scheduled the cleanup event.',
      'Guests: scheduled the cleanup event.',
      'Chat: scheduled the cleanup event.',
      'Old rows: scheduled the cleanup event.',
      'Net worth: counted 0 stations.',
    ])
    const contractState = await snapshotContractState()
    const path = cyclerPath(
      contractsConfig.cycler.seed,
      week,
      mapConfig.worldBounds,
      contractsConfig.cycler.edge_margin_permille,
    )
    expect(contractState.weeks).toEqual([
      expect.objectContaining({
        opensAt: new Date(week.opensAt),
        closesAt: new Date(week.closesAt),
        entryX: path.entry.x,
        entryY: path.entry.y,
        exitX: path.exit.x,
        exitY: path.exit.y,
      }),
    ])
    expect(contractState.contracts).toHaveLength(templateCount)
    for (const contract of contractState.contracts) {
      const template = contractsConfig.issuers
        .find((issuer) => issuer.hub_id === contract.hubId)
        ?.templates.find((candidate) => candidate.resource_id === contract.resourceId)
      expect(contract.rewardPerUnit).toBe(template?.seed_price_credits)
      expect(contract.committedUnits).toBe(0)
    }
    expect(contractState.openEvents).toEqual([
      {
        scopeType: 'world',
        stationId: null,
        eventType: CONTRACT_WEEK_OPEN_EVENT_TYPE,
        idempotencyKey: CONTRACT_WEEK_OPEN_EVENT_TYPE,
        dueAt: new Date(week.closesAt),
      },
    ])
    expect(await snapshotCleanupEvents()).toEqual([
      expect.objectContaining({
        scopeType: 'world',
        stationId: null,
        idempotencyKey: IDEMPOTENCY_KEYS_CLEANUP_EVENT_TYPE,
      }),
    ])
    const [beltEvent] = await snapshotBeltEvents()
    expect(beltEvent).toMatchObject({
      scopeType: 'world',
      stationId: null,
      idempotencyKey: ASTEROID_BELT_TOP_UP_EVENT_TYPE,
    })
    const [beltPayload] = await db
      .select({ payload: domainEvents.payloadJson })
      .from(domainEvents)
      .where(eq(domainEvents.eventType, ASTEROID_BELT_TOP_UP_EVENT_TYPE))
    expect(beltPayload?.payload).toEqual({ trigger: 'schedule' })
    const createdAccounts = await snapshotAccounts()
    expect(createdAccounts.filter((account) => account.kind === 'treasury')).toEqual([
      expect.objectContaining({ playerId: null, hubId: null, balance: 0 }),
    ])
    expect(
      createdAccounts
        .filter((account) => account.kind === 'hub')
        .map((account) => account.hubId)
        .sort(),
    ).toEqual(testGameCatalog.config.hubs.hubs.map((hub) => hub.id).sort())
    expect(
      createdAccounts
        .filter((account) => account.kind === 'contract')
        .map((account) => account.hubId)
        .sort(),
    ).toEqual(contractsConfig.issuers.map((issuer) => issuer.hub_id).sort())
    expect(createdAccounts).toHaveLength(1 + hubCount + issuerCount)
    expect((await snapshotHubState()).commodities).toHaveLength(commodityCount)
    const rows = await snapshotAsteroids()
    expect(rows).toHaveLength(target)
    const separation = mapConfig.spawnConstraints.minAsteroidSeparation
    rows.forEach((row, index) => {
      const others = rows.filter((_, otherIndex) => otherIndex !== index)
      expect(isFarEnoughFromPoints(row.x, row.y, others, separation)).toBe(true)
      expect(
        isFarEnoughFromPoints(
          row.x,
          row.y,
          mapConfig.hubPoints,
          mapConfig.spawnConstraints.minHubDistance,
        ),
      ).toBe(true)
    })
  })

  it('leaves the same world when run twice as when run once', async () => {
    await clearToEmptyDatabase()

    await bootstrapWorld(services)
    const snapshotWorld = async () => ({
      asteroids: await snapshotAsteroids(),
      accounts: await snapshotAccounts(),
      hubs: await snapshotHubState(),
      contracts: await snapshotContractState(),
      cleanupEvents: await snapshotCleanupEvents(),
      beltEvents: await snapshotBeltEvents(),
    })
    const afterOnce = await snapshotWorld()
    const second = await bootstrapWorld(services)
    const afterTwice = await snapshotWorld()

    expect(second.asteroidBelt).toEqual(beltReport(target, 0))
    expect(second.asteroidBeltSchedule).toEqual({ topUpEvent: 'existing' })
    expect(second.systemAccounts).toEqual({ treasury: 'existing' })
    expect(second.hubs).toEqual({ createdHubs: [], createdCommodities: 0, retunedCommodities: [] })
    expect(second.contracts).toMatchObject({
      createdAccounts: [],
      currentWeek: 'existing',
      openEvent: 'existing',
    })
    expect(second.idempotencyKeys).toEqual({ cleanupEvent: 'existing' })
    expect(second.guests).toEqual({ cleanupEvent: 'existing' })
    expect(second.chat).toEqual({ cleanupEvent: 'existing' })
    expect(second.oldRows).toEqual({ cleanupEvent: 'existing' })
    expect(describeWorldBootstrapReport(second)).toEqual([
      `Asteroid belt: nothing to generate, non-depleted ${target}/${target}.`,
      'Asteroid belt: nothing to schedule, the top-up event exists.',
      'System accounts: nothing to create, the treasury exists.',
      'Hubs: nothing to create or retune.',
      'Contracts: no contract account to create, the current week exists, the week opening is scheduled.',
      'Idempotency keys: nothing to schedule, the cleanup event exists.',
      'Guests: nothing to schedule, the cleanup event exists.',
      'Chat: nothing to schedule, the cleanup event exists.',
      'Old rows: nothing to schedule, the cleanup event exists.',
      'Net worth: counted 0 stations.',
    ])
    expect(afterTwice).toEqual(afterOnce)
  })

  it('generates only the asteroids missing from the target, keeping the others', async () => {
    await clearTestDatabase()
    await bootstrapWorld(services)
    const depleted = 3
    await db.execute(
      sql`update asteroid set is_depleted = true where id in (select id from asteroid order by id limit ${depleted})`,
    )
    const before = await snapshotAsteroids()

    const report = await bootstrapWorld(services)

    expect(report.asteroidBelt).toEqual(beltReport(target - depleted, depleted))
    const after = await snapshotAsteroids()
    expect(after).toHaveLength(target + depleted)
    expect(after).toEqual(expect.arrayContaining(before))
    expect(await countNonDepleted()).toBe(target)
  })

  it('does not overfill the belt nor create two treasuries, two hubs, two contract weeks, two belt events or two cleanup events when two runs overlap', async () => {
    await clearToEmptyDatabase()
    // Open a second idle connection first, so both runs start at once instead of the second
    // waiting for a new connection while the first finishes.
    const clients = await Promise.all([pool.connect(), pool.connect()])
    clients.forEach((client) => client.release())

    const reports = await Promise.all([bootstrapWorld(services), bootstrapWorld(services)])

    expect(reports.map((report) => report.asteroidBelt.generated).sort((a, b) => a - b)).toEqual([
      0,
      target,
    ])
    expect(await countNonDepleted()).toBe(target)
    expect(reports.map((report) => report.systemAccounts.treasury).sort()).toEqual([
      'created',
      'existing',
    ])
    expect(await snapshotAccounts()).toHaveLength(1 + hubCount + issuerCount)
    expect(reports.flatMap((report) => report.hubs.createdHubs)).toHaveLength(hubCount)
    expect(reports.reduce((count, report) => count + report.hubs.createdCommodities, 0)).toBe(
      commodityCount,
    )
    expect((await snapshotHubState()).commodities).toHaveLength(commodityCount)
    expect(reports.map((report) => report.idempotencyKeys.cleanupEvent).sort()).toEqual([
      'created',
      'existing',
    ])
    expect(await snapshotCleanupEvents()).toHaveLength(1)
    expect(reports.map((report) => report.guests.cleanupEvent).sort()).toEqual([
      'created',
      'existing',
    ])
    expect(await snapshotWorldEvents(GUEST_CLEANUP_EVENT_TYPE)).toHaveLength(1)
    expect(reports.map((report) => report.asteroidBeltSchedule.topUpEvent).sort()).toEqual([
      'created',
      'existing',
    ])
    expect(await snapshotBeltEvents()).toHaveLength(1)
    expect(reports.map((report) => report.contracts.currentWeek).sort()).toEqual([
      'created',
      'existing',
    ])
    expect(reports.map((report) => report.contracts.openEvent).sort()).toEqual([
      'created',
      'existing',
    ])
    const contractState = await snapshotContractState()
    expect(contractState.weeks).toHaveLength(1)
    expect(contractState.contracts).toHaveLength(templateCount)
    expect(contractState.openEvents).toHaveLength(1)
  })
})
