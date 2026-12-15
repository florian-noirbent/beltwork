import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { env } from '../config.js'
import { activeDatabaseUrl } from '../env-schema.js'
import { bootstrapWorld } from '../services/world-bootstrap.service.js'
import { createTestClock } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { testGameCatalog } from '../test/testGameConfig.js'
import { db } from './client.js'
import { MIGRATIONS_FOLDER, runMigrations } from './migrate.js'
import {
  assertDatabaseResetAllowed,
  describeDatabaseTarget,
  parseDatabaseTarget,
  resetDatabaseSchema,
  type DatabaseTarget,
} from './reset.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'

const local: DatabaseTarget = { host: 'localhost', port: '5433', database: 'beltwork' }
const remote: DatabaseTarget = { host: 'db.beltwork.example', port: '', database: 'beltwork' }

describe('parseDatabaseTarget', () => {
  it('reads the host, port and database, never the password', () => {
    const target = parseDatabaseTarget('postgresql://postgres:hunter2@localhost:5433/beltwork')
    expect(target).toEqual(local)
    expect(describeDatabaseTarget(target)).toBe('database "beltwork" on localhost:5433')
  })

  it('reads an IPv6 host without brackets, and a host query parameter first', () => {
    expect(parseDatabaseTarget('postgresql://u@[::1]:5432/db').host).toBe('::1')
    expect(describeDatabaseTarget(parseDatabaseTarget('postgresql://u@[::1]:5432/db'))).toBe(
      'database "db" on [::1]:5432',
    )
    expect(parseDatabaseTarget('postgresql://u@localhost/db?host=/var/run/postgresql').host).toBe(
      '/var/run/postgresql',
    )
  })

  it('refuses a value that is not a URL', () => {
    expect(() => parseDatabaseTarget('host=localhost dbname=beltwork')).toThrow(
      /cannot read the database URL/,
    )
  })
})

describe('assertDatabaseResetAllowed', () => {
  it('refuses production, even with --force', () => {
    for (const force of [false, true]) {
      expect(() =>
        assertDatabaseResetAllowed({ env: { NODE_ENV: 'production' }, target: local, force }),
      ).toThrow(/refuses to run with NODE_ENV=production/)
    }
  })

  it('allows development and test on a loopback host', () => {
    for (const host of ['localhost', '127.0.0.1', '::1', 'LOCALHOST']) {
      for (const NODE_ENV of ['development', 'test'] as const) {
        expect(() =>
          assertDatabaseResetAllowed({
            env: { NODE_ENV },
            target: { ...local, host },
            force: false,
          }),
        ).not.toThrow()
      }
    }
  })

  it('refuses another host, a Unix socket or no host without --force, naming the target', () => {
    for (const host of ['db.beltwork.example', 'postgres', '10.0.0.5', '/var/run/postgresql', '']) {
      expect(() =>
        assertDatabaseResetAllowed({
          env: { NODE_ENV: 'development' },
          target: { ...remote, host },
          force: false,
        }),
      ).toThrow(/refuses to drop database "beltwork" on .*--force/)
    }
  })

  it('allows another host with --force', () => {
    expect(() =>
      assertDatabaseResetAllowed({ env: { NODE_ENV: 'development' }, target: remote, force: true }),
    ).not.toThrow()
  })
})

describe.runIf(runDbTests)('database lifecycle', () => {
  /** Number of migrations in `drizzle/meta/_journal.json`. */
  async function migrationCount(): Promise<number> {
    const journal = JSON.parse(
      await readFile(join(MIGRATIONS_FOLDER, 'meta', '_journal.json'), 'utf8'),
    ) as { entries: unknown[] }
    return journal.entries.length
  }

  async function appliedMigrations(): Promise<number> {
    const result = await db.execute<{ count: number }>(
      sql`select count(*)::int as count from drizzle.__drizzle_migrations`,
    )
    return result.rows[0]?.count ?? 0
  }

  async function asteroidCount(): Promise<number> {
    const result = await db.execute<{ count: number }>(
      sql`select count(*)::int as count from asteroid`,
    )
    return result.rows[0]?.count ?? 0
  }

  it('leaves an already migrated database unchanged when migrating again', async () => {
    await clearTestDatabase()
    await bootstrapWorld({ db, catalog: testGameCatalog, clock: createTestClock() })
    const asteroidsBefore = await asteroidCount()

    await runMigrations(db)

    expect(await appliedMigrations()).toBe(await migrationCount())
    expect(await asteroidCount()).toBe(asteroidsBefore)
  })

  it('drops every row and leaves the schema migrated', async () => {
    await clearTestDatabase()
    await bootstrapWorld({ db, catalog: testGameCatalog, clock: createTestClock() })
    expect(await asteroidCount()).toBeGreaterThan(0)

    // The host check is covered above; the test database may be on any host.
    await resetDatabaseSchema(db, {
      env,
      target: parseDatabaseTarget(activeDatabaseUrl(env)),
      force: true,
    })

    expect(await asteroidCount()).toBe(0)
    expect(await appliedMigrations()).toBe(await migrationCount())
  })
})
