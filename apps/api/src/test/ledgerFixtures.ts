import { randomUUID } from 'node:crypto'
import { db, pool } from '../db/client.js'
import { accounts, hubs } from '../db/schema.js'

/**
 * Inserts a player row, with no station and no account.
 *
 * @returns The player's id.
 */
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
 * Inserts a system account at zero, on a hub row of its own: a `hub` or `contract` account belongs
 * to a hub (`accounts_hub_account_has_hub_chk`), and a hub has one account of each kind. The hub
 * has no commodity. Tests of the ledger use it so that they do not depend on the hub config.
 *
 * @param kind Kind of the account.
 * @returns The account's id.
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
