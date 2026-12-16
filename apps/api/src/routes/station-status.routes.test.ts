import type { StationBuilding, StationSnapshotResponse } from '@beltwork/contracts'
import type { FastifyInstance, LightMyRequestResponse } from 'fastify'
import { describe, expect, it } from 'vitest'
import { getSessionCookiePair } from '../test/sessionCookie.js'
import { insertBuilding, setStationInventory } from '../test/stationFixtures.js'
import { createTestClock, TEST_CLOCK_START } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { testGameConfig } from '../test/testGameConfig.js'
import { buildTestServerWithServices } from '../test/testServer.js'

/**
 * The station status of roadmap item `P4-06` in `GET /v1/station` and the command responses: the
 * constraint figures of ADR-0007, the effects of each next level, the life support gate of a
 * factory's next level, and the slowdown reason of each factory job. The domain tests cover every
 * rule; these tests check the fields on the repository config, through the API.
 */

const runDbTests = process.env.RUN_DB_TESTS === '1'
const T0 = TEST_CLOCK_START.getTime()

/** Every resource of the starting kit, set to an amount, so that the storage use is known. */
const KIT_RESOURCES = testGameConfig.catalog.config.newStation.startup_resources.map(
  (line) => line.resource_key,
)

type Pilot = {
  app: FastifyInstance
  cookie: string
  stationId: string
  /** Building ids by building type. */
  ids: Record<string, string>
}

/**
 * A station with a reactor, storage, life support at level 2, radiators and a refinery at level
 * 2, all built, and the given inventory (every other resource of the kit at 0).
 */
async function startPilot(inventory: Record<string, number>): Promise<Pilot> {
  await clearTestDatabase()
  const { app } = buildTestServerWithServices({
    checkReadiness: async () => {},
    clock: createTestClock(),
  })
  const started = await app.inject({ method: 'POST', url: '/v1/session/start-now' })
  const cookie = getSessionCookiePair(started.headers['set-cookie'])
  const read = await app.inject({ method: 'GET', url: '/v1/station', headers: { cookie } })
  const stationId = read.json<StationSnapshotResponse>().id
  const ids: Record<string, string> = {}
  for (const [type, slot, level] of [
    ['fusion_reactor', 1, 1],
    ['storage', 2, 1],
    ['life_support', 3, 2],
    ['radiators', 4, 1],
    ['refinery', 5, 2],
  ] as const) {
    ids[type] = await insertBuilding(stationId, type, slot, level)
  }
  await setStationInventory(stationId, {
    ...Object.fromEntries(KIT_RESOURCES.map((key) => [key, 0])),
    ...inventory,
  })
  return { app, cookie, stationId, ids }
}

function startMetalPlating(pilot: Pilot): Promise<LightMyRequestResponse> {
  return pilot.app.inject({
    method: 'PUT',
    url: `/v1/station/buildings/${pilot.ids.refinery}/production`,
    headers: { cookie: pilot.cookie },
    payload: { blueprint_id: 'refine_metal_plates', mode: 'continuous' },
  })
}

function buildingOf(snapshot: StationSnapshotResponse, buildingType: string): StationBuilding {
  const building = snapshot.buildings.find((entry) => entry.building_type === buildingType)
  if (building === undefined) {
    throw new Error(`the station has no ${buildingType}`)
  }
  return building
}

/** The storage use of an inventory, with the unit volumes of the config in whole cm3. */
function useOf(snapshot: StationSnapshotResponse): number {
  return snapshot.inventory.reduce(
    (use, line) =>
      use +
      line.amount * (testGameConfig.stationRules.storage.volumesCm3.get(line.resource_key) ?? 0),
    0,
  )
}

