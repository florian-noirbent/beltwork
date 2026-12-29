import { eq } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import type { PaymentEvent } from '../application/ports/payments.js'
import { db } from '../db/client.js'
import { playerJournalEntries, players, purchases, stations } from '../db/schema.js'
import type { AppServices } from '../types/api.js'
import { FakeAppStore } from './fakeAppStore.js'
import { FAKE_SIGNATURE, FakePayments } from './fakePayments.js'
import { getSessionCookiePair } from './sessionCookie.js'
import { readTestStationId } from './stationFixtures.js'
import { createTestClock, type TestClock } from './testClock.js'
import { clearTestDatabase } from './testDatabase.js'
import { buildTestServerWithServices } from './testServer.js'

export type Buyer = {
  app: FastifyInstance
  services: AppServices
  clock: TestClock
  payments: FakePayments
  appStores: { apple: FakeAppStore; google: FakeAppStore }
  cookie: string
  playerId: string
  stationId: string
}

/** With a saved account, a finished Trade Dock and no refinery, unless told otherwise. */
export async function startBuyer(
  options: {
    hasTradeDock?: boolean
    hasRefinery?: boolean
    isGuest?: boolean
    shopEnabled?: boolean
  } = {},
): Promise<Buyer> {
  await clearTestDatabase()
  const clock = createTestClock()
  const payments = new FakePayments()
  const appStores = { apple: new FakeAppStore('apple'), google: new FakeAppStore('google') }
  const { app, services } = buildTestServerWithServices({ clock, payments, appStores })
  const isOpen = options.shopEnabled ?? true
  services.env = {
    ...services.env,
    SHOP_ENABLED: isOpen,
    APPLE_STORE_ENABLED: isOpen,
    GOOGLE_PLAY_ENABLED: isOpen,
  }

  const started = await app.inject({ method: 'POST', url: '/v1/session/start-now' })
  const cookie = getSessionCookiePair(started.headers['set-cookie'])
  const stationId = await readTestStationId(app, cookie)
  const [station] = await db
    .select({ playerId: stations.playerId })
    .from(stations)
    .where(eq(stations.id, stationId))
  const { playerId } = station
  if (options.isGuest !== true) {
    await db
      .update(players)
      .set({ authType: 'local', email: 'buyer@example.com', passwordHash: 'scrypt$x$y' })
      .where(eq(players.id, playerId))
  }
  const built = [
    ...((options.hasTradeDock ?? true) ? ['trade_dock'] : []),
    ...(options.hasRefinery === true ? ['refinery'] : []),
  ]
  for (const buildingType of built) {
    await finishConstruction({ playerId, stationId, clock }, buildingType)
  }
  return { app, services, clock, payments, appStores, cookie, playerId, stationId }
}

/** Writes the journal entry of a finished construction, and nothing else. */
export async function finishConstruction(
  { playerId, stationId, clock }: Pick<Buyer, 'playerId' | 'stationId' | 'clock'>,
  buildingType: string,
): Promise<void> {
  await db.insert(playerJournalEntries).values({
    playerId,
    stationId,
    eventType: 'station.building.construction.completed.v1',
    importance: 'info',
    description: `${buildingType} built.`,
    occurredAt: clock.now(),
    metadataJson: { building_type: buildingType },
  })
}

export function get<T>(buyer: Buyer, url: string): Promise<T> {
  return buyer.app
    .inject({ method: 'GET', url, headers: { cookie: buyer.cookie } })
    .then((response) => response.json<T>())
}

export function sendEvent(buyer: Buyer, event: PaymentEvent | null, signature = FAKE_SIGNATURE) {
  return buyer.app.inject({
    method: 'POST',
    url: '/v1/shop/webhook/stripe',
    headers: { 'content-type': 'application/json', 'stripe-signature': signature },
    payload: JSON.stringify(event),
  })
}

export async function readPurchases() {
  return db.select().from(purchases).orderBy(purchases.createdAt)
}
