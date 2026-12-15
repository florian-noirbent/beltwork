import { sql } from 'drizzle-orm'
import type { Env } from '../env-schema.js'
import type { Database } from './client.js'
import { runMigrations } from './migrate.js'

/** Host names that reach a PostgreSQL server on this machine. */
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '::1'])

/** Where a connection string points, as shown before a reset. It never holds the password. */
export type DatabaseTarget = {
  /** Host name or address, without IPv6 brackets. Empty when the string names no host. */
  host: string
  /** Port, empty when the string relies on the default (5432). */
  port: string
  /** Database name, empty when the string names none. */
  database: string
}

/**
 * Reads the host, port and database of a PostgreSQL connection string
 * (`postgresql://user:password@host:port/database`). A `host` query parameter, which `pg` prefers
 * to the host of the URL, wins.
 *
 * @param connectionString Value of `DATABASE_URL` or `DATABASE_URL_TEST`.
 * @returns The target.
 * @throws Error when the string is not a URL.
 */
export function parseDatabaseTarget(connectionString: string): DatabaseTarget {
  let url: URL
  try {
    url = new URL(connectionString)
  } catch {
    throw new Error('db:reset cannot read the database URL, so it cannot check where it points.')
  }
  const host = url.searchParams.get('host') ?? url.hostname.replace(/^\[(.*)\]$/, '$1')
  return {
    host,
    port: url.port,
    database: decodeURIComponent(url.pathname.replace(/^\//, '')),
  }
}

/**
 * Describes a target for the operator, such as `database "beltwork" on localhost:5433`.
 *
 * @param target Parsed target.
 * @returns The description.
 */
export function describeDatabaseTarget(target: DatabaseTarget): string {
  const host = target.host.includes(':') ? `[${target.host}]` : target.host
  const address = `${host || '(no host)'}${target.port ? `:${target.port}` : ''}`
  return `database "${target.database}" on ${address}`
}

/** Options of `assertDatabaseResetAllowed`. */
export type DatabaseResetGuard = {
  env: Pick<Env, 'NODE_ENV'>
  /** Database that would be dropped. */
  target: DatabaseTarget
  /** `--force` was given: reset a database that is not on a loopback host. */
  force: boolean
}

/**
 * Refuses a database reset that could hit a database worth keeping. Until the first public
 * deployment, development and test databases may be wiped (roadmap section 3.8); a production
 * database never is.
 *
 * - `NODE_ENV=production` is always refused, `--force` or not.
 * - A host other than `localhost`, `127.0.0.1` or `::1` (a remote server, a Unix socket, or no
 *   host at all) is refused unless `force` is set.
 *
 * @param guard Environment, target and `--force`.
 * @throws Error naming the refused target.
 */
export function assertDatabaseResetAllowed({ env, target, force }: DatabaseResetGuard): void {
  if (env.NODE_ENV === 'production') {
    throw new Error('db:reset refuses to run with NODE_ENV=production.')
  }
  if (!force && !LOOPBACK_HOSTS.has(target.host.toLowerCase())) {
    throw new Error(
      `db:reset refuses to drop ${describeDatabaseTarget(target)}: the host is not localhost, ` +
        '127.0.0.1 or ::1. Run `npm run db:reset -- --force` if this database may be wiped.',
    )
  }
}

/**
 * Drops every table, type and recorded migration (the `public` and `drizzle` schemas), then
 * applies all migrations again. The database is then empty and migrated; the caller runs the
 * world bootstrap to make it playable.
 *
 * @param db Database to reset. Every row in it is lost.
 * @param guard Checked with `assertDatabaseResetAllowed` before anything is dropped; `target` must
 *   describe `db`.
 * @returns Resolves when the schema is recreated and migrated.
 */
export async function resetDatabaseSchema(db: Database, guard: DatabaseResetGuard): Promise<void> {
  assertDatabaseResetAllowed(guard)
  await dropDatabaseSchemas(db)
  await runMigrations(db)
}

/**
 * Drops every table, type and recorded migration (the `public` and `drizzle` schemas) and creates
 * an empty `public` schema, in one transaction. It checks nothing: `resetDatabaseSchema` guards it
 * for the operator, and the migration tests call it on the test database only.
 *
 * @param db Database to empty. Every row in it is lost.
 * @returns Resolves when the database holds an empty `public` schema and no recorded migration.
 */
export async function dropDatabaseSchemas(db: Database): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(sql`drop schema if exists drizzle cascade`)
    await tx.execute(sql`drop schema if exists public cascade`)
    await tx.execute(sql`create schema public`)
  })
}
