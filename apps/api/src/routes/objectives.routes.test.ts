import type { ObjectivesResponse } from '@beltwork/contracts'
import type { ObjectiveDefinition } from '@beltwork/game-config'
import { describe, expect, it } from 'vitest'
import { getSessionCookiePair } from '../test/sessionCookie.js'
import { createTestClock, TEST_CLOCK_START } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { testGameCatalog } from '../test/testGameConfig.js'
import { buildTestServer } from '../test/testServer.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'

/** `base_build_time_sec` of `gameconfig/buildings.json`. */
const LIFE_SUPPORT_DURATION_MS = 140_000

describe('objective routes', () => {
  it('requires authentication', async () => {
    const app = buildTestServer({ checkReadiness: async () => {} })

    const response = await app.inject({ method: 'GET', url: '/v1/objectives' })

    expect(response.statusCode).toBe(401)
    expect(response.json()).toEqual({ error: 'unauthorized' })
  })

  it.runIf(runDbTests)(
    'lists the objectives of the config, and marks one done once the settle writes its journal entry',
    async () => {
      await clearTestDatabase()
      const clock = createTestClock()
      const app = buildTestServer({ checkReadiness: async () => {}, clock })
      const started = await app.inject({ method: 'POST', url: '/v1/session/start-now' })
      const cookie = getSessionCookiePair(started.headers['set-cookie'])
      const readObjectives = async () => {
        const response = await app.inject({
          method: 'GET',
          url: '/v1/objectives',
          headers: { cookie },
        })
        expect(response.statusCode).toBe(200)
        return response.json<ObjectivesResponse>()
      }

      const configured = testGameCatalog.config.objectives
      const untouched = (list: readonly ObjectiveDefinition[]) =>
        list.map(({ id, title, hint, goal }) => ({
          id,
          title,
          hint,
          goal_kind: goal.kind,
          building_id: 'building_id' in goal ? (goal.building_id ?? null) : null,
          blueprint_id: goal.kind === 'blueprint_produced' ? goal.blueprint_id : null,
          completed_at: null,
        }))
      expect(await readObjectives()).toEqual({
        objectives: untouched(configured.objectives),
        contract_steps: untouched(configured.contract_steps),
      })

      // The test server's station starts bare with the starting kit, which pays for life support.
      const build = await app.inject({
        method: 'POST',
        url: '/v1/station/buildings',
        headers: { cookie },
        payload: { building_type: 'life_support', slot_index: 1 },
      })
      expect(build.statusCode).toBe(200)
      clock.advance(LIFE_SUPPORT_DURATION_MS)
      const settled = await app.inject({ method: 'GET', url: '/v1/station', headers: { cookie } })
      expect(settled.statusCode).toBe(200)

      const done = (await readObjectives()).objectives.filter(
        (objective) => objective.completed_at !== null,
      )
      expect(done).toEqual([
        expect.objectContaining({
          id: 'build_life_support',
          completed_at: new Date(
            TEST_CLOCK_START.getTime() + LIFE_SUPPORT_DURATION_MS,
          ).toISOString(),
        }),
      ])
    },
  )
})
