import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defaultGameConfigDir } from '@beltwork/game-config/loader'
import { afterEach, describe, expect, it } from 'vitest'
import { startEntryPoint, type EntryPointProcess } from './test/entryPointProcess.js'
import { clearTestDatabase } from './test/testDatabase.js'

/** No model and no console, whatever the environment of the tests holds. */
const BARE_ENV = { NODE_ENV: 'test', BOTS_LLM_MODEL: '', BOTS_CONSOLE_PORT: '' }

describe('bots entry point', () => {
  let running: EntryPointProcess | undefined
  let gameConfigDir: string | undefined

  afterEach(async () => {
    running?.kill('SIGKILL')
    await running?.exited
    running = undefined
    if (gameConfigDir) {
      await rm(gameConfigDir, { recursive: true, force: true })
      gameConfigDir = undefined
    }
  })

  it('exits with a readable message before playing when the game config is invalid', async () => {
    gameConfigDir = await mkdtemp(join(tmpdir(), 'beltwork-bots-gameconfig-'))
    await cp(defaultGameConfigDir(), gameConfigDir, { recursive: true })
    await writeFile(join(gameConfigDir, 'bots.json'), '{}', 'utf8')

    const result = await startEntryPoint('src/bots.ts', {
      ...BARE_ENV,
      GAME_CONFIG_DIR: gameConfigDir,
    }).exited

    expect(result.code).toBe(1)
    expect(result.stderr).toContain('Bots start aborted. Invalid game config')
    expect(result.stdout).not.toContain('bots_leading')
  }, 30_000)

  it('refuses to start with the test clock, whose offset only the API process sees', async () => {
    const result = await startEntryPoint('src/bots.ts', {
      ...BARE_ENV,
      NODE_ENV: 'development',
      TEST_CLOCK_ENABLED: 'true',
      RUN_WORKER_IN_PROCESS: 'true',
    }).exited

    expect(result.code).toBe(1)
    expect(result.stderr).toContain('Bots start aborted. TEST_CLOCK_ENABLED is on')
  }, 30_000)

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'leads without listening or running events, warns once that it has no model, and stops cleanly',
    async () => {
      await clearTestDatabase()
      running = startEntryPoint('src/bots.ts', BARE_ENV)
      await running.waitForOutput('bots_leading')
      await running.waitForOutput('bot_sessions_deleted')

      running.kill('SIGTERM')
      const { code, stdout } = await running.exited

      expect(code).toBe(0)
      expect(stdout.split('bots_model_not_configured')).toHaveLength(2)
      expect(stdout).toContain('bots_lead_ended')
      expect(stdout).toContain('shutdown_completed')
      expect(stdout).not.toContain('Server listening')
      expect(stdout).not.toContain('domain_events_agent_started')
      expect(stdout).not.toContain('bots_step_failed')
    },
    60_000,
  )
})
