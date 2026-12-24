import { beforeEach } from 'vitest'
import { env } from '../config.js'
import { db, pool } from '../db/client.js'
import { ensureSystemAccounts } from '../services/system-accounts.service.js'

const testTables = [
  'chat_messages',
  'chat_standings',
  'idempotency_keys',
  'contract_contributions',
  'contracts',
  'contract_weeks',
  'player_connection_days',
  'ledger_entries',
  'accounts',
  'trade_trip_lines',
  'trade_trips',
  'hub_trades',
  'hub_commodities',
  'hubs',
  'player_identities',
  'sessions',
  'player_journal_entries',
  'domain_events',
  'factory_jobs',
  'mining_operations',
  'scanned_asteroids',
  'asteroid',
  'station_net_worth',
  'station_inventory',
  'station_buildings',
  'stations',
  'players',
]

function assertUsingTestDatabase() {
  if (env.NODE_ENV !== 'test') {
    throw new Error('Test database helpers require NODE_ENV=test')
  }

  if (env.DATABASE_URL_TEST === env.DATABASE_URL) {
    throw new Error('DATABASE_URL_TEST must be different from DATABASE_URL')
  }
}

/**
 * Empties every table of the test database, then creates the system accounts as the world
 * bootstrap does (`ensureSystemAccounts`), so that a test can create players, whose starting grant
 * the treasury pays. The asteroid belt and the hubs are left empty.
 */
export async function clearTestDatabase() {
  assertUsingTestDatabase()
  const joinedTables = testTables.map((table) => `"${table}"`).join(', ')
  await pool.query(`TRUNCATE TABLE ${joinedTables} RESTART IDENTITY CASCADE`)
  await ensureSystemAccounts({ db })
}

export function useIsolatedTestDatabase() {
  beforeEach(async () => {
    await clearTestDatabase()
  })
}
