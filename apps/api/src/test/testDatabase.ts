import { beforeEach } from 'vitest'
import { env } from '../config.js'
import { db, pool } from '../db/client.js'
import { ensureSystemAccounts } from '../services/system-accounts.service.js'

const testTables = [
  'analytics_deleted_purchases',
  'analytics_trades',
  'analytics_player_milestones',
  'analytics_milestones',
  'analytics_player_days',
  'analytics_sessions',
  'analytics_players',
  'vip_subscriptions',
  'purchases',
  'shop_offers',
  'daily_gifts',
  'chat_reports',
  'chat_blocks',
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
  'help_requests',
  'hub_trades',
  'hub_commodities',
  'hubs',
  'player_identities',
  'password_reset_tokens',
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
 * Then creates the system accounts, whose treasury pays the starting grant. The asteroid belt and
 * the hubs are left empty.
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
