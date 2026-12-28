import { drizzle } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'
import type { TestProject } from 'vitest/node'
import { env } from '../config.js'
import { runMigrations } from '../db/migrate.js'

declare module 'vitest' {
  export interface ProvidedContext {
    /** The database of each test worker, by `VITEST_POOL_ID - 1`. Empty without the database tests. */
    workerDatabaseUrls: string[]
  }
}

/** Never logs its arguments: the URL holds the password. */
async function withPool<T>(connectionString: string, run: (pool: Pool) => Promise<T>): Promise<T> {
  const pool = new Pool({ connectionString, max: 1 })
  try {
    return await run(pool)
  } finally {
    await pool.end()
  }
}

/**
 * Vitest global setup. Every test file truncates the tables of its database, so each worker gets a
 * database of its own: `<name of DATABASE_URL_TEST>_w1`, `_w2` and so on, dropped and created again
 * at the start of every run. The first one is migrated and the others are copies of it.
 */
export async function setup(project: TestProject): Promise<void> {
  if (process.env.RUN_DB_TESTS !== '1') {
    project.provide('workerDatabaseUrls', [])
    return
  }

  const baseName = decodeURIComponent(new URL(env.DATABASE_URL_TEST).pathname.slice(1))
  const mainName = decodeURIComponent(new URL(env.DATABASE_URL).pathname.slice(1))
  const databases = Array.from({ length: project.config.maxWorkers }, (_, index) => {
    const name = `${baseName}_w${index + 1}`
    const url = new URL(env.DATABASE_URL_TEST)
    url.pathname = `/${encodeURIComponent(name)}`
    return { name, url: url.href }
  })
  if (databases.some(({ name }) => name === mainName)) {
    throw new Error(`DATABASE_URL must not be a database of the test workers (${mainName})`)
  }

  const quote = (name: string) => `"${name.replaceAll('"', '""')}"`
  const [first, ...copies] = databases
  await withPool(env.DATABASE_URL_TEST, async (pool) => {
    for (const { name } of databases) {
      await pool.query(`DROP DATABASE IF EXISTS ${quote(name)} WITH (FORCE)`)
    }
    await pool.query(`CREATE DATABASE ${quote(first.name)}`)
    await withPool(first.url, (firstPool) => runMigrations(drizzle({ client: firstPool })))
    for (const { name } of copies) {
      await pool.query(`CREATE DATABASE ${quote(name)} TEMPLATE ${quote(first.name)}`)
    }
  })
  project.provide(
    'workerDatabaseUrls',
    databases.map(({ url }) => url),
  )
}
