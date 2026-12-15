import { db, pool } from '../db/client.js'
import { accounts } from '../db/schema.js'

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
 * Inserts a system account at zero. Nothing creates hub or contract accounts before roadmap items
 * `P6-12` and `P6-16`, so tests make their own.
 *
 * @param kind Kind of the account.
 * @returns The account's id.
 */
export async function insertSystemAccount(kind: 'hub' | 'contract'): Promise<string> {
  const [row] = await db.insert(accounts).values({ kind }).returning({ id: accounts.id })
  if (!row) {
    throw new Error('no account inserted')
  }
  return row.id
}
