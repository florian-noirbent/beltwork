import { cyclerPath } from '@beltwork/domain'
import { asc, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '../db/client.js'
import { withCyclerLock, withStationLock } from '../db/row-locks.js'
import { contracts, contractWeeks, domainEvents, players, stations } from '../db/schema.js'
import { createTestServices } from '../test/createTestServices.js'
import {
  contractOf,
  FIRST_TEMPLATE,
  insertIssuingHubs,
  testContractRules,
  weekAfter,
  weekAt,
} from '../test/contractFixtures.js'
import { backendPid, createDeferred, waitUntilBlockedBy } from '../test/rowLocks.js'
import { createTestClock } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { bootstrapContractWeeks, CONTRACT_WEEK_OPEN_EVENT_TYPE } from './contract.service.js'
import { processDueDomainEventsOnce } from './domain-events.service.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'
const DAY_MS = 86_400_000
const FIRST = weekAt('2026-12-16T12:00:00.000Z')
const rules = testContractRules

/** A world bootstrapped on the Wednesday of `FIRST`: one week, its contracts and the open event. */
async function bootstrappedWorld() {
  await clearTestDatabase()
  await insertIssuingHubs()
  const clock = createTestClock(new Date(FIRST.opensAt + 2 * DAY_MS + 12 * 3_600_000))
  const services = createTestServices({ clock })
  await bootstrapContractWeeks(services)
  return { clock, services }
}

async function storedWeeks() {
  return db.select().from(contractWeeks).orderBy(asc(contractWeeks.opensAt))
}

async function openEvent() {
  const [row] = await db
    .select({
      dueAt: domainEvents.dueAt,
      processedAt: domainEvents.processedAt,
      attempts: domainEvents.attempts,
      failedAt: domainEvents.failedAt,
    })
    .from(domainEvents)
    .where(eq(domainEvents.eventType, CONTRACT_WEEK_OPEN_EVENT_TYPE))
  return row
}

async function weekId(opensAt: number): Promise<string> {
  const [row] = await db
    .select({ id: contractWeeks.id })
    .from(contractWeeks)
    .where(eq(contractWeeks.opensAt, new Date(opensAt)))
  if (!row) {
    throw new Error('no such week')
  }
  return row.id
}

describe.runIf(runDbTests)('contracts.week.open.v1', () => {
  it('creates the next week with its path and its contracts at the boundary, and reschedules itself to its end', async () => {
    const { clock, services } = await bootstrappedWorld()
    expect(await openEvent()).toMatchObject({ dueAt: new Date(FIRST.closesAt) })

    clock.set(new Date(FIRST.closesAt - 1))
    await processDueDomainEventsOnce(services)
    expect(await storedWeeks()).toHaveLength(1)

    clock.set(new Date(FIRST.closesAt))
    await processDueDomainEventsOnce(services)

    const next = weekAfter(FIRST, 1)
    const drawn = cyclerPath(rules.cyclerSeed, next, rules.worldBounds, rules.edgeMarginPermille)
    const weeks = await storedWeeks()
    expect(weeks).toHaveLength(2)
    expect(weeks[1]).toMatchObject({
      opensAt: new Date(next.opensAt),
      closesAt: new Date(next.closesAt),
      entryX: drawn.entry.x,
      entryY: drawn.entry.y,
      exitX: drawn.exit.x,
      exitY: drawn.exit.y,
    })
    const nextId = await weekId(next.opensAt)
    expect(
      await db.select().from(contracts).where(eq(contracts.contractWeekId, nextId)),
    ).toHaveLength(rules.templates.length)
    expect(await openEvent()).toEqual({
      dueAt: new Date(next.closesAt),
      processedAt: null,
      attempts: 0,
      failedAt: null,
    })
  })

  it('creates one week when run twice, and when two workers run it at once', async () => {
    const { clock, services } = await bootstrappedWorld()
    const second = createTestServices({ clock })
    clock.set(new Date(FIRST.closesAt + 1_000))

    await Promise.all([processDueDomainEventsOnce(services), processDueDomainEventsOnce(second)])
    await processDueDomainEventsOnce(services)

    expect(await storedWeeks()).toHaveLength(2)
    expect(await db.select().from(contracts)).toHaveLength(2 * rules.templates.length)
    expect(await openEvent()).toMatchObject({ dueAt: new Date(weekAfter(FIRST, 1).closesAt) })
  })

  it('creates only the current week when it runs three weeks late, from the latest contracts that exist', async () => {
    const { clock, services } = await bootstrappedWorld()
    const firstId = await weekId(FIRST.opensAt)
    const first = await contractOf(firstId)
    await db.update(contracts).set({ committedUnits: 7 }).where(eq(contracts.id, first.id))
    const current = weekAfter(FIRST, 3)
    clock.set(new Date(current.opensAt + 1.5 * DAY_MS))

    await processDueDomainEventsOnce(services)
    await processDueDomainEventsOnce(services)

    expect((await storedWeeks()).map((week) => week.opensAt.getTime())).toEqual([
      FIRST.opensAt,
      current.opensAt,
    ])
    const late = await contractOf(await weekId(current.opensAt))
    // A partly filled predecessor: the reward rises by the step bound, as it would have a week on.
    expect(late.rewardPerUnit).toBe(
      Math.min(
        FIRST_TEMPLATE.priceRange.maxCredits,
        Math.floor((first.rewardPerUnit * FIRST_TEMPLATE.controller.maxStepPermille) / 1000),
      ),
    )
    expect(await openEvent()).toMatchObject({ dueAt: new Date(current.closesAt) })
  })

  it('runs after a delivery commit that holds the cycler lock at the boundary, without a deadlock, and sizes the next contract from its final progress', async () => {
    const { clock, services } = await bootstrappedWorld()
    const firstId = await weekId(FIRST.opensAt)
    const first = await contractOf(firstId)
    const [player] = await db
      .insert(players)
      .values({ displayName: 'Courier', authType: 'local' })
      .returning({ id: players.id })
    const [station] = await db
      .insert(stations)
      .values({ playerId: player?.id ?? '', x: 10, y: 10 })
      .returning({ id: stations.id })

    // A delivery commit in the lock order of ADR-0011, section 10: the station, then the cycler.
    const locked = createDeferred<number>()
    const release = createDeferred()
    const delivery = db.transaction(async (tx) => {
      await withStationLock(tx, station?.id ?? '')
      await withCyclerLock(tx, firstId)
      locked.resolve(await backendPid(tx))
      await release.promise
      await tx
        .update(contracts)
        .set({ committedUnits: first.demandUnits, filledAt: new Date(FIRST.closesAt - 1) })
        .where(eq(contracts.id, first.id))
    })
    const deliveryPid = await locked.promise

    clock.set(new Date(FIRST.closesAt))
    const handler = processDueDomainEventsOnce(services)
    await waitUntilBlockedBy(deliveryPid)
    release.resolve()
    await Promise.all([delivery, handler])

    const next = await contractOf(await weekId(weekAfter(FIRST, 1).opensAt))
    // Filled in the last part of the week: on target, so the reward is repeated.
    expect(next.rewardPerUnit).toBe(first.rewardPerUnit)
  })
})
