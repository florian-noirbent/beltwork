import { randomUUID } from 'node:crypto'
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defaultGameConfigDir } from '@beltwork/game-config/loader'
import { afterEach, describe, expect, it } from 'vitest'
import { pool } from './db/client.js'
import { stationEventScope } from './services/domain-events/event-scope.js'
import { STATION_BUILDING_UPGRADE_FINALIZE_EVENT_TYPE } from './services/station.service.js'
import { startEntryPoint, type EntryPointProcess } from './test/entryPointProcess.js'
import { clearTestDatabase } from './test/testDatabase.js'

/** Stations seeded by the concurrency test, each with one upgrade to finalize. */
const STATION_COUNT = 40

/** Fast polls, so every agent queues the events well before they fall due. */
const POLL_INTERVAL_MS = '200'

/**
 * Seeds `count` stations, each with a storage building whose upgrade finalizes at `dueAt`.
 *
 * @returns The building ids.
 */
async function seedUpgradesDueAt(count: number, dueAt: Date): Promise<string[]> {
  const upgradeStartedAt = new Date(dueAt.getTime() - 60_000)
  const buildingIds: string[] = []
  for (let index = 0; index < count; index += 1) {
    const playerId = randomUUID()
    const stationId = randomUUID()
    const buildingId = randomUUID()
    const scope = stationEventScope(stationId)
    await pool.query(
      `insert into players (id, display_name, auth_type) values ($1, 'Worker Test', 'guest')`,
      [playerId],
    )
    await pool.query(`insert into stations (id, player_id, x, y) values ($1, $2, $3, 0)`, [
      stationId,
      playerId,
      index * 100,
    ])
    await pool.query(
      `insert into station_buildings (id, station_id, slot_index, building_type, level, upgrade_started_at)
       values ($1, $2, 1, 'storage', 1, $3)`,
      [buildingId, stationId, upgradeStartedAt],
    )
    await pool.query(
      `insert into domain_events (scope_type, scope_id, station_id, event_type, payload_json, idempotency_key, due_at)
       values ($1, $2, $3, $4, $5::jsonb, $6, $7)`,
      [
        scope.scopeType,
        scope.scopeId,
        scope.stationId,
        STATION_BUILDING_UPGRADE_FINALIZE_EVENT_TYPE,
        JSON.stringify({
          building_id: buildingId,
          upgrade_started_at: upgradeStartedAt.toISOString(),
        }),
        `worker-test-${buildingId}`,
        dueAt,
      ],
    )
    buildingIds.push(buildingId)
  }
  return buildingIds
}

async function pendingEventCount(): Promise<number> {
  const result = await pool.query<{ count: number }>(
    `select count(*)::integer as count from domain_events where processed_at is null and failed_at is null`,
  )
  return result.rows[0]?.count ?? 0
}

async function waitForNoPendingEvents(timeoutMs: number) {
  const deadline = Date.now() + timeoutMs
  while ((await pendingEventCount()) > 0) {
    if (Date.now() > deadline) {
      throw new Error(`events still pending after ${timeoutMs} ms`)
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

describe('worker entry point', () => {
  const running: EntryPointProcess[] = []
  let gameConfigDir: string | undefined

  afterEach(async () => {
    for (const child of running.splice(0)) {
      child.kill('SIGKILL')
      await child.exited
    }
    if (gameConfigDir) {
      await rm(gameConfigDir, { recursive: true, force: true })
      gameConfigDir = undefined
    }
  })

  it('exits with a readable message before polling when the game config is invalid', async () => {
    gameConfigDir = await mkdtemp(join(tmpdir(), 'beltwork-worker-gameconfig-'))
    await cp(defaultGameConfigDir(), gameConfigDir, { recursive: true })
    await writeFile(join(gameConfigDir, 'market.json'), '{}', 'utf8')

    const result = await startEntryPoint('src/worker.ts', {
      NODE_ENV: 'test',
      GAME_CONFIG_DIR: gameConfigDir,
    }).exited

    expect(result.code).toBe(1)
    expect(result.stderr).toContain(
      `Worker start aborted. Invalid game config in ${gameConfigDir} (`,
    )
    expect(result.stderr).toContain('  - market.json: no schema covers this file')
    expect(result.stdout).not.toContain('domain_events_agent_started')
  }, 30_000)

  /**
   * Three agents race for every event: two workers and the API running its own agent. The events
   * fall due after all three have started, so each agent has queued all of them and fires at the
   * same instant. Processing an upgrade event twice would show: the building would be finalized
   * again (or, since the handler checks `upgrade_started_at`, the second run would log
   * `domain_event_upgrade_finalize_skipped`) and the journal would hold a second entry.
   */
  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'runs beside a second worker and the API without processing an event twice',
    async () => {
      await clearTestDatabase()
      const env = {
        NODE_ENV: 'test',
        DOMAIN_EVENTS_POLL_INTERVAL_MS: POLL_INTERVAL_MS,
      }
      const workers = [startEntryPoint('src/worker.ts', env), startEntryPoint('src/worker.ts', env)]
      const api = startEntryPoint('src/index.ts', {
        ...env,
        RUN_WORKER_IN_PROCESS: 'true',
        PORT: '0',
      })
      const processes = [...workers, api]
      running.push(...processes)
      await Promise.all(
        processes.map((child) => child.waitForOutput('domain_events_agent_started')),
      )
      await api.waitForOutput('Server listening')

      const buildingIds = await seedUpgradesDueAt(STATION_COUNT, new Date(Date.now() + 2_000))
      await waitForNoPendingEvents(20_000)

      const buildings = await pool.query<{ level: number; upgradeStartedAt: Date | null }>(
        `select level, upgrade_started_at as "upgradeStartedAt" from station_buildings
         where id = any($1::uuid[])`,
        [buildingIds],
      )
      expect(buildings.rows).toHaveLength(STATION_COUNT)
      for (const building of buildings.rows) {
        expect(building).toEqual({ level: 2, upgradeStartedAt: null })
      }
      const journal = await pool.query<{ count: number }>(
        `select count(*)::integer as count from player_journal_entries
         where event_type = $1`,
        [STATION_BUILDING_UPGRADE_FINALIZE_EVENT_TYPE],
      )
      expect(journal.rows[0]?.count).toBe(STATION_COUNT)
      for (const child of processes) {
        expect(child.output()).not.toContain('domain_event_upgrade_finalize_skipped')
        expect(child.output()).not.toContain('domain_event_processing_failed')
      }

      for (const child of processes) {
        child.kill('SIGTERM')
      }
      const results = await Promise.all(processes.map((child) => child.exited))
      running.splice(0)
      for (const result of results) {
        expect(result.code).toBe(0)
        expect(result.stdout).toContain('domain_events_agent_stopped')
        expect(result.stdout).toContain('shutdown_completed')
      }
    },
    60_000,
  )
})
