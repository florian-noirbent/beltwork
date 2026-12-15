import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import type { Database } from '../db/client.js'
import { MIGRATIONS_FOLDER } from '../db/migrate.js'

type JournalEntry = { tag: string }
type Journal = { entries: JournalEntry[] }

/**
 * Applies the migrations of `apps/api/drizzle` in order up to and including the one named `tag`,
 * and no later one, so that a test can seed rows in the schema a migration starts from. It copies
 * those migrations and a shortened journal to a temporary folder and runs Drizzle's migrator on it,
 * which records them as `runMigrations` would. `runMigrations` applies the rest afterwards.
 *
 * @param db Database to migrate, usually emptied with `dropDatabaseSchemas` first.
 * @param tag Tag of the last migration to apply, such as `0009_event_scheduler_hardening`.
 * @throws Error when no migration has that tag.
 */
export async function migrateUpTo(db: Database, tag: string): Promise<void> {
  const journal = JSON.parse(
    await readFile(join(MIGRATIONS_FOLDER, 'meta', '_journal.json'), 'utf8'),
  ) as Journal
  const last = journal.entries.findIndex((entry) => entry.tag === tag)
  if (last === -1) {
    throw new Error(`no migration has the tag ${tag}`)
  }
  const entries = journal.entries.slice(0, last + 1)

  const folder = await mkdtemp(join(tmpdir(), 'beltwork-migrations-'))
  try {
    await mkdir(join(folder, 'meta'))
    await writeFile(join(folder, 'meta', '_journal.json'), JSON.stringify({ ...journal, entries }))
    for (const entry of entries) {
      await copyFile(join(MIGRATIONS_FOLDER, `${entry.tag}.sql`), join(folder, `${entry.tag}.sql`))
    }
    await migrate(db, { migrationsFolder: folder })
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}
