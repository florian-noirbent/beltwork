import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defaultGameConfigDir } from '@beltwork/game-config/loader'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { startEntryPoint, type ProcessResult } from './test/entryPointProcess.js'

/** Runs the API entry point and collects its output once it exits. */
function runApi(env: NodeJS.ProcessEnv): Promise<ProcessResult> {
  return startEntryPoint('src/index.ts', env).exited
}

describe('API boot', () => {
  let dir: string

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'beltwork-boot-gameconfig-'))
    await cp(defaultGameConfigDir(), dir, { recursive: true })
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('exits with a readable message before listening when the game config is invalid', async () => {
    await writeFile(join(dir, 'map.json'), '{ "coordinate_system": "polar" }', 'utf8')
    await writeFile(join(dir, 'market.json'), '{}', 'utf8')

    const result = await runApi({ GAME_CONFIG_DIR: dir, PORT: '0' })

    expect(result.code).toBe(1)
    expect(result.stderr).toContain(`API start aborted. Invalid game config in ${dir} (`)
    expect(result.stderr).toContain(
      '  - map.json at coordinate_system: Invalid input: expected "cartesian_2d"',
    )
    expect(result.stderr).toContain(
      '  - map.json at world_bounds: Invalid input: expected object, received undefined',
    )
    expect(result.stderr).toContain('  - market.json: no schema covers this file')
    expect(result.stdout).not.toContain('Server listening')
  }, 30_000)
  it('refuses to start in production with the default session secret and no web app origin', async () => {
    const result = await runApi({
      NODE_ENV: 'production',
      // Both set explicitly, so a local .env file cannot supply other values (dotenv never
      // overrides a variable that is set). An empty WEB_APP_URL counts as not set.
      SESSION_COOKIE_SECRET: 'dev-change-me-session-secret',
      WEB_APP_URL: '',
      PORT: '0',
    })

    expect(result.code).not.toBe(0)
    expect(result.stderr).toContain(
      '- SESSION_COOKIE_SECRET: must be set in production: the default secret is public',
    )
    expect(result.stderr).toContain(
      '- WEB_APP_URL: must be set in production: it is the only origin CORS allows',
    )
    expect(result.stdout).not.toContain('Server listening')
  }, 30_000)

  it('refuses to start in production with TEST_CLOCK_ENABLED, whatever else is set', async () => {
    const result = await runApi({
      NODE_ENV: 'production',
      SESSION_COOKIE_SECRET: 'a-production-session-secret-of-40-chars!',
      WEB_APP_URL: 'https://beltwork.example',
      METRICS_TOKEN: 'a-production-metrics-token-of-40-chars!!',
      CHAT_MODERATION_ENABLED: 'false',
      TEST_CLOCK_ENABLED: 'true',
      RUN_WORKER_IN_PROCESS: 'true',
      PORT: '0',
    })

    expect(result.code).not.toBe(0)
    expect(result.stderr).toContain(
      '- TEST_CLOCK_ENABLED: must not be true in production: anyone could move the game clock',
    )
    expect(result.stdout).not.toContain('Server listening')
    expect(result.stdout).not.toContain('test_clock_enabled')
  }, 30_000)

  /**
   * The API listens without reaching the database (readiness reports it), so these run without
   * one. `NODE_ENV` is set, so a local `.env` cannot change the default being tested.
   */
  it('does not run the domain event agent when RUN_WORKER_IN_PROCESS is false, and stops on SIGTERM', async () => {
    const api = startEntryPoint('src/index.ts', {
      NODE_ENV: 'test',
      RUN_WORKER_IN_PROCESS: 'false',
      PORT: '0',
    })
    await api.waitForOutput('Server listening')
    expect(api.output()).toContain('domain_events_agent_not_in_process')

    api.kill('SIGTERM')
    const result = await api.exited

    expect(result.code).toBe(0)
    expect(result.stdout).toContain('shutdown_completed')
    expect(result.stdout).not.toContain('domain_events_agent_started')
  }, 30_000)

  it('runs the domain event agent in process when RUN_WORKER_IN_PROCESS is true, and stops it on SIGINT', async () => {
    const api = startEntryPoint('src/index.ts', {
      NODE_ENV: 'test',
      RUN_WORKER_IN_PROCESS: 'true',
      PORT: '0',
    })
    await api.waitForOutput('Server listening')
    await api.waitForOutput('domain_events_agent_started')

    api.kill('SIGINT')
    const result = await api.exited

    expect(result.code).toBe(0)
    expect(result.stdout).toContain('domain_events_agent_stopped')
    expect(result.stdout).toContain('shutdown_completed')
  }, 30_000)

  it('warns at boot that the clock can be moved when TEST_CLOCK_ENABLED is on', async () => {
    const api = startEntryPoint('src/index.ts', {
      NODE_ENV: 'development',
      TEST_CLOCK_ENABLED: 'true',
      RUN_WORKER_IN_PROCESS: 'true',
      PORT: '0',
    })
    await api.waitForOutput('Server listening')
    expect(api.output()).toContain('test_clock_enabled')

    api.kill('SIGTERM')
    const result = await api.exited

    expect(result.code).toBe(0)
  }, 30_000)
})
