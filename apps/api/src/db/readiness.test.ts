import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Pool } from 'pg'
import { afterEach, describe, expect, it } from 'vitest'
import { pool } from './client.js'
import { MIGRATIONS_FOLDER } from './migrate.js'
import {
  createDatabaseReadinessCheck,
  NotReadyError,
  readExpectedMigration,
  type ReadinessQueryable,
} from './readiness.js'

const temporaryFolders: string[] = []

afterEach(async () => {
  await Promise.all(
    temporaryFolders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })),
  )
})

/**
 * Writes a migrations folder whose journal lists migrations created at `whens`.
 *
 * @returns The folder.
 */
async function migrationsFolderWith(whens: number[]): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), 'beltwork-readiness-'))
  temporaryFolders.push(folder)
  await mkdir(join(folder, 'meta'))
  const entries = whens.map((when, idx) => ({
    idx,
    version: '7',
    when,
    tag: `000${idx}_m`,
    breakpoints: true,
  }))
  await writeFile(join(folder, 'meta', '_journal.json'), JSON.stringify({ entries }))
  return folder
}

/** A database whose latest applied migration was created at `createdAt` (`null`: none). */
function databaseAt(createdAt: number | null): ReadinessQueryable & { queries: number } {
  const database = {
    queries: 0,
    query<Row extends object>() {
      database.queries += 1
      return Promise.resolve({
        rows: [{ created_at: createdAt === null ? null : String(createdAt) } as Row],
      })
    },
  }
  return database
}

/** The readiness failure of a check, or `undefined` when it passes. */
async function failureOf(check: () => Promise<void>): Promise<unknown> {
  try {
    await check()
    return undefined
  } catch (error) {
    return error
  }
}

describe('readExpectedMigration', () => {
  it('reads the latest migration of the journal', async () => {
    const folder = await migrationsFolderWith([100, 300, 200])

    await expect(readExpectedMigration(folder)).resolves.toEqual({
      tag: '0001_m',
      createdAt: 300,
    })
  })

  it('reads the repository journal', async () => {
    const expected = await readExpectedMigration(MIGRATIONS_FOLDER)
    expect(expected.tag).toMatch(/^\d{4}_/)
  })
})

describe('createDatabaseReadinessCheck', () => {
  it('passes when the database has the latest migration of the journal, or a later one', async () => {
    const folder = await migrationsFolderWith([100, 200])

    await expect(createDatabaseReadinessCheck(databaseAt(200), folder)()).resolves.toBeUndefined()
    await expect(createDatabaseReadinessCheck(databaseAt(250), folder)()).resolves.toBeUndefined()
  })

  it('fails with migrations_pending when the database lacks a migration', async () => {
    const folder = await migrationsFolderWith([100, 200])

    for (const applied of [100, null]) {
      const failure = await failureOf(createDatabaseReadinessCheck(databaseAt(applied), folder))
      expect(failure).toBeInstanceOf(NotReadyError)
      expect(failure).toMatchObject({ reason: 'migrations_pending' })
      expect((failure as Error).message).toContain('0001_m')
    }
  })

  it('fails with migrations_pending when the migrations table does not exist', async () => {
    const folder = await migrationsFolderWith([100])
    const fresh: ReadinessQueryable = {
      query: () =>
        Promise.reject(Object.assign(new Error('relation does not exist'), { code: '42P01' })),
    }

    await expect(failureOf(createDatabaseReadinessCheck(fresh, folder))).resolves.toMatchObject({
      reason: 'migrations_pending',
    })
  })

  it('fails with database_unreachable when the query fails', async () => {
    const folder = await migrationsFolderWith([100])
    const cause = Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })
    const down: ReadinessQueryable = { query: () => Promise.reject(cause) }

    const failure = await failureOf(createDatabaseReadinessCheck(down, folder))

    expect(failure).toBeInstanceOf(NotReadyError)
    expect(failure).toMatchObject({ reason: 'database_unreachable', cause })
  })

  it('reads the journal once, and the database on every check', async () => {
    const folder = await migrationsFolderWith([100])
    const database = databaseAt(100)
    const check = createDatabaseReadinessCheck(database, folder)

    await check()
    await rm(join(folder, 'meta'), { recursive: true })
    await check()

    expect(database.queries).toBe(2)
  })

  it('throws an error other than NotReadyError when the journal cannot be read, then retries', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'beltwork-readiness-'))
    temporaryFolders.push(folder)
    const check = createDatabaseReadinessCheck(databaseAt(100), folder)

    const failure = await failureOf(check)
    expect(failure).toBeInstanceOf(Error)
    expect(failure).not.toBeInstanceOf(NotReadyError)

    await mkdir(join(folder, 'meta'))
    await writeFile(
      join(folder, 'meta', '_journal.json'),
      JSON.stringify({ entries: [{ idx: 0, when: 100, tag: '0000_m' }] }),
    )
    await expect(check()).resolves.toBeUndefined()
  })

  describe.runIf(process.env.RUN_DB_TESTS === '1')('against PostgreSQL', () => {
    it('passes on the migrated test database', async () => {
      await expect(createDatabaseReadinessCheck(pool)()).resolves.toBeUndefined()
    })

    it('fails with migrations_pending when the code ships a migration the database lacks', async () => {
      const { createdAt } = await readExpectedMigration(MIGRATIONS_FOLDER)
      const folder = await migrationsFolderWith([createdAt, createdAt + 1])

      await expect(failureOf(createDatabaseReadinessCheck(pool, folder))).resolves.toMatchObject({
        reason: 'migrations_pending',
      })
    })

    it('fails with database_unreachable when PostgreSQL does not answer', async () => {
      // Port 1 is reserved and closed, so the connection is refused at once.
      const unreachable = new Pool({
        connectionString: 'postgresql://postgres:postgres@127.0.0.1:1/beltwork',
        connectionTimeoutMillis: 2_000,
      })
      try {
        await expect(failureOf(createDatabaseReadinessCheck(unreachable))).resolves.toMatchObject({
          reason: 'database_unreachable',
        })
      } finally {
        await unreachable.end()
      }
    })
  })
})
