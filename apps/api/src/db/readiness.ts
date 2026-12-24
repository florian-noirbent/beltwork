import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { NotReadyReason } from '@beltwork/contracts'
import { z } from 'zod'
import { MIGRATIONS_FOLDER } from './migrate.js'

/** `reason` is what `GET /ready` reports. Any other error is reported as `check_failed`. */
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

export type ReadinessQueryable = {
  query<Row extends object>(text: string): Promise<{ rows: Row[] }>
}

/** "relation does not exist": no migration has run. */
const UNDEFINED_TABLE = '42P01'

/** Drizzle's migrator stores `when` as `created_at`. */
const migrationJournalSchema = z.object({
  entries: z.array(z.object({ tag: z.string(), when: z.number().int() })).min(1),
})

type ExpectedMigration = { tag: string; createdAt: number }

export async function readExpectedMigration(migrationsFolder: string): Promise<ExpectedMigration> {
  const text = await readFile(join(migrationsFolder, 'meta', '_journal.json'), 'utf8')
  const { entries } = migrationJournalSchema.parse(JSON.parse(text))
  const latest = entries.reduce((last, entry) => (entry.when > last.when ? entry : last))
  return { tag: latest.tag, createdAt: latest.when }
}

/**
 * Reads the `created_at` of the latest migration applied to the database, from the table where
 * Drizzle's migrator records them (`drizzle.__drizzle_migrations`).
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
 * this code ships. The latest migration of the journal is read once, on the first check, and kept;
 * the database is queried on every check.
 *
 * A database that has a later migration than the code knows passes: during a release the migration
 * runs before the new code starts, and migrations are additive, so the old code keeps serving
 * meanwhile.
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
