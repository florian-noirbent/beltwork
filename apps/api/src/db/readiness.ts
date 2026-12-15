import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { NotReadyReason } from '@beltwork/contracts'
import { z } from 'zod'
import { MIGRATIONS_FOLDER } from './migrate.js'

/**
 * The readiness check found the process not ready. `reason` is what `GET /ready` reports.
 * `GET /ready` answers any other error with `check_failed`.
 */
export class NotReadyError extends Error {
  constructor(
    readonly reason: Exclude<NotReadyReason, 'check_failed'>,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options)
    this.name = 'NotReadyError'
  }
}

/** What the readiness check needs from the database: one query. */
export type ReadinessQueryable = {
  query<Row extends object>(text: string): Promise<{ rows: Row[] }>
}

/** SQLSTATE of "relation does not exist": no migration has run, so the table is missing. */
const UNDEFINED_TABLE = '42P01'

/**
 * The part of Drizzle's migration journal (`drizzle/meta/_journal.json`) the check reads: each
 * migration's tag and its `when`, which Drizzle's migrator stores as `created_at` once the
 * migration is applied.
 */
const migrationJournalSchema = z.object({
  entries: z.array(z.object({ tag: z.string(), when: z.number().int() })).min(1),
})

/** The latest migration the code ships. */
export type ExpectedMigration = { tag: string; createdAt: number }

/**
 * Reads the latest migration of the journal of a migrations folder.
 *
 * @param migrationsFolder Folder of the migrations (`MIGRATIONS_FOLDER`).
 * @returns Its tag and the `created_at` Drizzle records for it.
 */
export async function readExpectedMigration(migrationsFolder: string): Promise<ExpectedMigration> {
  const text = await readFile(join(migrationsFolder, 'meta', '_journal.json'), 'utf8')
  const { entries } = migrationJournalSchema.parse(JSON.parse(text))
  const latest = entries.reduce((last, entry) => (entry.when > last.when ? entry : last))
  return { tag: latest.tag, createdAt: latest.when }
}

/**
 * Reads the `created_at` of the latest migration applied to the database, from the table where
 * Drizzle's migrator records them (`drizzle.__drizzle_migrations`).
 *
 * @returns It, or `null` when no migration was ever applied.
 */
async function readAppliedMigrationCreatedAt(db: ReadinessQueryable): Promise<number | null> {
  try {
    // `created_at` is a bigint, which `pg` returns as text.
    const { rows } = await db.query<{ created_at: string | null }>(
      'select max(created_at)::text as created_at from drizzle.__drizzle_migrations',
    )
    const createdAt = rows[0]?.created_at
    return createdAt === null || createdAt === undefined ? null : Number(createdAt)
  } catch (error) {
    if ((error as { code?: unknown }).code === UNDEFINED_TABLE) {
      return null
    }
    throw error
  }
}

/**
 * Creates the readiness check of `GET /ready`: the database answers, and it has every migration
 * this code ships. The latest migration of the journal is read once, on the first check, and
 * kept; the database is queried on every check.
 *
 * A database that has a later migration than the code knows passes: during a release the
 * migration runs before the new code starts, and migrations are additive, so the old code keeps
 * serving meanwhile.
 *
 * @param db Database to check (the pool).
 * @param migrationsFolder Folder of the migrations. Defaults to the one `db:migrate` applies.
 * @returns A check that resolves when ready, and otherwise throws `NotReadyError` with
 *   `database_unreachable` or `migrations_pending`, or another error when the journal cannot be
 *   read.
 */
export function createDatabaseReadinessCheck(
  db: ReadinessQueryable,
  migrationsFolder: string = MIGRATIONS_FOLDER,
): () => Promise<void> {
  let expected: Promise<ExpectedMigration> | null = null

  return async () => {
    expected ??= readExpectedMigration(migrationsFolder).catch((error: unknown) => {
      expected = null
      throw error
    })
    const { tag, createdAt } = await expected

    let applied: number | null
    try {
      applied = await readAppliedMigrationCreatedAt(db)
    } catch (error) {
      throw new NotReadyError('database_unreachable', 'the database did not answer', {
        cause: error,
      })
    }

    if (applied === null || applied < createdAt) {
      throw new NotReadyError(
        'migrations_pending',
        `the database lacks migration ${tag}: run the migrations (npm run db:migrate)`,
      )
    }
  }
}