describe('station status', () => {
  it.runIf(runDbTests)(
    'shows the figures of a station whose running refinery is at the level of life support',
    async () => {
      const pilot = await startPilot({ metals: 100, water: 200 })

      const response = await startMetalPlating(pilot)

      expect(response.statusCode, response.body).toBe(200)
      const snapshot = response.json<StationSnapshotResponse>()
      // The refinery at level 2 runs Metal Plating (16 kW, 1.6 hps at level 1, scaled by 1.12 and
      // 1.1 per level): 17 920 W and 1 760 mhps. Storage, life support and radiators draw 2, 6 and
      // 3 kW; the supplied reactor makes 2.2 hps, storage 0.1 and life support 0.4. Radiators at
      // level 1 dissipate 7.5 hps, so the station runs at full speed.
      expect(snapshot.status).toEqual({
        power: { generation_w: 120_000, demand_w: 28_920, factor_permille: 1000 },
        heat: { production_mhps: 4_460, dissipation_mhps: 7_500, factor_permille: 1000 },
        storage: { used_cm3: useOf(snapshot), capacity_cm3: 60_000_000, over_capacity: false },
        // The reactor and life support burn 0.002 and 0.001 water per second: 200 water last
        // ceil(200 000 000 / 3) ms.
        burned_resources: [
          {
            resource_key: 'water',
            rate_millionths_per_ms: 3,
            dry: false,
            dry_at: new Date(T0 + 66_666_667).toISOString(),
          },
        ],
        life_support_dry: false,
        efficiency_permille: 1000,
        slowdown_reason: null,
        allowed_factory_level: 2,
      })
      expect(buildingOf(snapshot, 'refinery').factory_job?.slowdown_reason).toBeNull()

      // The refinery is at the level of life support: its next level names the gate.
      expect(buildingOf(snapshot, 'refinery').next_level).toMatchObject({
        level: 3,
        effects: [],
        life_support_gate: { allowed_level: 2 },
      })
      // The constraint stats of each next level: 120 kW * 1.1, 7.5 hps * 1.15, 60 m3 + 40 m3, and
      // a gate of 1 plus 1 per level.
      expect(
        ['fusion_reactor', 'radiators', 'storage', 'life_support'].map((type) => ({
          type,
          effects: buildingOf(snapshot, type).next_level?.effects,
          gate: buildingOf(snapshot, type).next_level?.life_support_gate,
        })),
      ).toEqual([
        {
          type: 'fusion_reactor',
          effects: [{ kind: 'power_generation_w', current: 120_000, next: 132_000 }],
          gate: null,
        },
        {
          type: 'radiators',
          effects: [{ kind: 'heat_dissipation_mhps', current: 7_500, next: 8_625 }],
          gate: null,
        },
        {
          type: 'storage',
          effects: [{ kind: 'storage_capacity_cm3', current: 60_000_000, next: 100_000_000 }],
          gate: null,
        },
        {
          type: 'life_support',
          effects: [{ kind: 'factory_level_gate', current: 2, next: 3 }],
          gate: null,
        },
      ])

      // The upgrade that the gate names is refused.
      await setStationInventory(pilot.stationId, { metals: 5_000, conductors: 5_000 })
      const refused = await pilot.app.inject({
        method: 'PATCH',
        url: `/v1/station/buildings/${pilot.ids.refinery}`,
        headers: { cookie: pilot.cookie },
        payload: { action: 'upgrade' },
      })
      expect(refused.statusCode).toBe(409)
      expect(refused.json()).toEqual({ error: 'life_support_level_too_low' })
    },
  )

  it.runIf(runDbTests)(
    'names no_water once life support is dry, for the status and the running job',
    async () => {
      const pilot = await startPilot({ metals: 100 })

      const snapshot = (await startMetalPlating(pilot)).json<StationSnapshotResponse>()

      // The dry reactor gives its 80 kW baseline and its idle heat of 0.8 hps.
      expect(snapshot.status).toMatchObject({
        power: { generation_w: 80_000, demand_w: 28_920, factor_permille: 1000 },
        burned_resources: [
          { resource_key: 'water', rate_millionths_per_ms: 3, dry: true, dry_at: null },
        ],
        life_support_dry: true,
        efficiency_permille: 250,
        slowdown_reason: 'no_water',
      })
      expect(buildingOf(snapshot, 'refinery').factory_job).toMatchObject({
        status: 'running',
        slowdown_reason: 'no_water',
      })
    },
  )

  it.runIf(runDbTests)(
    'shows a station over capacity, whose job waits with storage_full',
    async () => {
      // 80 000 metals of 800 cm3 take 64 m3, above the 60 m3 of storage at level 1.
      const pilot = await startPilot({ metals: 80_000, water: 200 })

      const snapshot = (await startMetalPlating(pilot)).json<StationSnapshotResponse>()

      expect(snapshot.status.storage).toEqual({
        used_cm3: useOf(snapshot),
        capacity_cm3: 60_000_000,
        over_capacity: true,
      })
      expect(snapshot.status.storage.used_cm3).toBeGreaterThan(64_000_000)
      // The blocked job draws nothing, so the station runs at full speed and no reason slows it.
      expect(snapshot.status.slowdown_reason).toBeNull()
      expect(buildingOf(snapshot, 'refinery').factory_job).toMatchObject({
        status: 'blocked',
        blocked_reason: 'storage_full',
        slowdown_reason: null,
      })
    },
  )
})
