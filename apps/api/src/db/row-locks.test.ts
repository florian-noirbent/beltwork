import { readdir, readFile } from 'node:fs/promises'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { beginHeldTransaction, holdStationLock, waitUntilBlockedBy } from '../test/rowLocks.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { db, pool } from './client.js'
import { lockAsteroidRow, lockMiningOperationRow, withStationLock } from './row-locks.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'
const apiSourceRoot = join(dirname(fileURLToPath(import.meta.url)), '..')

/** Locking clauses in any letter case, as SQL text or as Drizzle's `.for(...)`. */
const lockingClausePattern = /\bfor\s+(?:no\s+key\s+)?update\b|\bfor\s+(?:key\s+)?share\b|\.for\(/i

async function listSourceFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true })
  const files = await Promise.all(
    entries.map((entry) => {
      const path = join(directory, entry.name)
      return entry.isDirectory() ? listSourceFiles(path) : Promise.resolve([path])
    }),
  )
  return files.flat()
}

const PLAYER_ID = '00000000-0000-0000-0000-00000000a001'
const STATION_ID = '00000000-0000-0000-0000-00000000b001'
const OTHER_PLAYER_ID = '00000000-0000-0000-0000-00000000a002'
const OTHER_STATION_ID = '00000000-0000-0000-0000-00000000b002'

async function seedStation(playerId: string, stationId: string) {
  await pool.query(
    `insert into players (id, display_name, auth_type) values ($1, 'Locks', 'guest')`,
    [playerId],
  )
  await pool.query(`insert into stations (id, player_id, x, y) values ($1, $2, 0, 0)`, [
    stationId,
    playerId,
  ])
}

/**
 * Inserts rows that reference the station (an event, an inventory row and a journal entry) in a
 * transaction that gives up after one second of waiting for a lock.
 */
async function insertRowsReferencingStation(stationId: string, playerId: string) {
  const inserter = await beginHeldTransaction()
  try {
    await inserter.query(`set local lock_timeout = '1s'`)
    await inserter.query(
      `insert into domain_events (scope_type, scope_id, station_id, event_type, payload_json, idempotency_key, due_at)
       values ('station', $1, $1, 'tests.row-locks.v1', '{}'::jsonb, 'row-locks-fk-insert', now())`,
      [stationId],
    )
    await inserter.query(
      `insert into station_inventory (station_id, resource_key, amount) values ($1, 'water', 1)`,
      [stationId],
    )
    await inserter.query(
      `insert into player_journal_entries (player_id, station_id, event_type, importance, description, occurred_at)
       values ($1, $2, 'tests.row-locks.v1', 'info', 'Row lock test', now())`,
      [playerId, stationId],
    )
  } finally {
    await inserter.commit()
  }
}

describe('row locks', () => {
  it('are taken only in db/row-locks.ts', async () => {
    const offenders: string[] = []
    for (const file of await listSourceFiles(apiSourceRoot)) {
      const path = relative(apiSourceRoot, file).split(sep).join('/')
      const isTestCode = path.endsWith('.test.ts') || path.startsWith('test/')
      if (!path.endsWith('.ts') || isTestCode || path === 'db/row-locks.ts') {
        continue
      }
      if (lockingClausePattern.test(await readFile(file, 'utf8'))) {
        offenders.push(path)
      }
    }

    expect(offenders).toEqual([])
  })

  it.runIf(runDbTests)('withStationLock reports a station that does not exist', async () => {
    await clearTestDatabase()

    const locked = await db.transaction((tx) => withStationLock(tx, STATION_ID))

    expect(locked).toBe(false)
  })

  it.runIf(runDbTests)(
    'withStationLock makes a second transaction for the station wait for the first',
    async () => {
      await clearTestDatabase()
      await seedStation(PLAYER_ID, STATION_ID)

      const holder = await holdStationLock(STATION_ID)
      const order: string[] = []
      let second: Promise<void>
      try {
        second = db.transaction(async (tx) => {
          await withStationLock(tx, STATION_ID)
          order.push('second locked')
        })
        await waitUntilBlockedBy(holder.pid)
        order.push('first commits')
      } finally {
        await holder.commit()
      }
      await second

      expect(order).toEqual(['first commits', 'second locked'])
    },
  )

  it.runIf(runDbTests)('withStationLock on different stations does not wait', async () => {
    await clearTestDatabase()
    await seedStation(PLAYER_ID, STATION_ID)
    await seedStation(OTHER_PLAYER_ID, OTHER_STATION_ID)

    const holder = await holdStationLock(STATION_ID)
    try {
      const lockedOther = await db.transaction(async (tx) => {
        await tx.execute(sql`set local lock_timeout = '1s'`)
        return withStationLock(tx, OTHER_STATION_ID)
      })
      expect(lockedOther).toBe(true)
    } finally {
      await holder.commit()
    }
  })

  it.runIf(runDbTests)(
    'an insert whose foreign key references a locked station does not wait for the lock',
    async () => {
      await clearTestDatabase()
      await seedStation(PLAYER_ID, STATION_ID)

      const holder = await holdStationLock(STATION_ID)
      try {
        await expect(insertRowsReferencingStation(STATION_ID, PLAYER_ID)).resolves.toBeUndefined()
      } finally {
        await holder.commit()
      }

      const events = await pool.query(`select id from domain_events where station_id = $1`, [
        STATION_ID,
      ])
      expect(events.rows).toHaveLength(1)
    },
  )

  it.runIf(runDbTests)(
    'the same insert would wait for a FOR UPDATE lock, which is why the station lock is not one',
    async () => {
      await clearTestDatabase()
      await seedStation(PLAYER_ID, STATION_ID)

      const holder = await beginHeldTransaction()
      try {
        await holder.query('select id from stations where id = $1 for update', [STATION_ID])
        await expect(insertRowsReferencingStation(STATION_ID, PLAYER_ID)).rejects.toMatchObject({
          code: '55P03',
        })
      } finally {
        await holder.commit()
      }
    },
  )

  it.runIf(runDbTests)(
    'lockMiningOperationRow and lockAsteroidRow report rows that do not exist',
    async () => {
      await clearTestDatabase()
      await seedStation(PLAYER_ID, STATION_ID)
      const missingId = '00000000-0000-0000-0000-00000000c001'

      const result = await db.transaction(async (tx) => {
        await withStationLock(tx, STATION_ID)
        return {
          operation: await lockMiningOperationRow(tx, missingId, STATION_ID),
          asteroid: await lockAsteroidRow(tx, missingId),
        }
      })

      expect(result).toEqual({ operation: false, asteroid: false })
    },
  )

  it.runIf(runDbTests)('makes an update of the station row wait for the lock', async () => {
    await clearTestDatabase()
    await seedStation(PLAYER_ID, STATION_ID)

    const holder = await holdStationLock(STATION_ID)
    let updater: Promise<unknown>
    try {
      updater = pool.query(`update stations set x = 1 where id = $1`, [STATION_ID])
      await waitUntilBlockedBy(holder.pid)
    } finally {
      await holder.commit()
    }
    await updater

    const station = await pool.query<{ x: number }>(`select x from stations where id = $1`, [
      STATION_ID,
    ])
    expect(station.rows[0]?.x).toBe(1)
  })
})
