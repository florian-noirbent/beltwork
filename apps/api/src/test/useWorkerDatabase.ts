import { inject } from 'vitest'

/**
 * Vitest setup file: points this worker at its own database (`workerDatabases.ts`). It runs before
 * the test file imports `config.ts`, which reads the variable once, so it must not import it. The
 * processes that a test starts inherit the variable.
 */
const url = inject('workerDatabaseUrls')[Number(process.env.VITEST_POOL_ID) - 1]
if (url !== undefined) {
  process.env.DATABASE_URL_TEST = url
} else if (process.env.RUN_DB_TESTS === '1') {
  throw new Error(`test worker ${process.env.VITEST_POOL_ID} has no database`)
}
