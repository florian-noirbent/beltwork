import { drizzle } from 'drizzle-orm/node-postgres'
import { inspect } from 'node:util'
import { Pool } from 'pg'
import { GameConfigError, type GameCatalog } from '@beltwork/game-config'
import { EnvConfigError, type Env } from '../env-schema.js'
import type { Database } from '../db/client.js'

/** What a command-line script gets: the environment, the database, and a catalog loader. */
export type ScriptContext = {
  env: Env
  /** Database of `DATABASE_URL` (`DATABASE_URL_TEST` when `NODE_ENV` is `test`). */
  db: Database
  /** Loads and validates the game config from `GAME_CONFIG_DIR`, as the API does at boot. */
  loadCatalog: () => Promise<GameCatalog>
}

/**
 * Whether an error is a configuration error, whose message is meant for the operator as is.
 * `EnvConfigError` comes from `env-schema.ts`, which has no side effect, so its class is imported
 * here even though `config.ts` throws it while being imported.
 */
function isConfigError(error: unknown): error is EnvConfigError | GameConfigError {
  return error instanceof GameConfigError || error instanceof EnvConfigError
}

/**
 * Runs a command-line script: builds its context, runs it, prints the lines it returns, and
 * closes the database pool. A failure is printed to standard error (the message alone for an
 * invalid environment or game config) and sets exit code 1.
 *
 * The environment and the database client are imported here, inside the error handling, so an
 * invalid environment is reported like any other failure.
 *
 * @param name Name of the script, used in the failure message.
 * @param task The script. Returns the lines to print.
 */
export function runScript(
  name: string,
  task: (context: ScriptContext) => Promise<readonly string[]>,
): void {
  void (async () => {
    let closePool: (() => Promise<void>) | undefined
    try {
      const { env } = await import('../config.js')
      const { loadApiGameConfig } = await import('../game-config.js')
      const { databaseUrl } = await import('../db/client.js')
      // Without the timeouts of the shared pool: a migration may run or wait for long.
      const pool = new Pool({ connectionString: databaseUrl })
      closePool = () => pool.end()

      const lines = await task({
        env,
        db: drizzle({ client: pool }),
        loadCatalog: async () => (await loadApiGameConfig(env.GAME_CONFIG_DIR)).catalog,
      })
      for (const line of lines) {
        process.stdout.write(`${line}\n`)
      }
    } catch (error) {
      process.stderr.write(
        `${name} failed. ${isConfigError(error) ? error.message : inspect(error)}\n`,
      )
      process.exitCode = 1
    } finally {
      await closePool?.()
    }
  })()
}
