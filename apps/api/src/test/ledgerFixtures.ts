import { randomUUID } from 'node:crypto'
import { db, pool } from '../db/client.js'
import { accounts, hubs } from '../db/schema.js'

/** With no station and no account. */
export async function insertPlayer(): Promise<string> {
  const result = await pool.query<{ id: string }>(
    `insert into players (display_name, auth_type) values ('Ledger', 'guest') returning id`,
  )
  const id = result.rows[0]?.id
  if (!id) {
    throw new Error('no player inserted')
  }
  return id
}

/**
 * On a hub row of its own, since a `hub` or `contract` account belongs to a hub. The hub has no
 * commodity.
 */
export async function insertSystemAccount(kind: 'hub' | 'contract'): Promise<string> {
  const hubId = `ledger_test_hub_${randomUUID()}`
  await db.insert(hubs).values({ id: hubId })
  const [row] = await db.insert(accounts).values({ kind, hubId }).returning({ id: accounts.id })
  if (!row) {
    throw new Error('no account inserted')
  }
  return row.id
}
