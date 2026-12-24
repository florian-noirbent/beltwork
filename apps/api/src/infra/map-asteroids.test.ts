import { asc, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '../db/client.js'
import { asteroid } from '../db/schema.js'
import { mapRules } from '../map/config.js'
import { topUpAsteroidBelt } from '../services/asteroid-belt.service.js'
import { readStationPlacementRules } from '../services/station-placement.js'
import { createTestServices } from '../test/createTestServices.js'
import { insertMiningAsteroid, launchRig, seedMiningStation } from '../test/miningFixtures.js'
import { TEST_CLOCK_START } from '../test/testClock.js'
import { useIsolatedTestDatabase } from '../test/testDatabase.js'
import { testGameCatalog } from '../test/testGameConfig.js'
import { isOnMap } from './map-asteroids.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'

/** Inserts an asteroid that is depleted and that no rig is out for. */
async function insertDeadAsteroid(x: number, y: number): Promise<string> {
  const id = await insertMiningAsteroid(x, y)
  await db.update(asteroid).set({ remainingUnits: 0, isDepleted: true }).where(eq(asteroid.id, id))
  return id
}

describe.runIf(runDbTests)('isOnMap', () => {
  useIsolatedTestDatabase()

  it('keeps the live asteroids and the depleted ones a rig is out for', async () => {
    const station = await seedMiningStation(0, 0)
    const live = await insertMiningAsteroid(100, 0)
    const target = await insertMiningAsteroid(200, 0, 1)
    await insertDeadAsteroid(300, 0)
    await launchRig(createTestServices(), station, target)

    const rows = await db
      .select({ id: asteroid.id, isDepleted: asteroid.isDepleted })
      .from(asteroid)
      .where(isOnMap(db))
      .orderBy(asc(asteroid.x))
    expect(rows).toEqual([
      { id: live, isDepleted: false },
      { id: target, isDepleted: true },
    ])
  })

  it('makes a new station keep its distance from the asteroids of the map only', async () => {
    const station = await seedMiningStation(0, 0)
    await insertMiningAsteroid(100, 0)
    const target = await insertMiningAsteroid(200, 0, 1)
    await insertDeadAsteroid(300, 0)
    await launchRig(createTestServices(), station, target)

    const { requiredRules, rules } = await readStationPlacementRules(
      db,
      mapRules(testGameCatalog),
      TEST_CLOCK_START,
    )
    const points = [...requiredRules, ...rules].flatMap((rule) => rule.points)
    expect(points).toContainEqual({ x: 100, y: 0 })
    expect(points).toContainEqual({ x: 200, y: 0 })
    expect(points).not.toContainEqual({ x: 300, y: 0 })
  })

  it('lets a top-up reuse the place of an asteroid that left the map', async () => {
    const services = { db, catalog: testGameCatalog }
    await topUpAsteroidBelt(services, TEST_CLOCK_START)
    const positions = () =>
      db
        .select({ x: asteroid.x, y: asteroid.y })
        .from(asteroid)
        .where(eq(asteroid.isDepleted, false))
        .orderBy(asc(asteroid.x), asc(asteroid.y))
    const first = await positions()
    const [place] = first
    if (!place) {
      throw new Error('the top-up placed nothing')
    }

    await db.delete(asteroid)
    await insertDeadAsteroid(place.x, place.y)
    await topUpAsteroidBelt(services, TEST_CLOCK_START)
    expect(await positions()).toEqual(first)
  })
})
