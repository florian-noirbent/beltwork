import { sql } from 'drizzle-orm'
import type { Env } from '../env-schema.js'
import type { Database } from './client.js'
import { runMigrations } from './migrate.js'

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '::1'])

export type DatabaseTarget = {
  /** Without IPv6 brackets. Empty when the string names no host. */
  host: string
  /** Empty when the string relies on the default (5432). */
  port: string
  /** Empty when the string names none. */
  database: string
}

/** A `host` query parameter wins, as in `pg`. */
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

/** `database "beltwork" on localhost:5433` */
export function describeDatabaseTarget(target: DatabaseTarget): string {
  const host = target.host.includes(':') ? `[${target.host}]` : target.host
  const address = `${host || '(no host)'}${target.port ? `:${target.port}` : ''}`
  return `database "${target.database}" on ${address}`
}

type DatabaseResetGuard = {
  env: Pick<Env, 'NODE_ENV'>
  target: DatabaseTarget
  /** Allows a host that is not a loopback host. */
  force: boolean
}

/**
 * Refuses a reset that could hit a database worth keeping: always with `NODE_ENV=production`, and
 * for a host other than a loopback one unless `force` is set.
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
 * Drops everything and applies all migrations again. The caller runs the world bootstrap to make
 * the database playable.
 */
export async function resetDatabaseSchema(db: Database, guard: DatabaseResetGuard): Promise<void> {
  assertDatabaseResetAllowed(guard)
  await dropDatabaseSchemas(db)
  await runMigrations(db)
}

/** It checks nothing: `resetDatabaseSchema` guards it for the operator. */
export async function dropDatabaseSchemas(db: Database): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(sql`drop schema if exists drizzle cascade`)
    await tx.execute(sql`drop schema if exists analytics cascade`)
    await tx.execute(sql`drop schema if exists public cascade`)
    await tx.execute(sql`create schema public`)
  })
}
