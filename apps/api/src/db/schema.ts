import type {
  AccountKind,
  BuildingStatus,
  FactoryBlockedReason,
  FactoryJobStatus,
  LedgerEntryKind,
  StationConditionKind,
  TradeSide,
  TradeTripPhase,
  TripLineSide,
} from '@beltwork/domain'
import type { BotCharacter } from '@beltwork/bots'
import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  check,
  date,
  doublePrecision,
  foreignKey,
  index,
  integer,
  json,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'

/**
 * Authentication mode enum used by player records.
 */
export const authTypeEnum = pgEnum('auth_type', ['guest', 'local', 'google'])
export const journalImportanceEnum = pgEnum('journal_importance', ['info', 'important', 'warning'])

/**
 * What a domain event applies to, and so which lock the event processor takes before it claims the
 * row (ADR-0003, section 5). A `station` event belongs to one station; a `world` event belongs to
 * none.
 */
export const domainEventScopeTypeEnum = pgEnum('domain_event_scope_type', ['station', 'world'])

/**
 * Kind of a ledger account (ADR-0008, section 2): the values of `ACCOUNT_KINDS` of
 * `@beltwork/domain`, in its order. They are written out because Drizzle Kit loads this file
 * without the workspace packages; `ledger.test.ts` checks that the lists are equal.
 */
export const accountKindEnum = pgEnum('account_kind', [
  'wallet',
  'transit',
  'hub',
  'contract',
  'treasury',
] as const satisfies readonly AccountKind[])

/**
 * Kind of a ledger entry (ADR-0008, section 4): the values of `LEDGER_ENTRY_KINDS` of
 * `@beltwork/domain`, written out like `account_kind`. Its tag (faucet, sink or transfer) is a
 * constant of the domain and is not stored.
 */
export const ledgerEntryKindEnum = pgEnum('ledger_entry_kind', [
  'starting_grant',
  'hub_sale',
  'contract_reward',
  'hub_purchase',
  'commission',
  'transit_release',
] as const satisfies readonly LedgerEntryKind[])

/**
 * Kind of a `hub_trades` row: a player's `sale` to the hub or `purchase` from it (the `TradeSide` of
 * `@beltwork/domain`, seen from the player), or a `retune`, a change of the commodity's parameters
 * by the world bootstrap (ADR-0009, section 4).
 */
export const hubTradeKindEnum = pgEnum('hub_trade_kind', [
  'sale',
  'purchase',
  'retune',
] as const satisfies readonly (TradeSide | 'retune')[])

/**
 * Where a trade trip is (ADR-0009, section 5): the values of `TRADE_TRIP_PHASES` of
 * `@beltwork/domain`, in its order, written out like `account_kind`;
 * `station.repository.trips.test.ts` checks that the lists are equal.
 */
export const tradeTripPhaseEnum = pgEnum('trade_trip_phase', [
  'outbound',
  'returning',
  'completed',
] as const satisfies readonly TradeTripPhase[])

/**
 * Side of a trip line, seen from the player: the values of `TRIP_LINE_SIDES` of
 * `@beltwork/domain`, in its order. `sale` and `purchase` are the lines of a trip to a hub,
 * `deliver` those of a trip to the cycler (ADR-0011, section 7); migration `0023_delivery_trips`
 * added `deliver`. `station.repository.trips.test.ts` checks that the lists are equal.
 */
export const tradeSideEnum = pgEnum('trade_side', [
  'sale',
  'purchase',
  'deliver',
] as const satisfies readonly TripLineSide[])

/**
 * What a station building is doing: the values of `BUILDING_STATUSES` of `@beltwork/domain`, in
 * its order, written out like `account_kind`; `station.repository.test.ts` checks that the lists
 * are equal.
 */
export const buildingStatusEnum = pgEnum('building_status', [
  'constructing',
  'idle',
  'upgrading',
] as const satisfies readonly BuildingStatus[])

/** Whether a bot still plays (`active`) or has stopped connecting for good (`retired`). */
export const botStatusEnum = pgEnum('bot_status', ['active', 'retired'])

/** How a play session of a bot stands: `running` until it ends in one of the other ways. */
export const botSessionStatusEnum = pgEnum('bot_session_status', [
  'running',
  'completed',
  'interrupted',
  'failed',
])

/**
 * Player accounts and profile credentials.
 */
export const players = pgTable(
  'players',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    displayName: text('display_name').notNull(),
    email: text('email'),
    passwordHash: text('password_hash'),
    authType: authTypeEnum('auth_type').default('guest').notNull(),
    /**
     * The player's last connection (ADR-0011, section 5): the injected clock's time of an
     * authenticated request, written by the authentication step at most once per
     * `LAST_SEEN_THROTTLE_SECONDS` unless the UTC day changed, and never moved back. `null` until
     * the first authenticated request after roadmap item `P6-16`.
     */
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
    /**
     * Start of the absence whose "While you were away" summary the player has not seen yet
     * (roadmap item `P8-02`): the `last_seen_at` that a connection found older than
     * `AWAY_SUMMARY_MIN_ABSENCE_SECONDS`. The authentication step sets it, and keeps the earlier
     * value when a summary is already waiting; acknowledging the summary sets it back to `null`.
     */
    awaySince: timestamp('away_since', { withTimezone: true }),
    /**
     * The commander portrait the player picked on the account page, from 1 to
     * `COMMANDER_PORTRAIT_COUNT`. `null` until they pick one: the profile then shows the portrait
     * that a hash of the player id gives (`defaultCommanderPortrait`), so every player, a bot
     * included, has one from the start.
     */
    portrait: smallint('portrait'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('players_email_unique_idx')
      .on(table.email)
      .where(sql`${table.email} is not null`),
    check(
      'players_portrait_range_chk',
      sql`${table.portrait} is null or ${table.portrait} between 1 and 16`,
    ),
  ],
)

/**
 * Player-owned station root entity and coordinates.
 */
export const stations = pgTable(
  'stations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    playerId: uuid('player_id')
      .references(() => players.id, { onDelete: 'cascade' })
      .notNull(),
    x: integer('x').notNull(),
    y: integer('y').notNull(),
    spawnedAt: timestamp('spawned_at', { withTimezone: true }).defaultNow().notNull(),
    lastSimulatedAt: timestamp('last_simulated_at', { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('stations_player_id_unique_idx').on(table.playerId),
    index('stations_x_y_idx').on(table.x, table.y),
  ],
)

/**
 * Constructed buildings attached to a station.
 */
export const stationBuildings = pgTable(
  'station_buildings',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    stationId: uuid('station_id')
      .references(() => stations.id, { onDelete: 'cascade' })
      .notNull(),
    slotIndex: integer('slot_index').notNull(),
    buildingType: text('building_type').notNull(),
    /** Built level: 0 while the building is under construction, at least 1 once it is built. */
    level: integer('level').default(1).notNull(),
    status: buildingStatusEnum('status').default('idle').notNull(),
    /** Instant the running construction or upgrade was ordered, `null` while `idle`. */
    upgradeStartedAt: timestamp('upgrade_started_at', { withTimezone: true }),
    /** Instant the running construction or upgrade reaches the next level, `null` while `idle`. */
    finishAt: timestamp('finish_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('station_buildings_station_slot_unique_idx').on(table.stationId, table.slotIndex),
    uniqueIndex('station_buildings_station_type_unique_idx').on(
      table.stationId,
      table.buildingType,
    ),
    check(
      'station_buildings_slot_index_range_chk',
      sql`${table.slotIndex} >= 1 and ${table.slotIndex} <= 10`,
    ),
    check(
      'station_buildings_level_status_chk',
      sql`${table.level} >= 0 and (${table.level} = 0) = (${table.status} = 'constructing')`,
    ),
    check(
      'station_buildings_timer_status_chk',
      sql`(${table.status} = 'idle' and ${table.upgradeStartedAt} is null and ${table.finishAt} is null) or (${table.status} <> 'idle' and ${table.upgradeStartedAt} is not null and ${table.finishAt} is not null and ${table.finishAt} > ${table.upgradeStartedAt})`,
    ),
  ],
)

/**
 * Largest amount an inventory row may hold: `Number.MAX_SAFE_INTEGER`, so that the API reads every
 * `bigint` amount as an exact JavaScript number (ADR-0004).
 */
export const MAX_INVENTORY_AMOUNT = Number.MAX_SAFE_INTEGER

/**
 * Material inventory balances stored per station, in whole units (D3, ADR-0004).
 */
export const stationInventory = pgTable(
  'station_inventory',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    stationId: uuid('station_id')
      .references(() => stations.id, { onDelete: 'cascade' })
      .notNull(),
    resourceKey: text('resource_key').notNull(),
    amount: bigint('amount', { mode: 'number' }).default(0).notNull(),
    /**
     * Part of a unit that has already left `amount` and is not consumed yet, in millionths of a
     * unit, from 0 to 999 999 (ADR-0007, section 6). The station repository writes it with the
     * amount of a resource that the station burns, such as water.
     */
    consumptionRemainder: integer('consumption_remainder').default(0).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('station_inventory_station_resource_unique_idx').on(
      table.stationId,
      table.resourceKey,
    ),
    check('station_inventory_amount_non_negative_chk', sql`${table.amount} >= 0`),
    check(
      'station_inventory_amount_safe_integer_chk',
      sql`${table.amount} <= ${sql.raw(String(MAX_INVENTORY_AMOUNT))}`,
    ),
    check(
      'station_inventory_consumption_remainder_range_chk',
      sql`${table.consumptionRemainder} >= 0 and ${table.consumptionRemainder} < 1000000`,
    ),
  ],
)

/**
 * Persistent asteroid entities available for mining.
 */
export const asteroid = pgTable(
  'asteroid',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    templateId: text('template_id').notNull(),
    x: integer('x').notNull(),
    y: integer('y').notNull(),
    remainingUnits: integer('remaining_units').notNull(),
    seed: text('seed').notNull(),
    spawnedAt: timestamp('spawned_at', { withTimezone: true }).defaultNow().notNull(),
    isDepleted: boolean('is_depleted').default(false).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('asteroid_depleted_template_idx').on(table.isDepleted, table.templateId),
    index('asteroid_x_y_idx').on(table.x, table.y),
    check('asteroid_remaining_units_non_negative_chk', sql`${table.remainingUnits} >= 0`),
  ],
)

/**
 * Per-player scanned asteroid snapshots used for fog-of-war map details.
 */
export const scannedAsteroids = pgTable(
  'scanned_asteroids',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    playerId: uuid('player_id')
      .references(() => players.id, { onDelete: 'cascade' })
      .notNull(),
    asteroidId: uuid('asteroid_id')
      .references(() => asteroid.id, { onDelete: 'cascade' })
      .notNull(),
    remainingUnits: integer('remaining_units').notNull(),
    scannedAt: timestamp('scanned_at', { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('scanned_asteroids_player_asteroid_unique_idx').on(
      table.playerId,
      table.asteroidId,
    ),
    index('scanned_asteroids_player_id_idx').on(table.playerId),
    index('scanned_asteroids_asteroid_id_idx').on(table.asteroidId),
    check('scanned_asteroids_remaining_units_non_negative_chk', sql`${table.remainingUnits} >= 0`),
  ],
)

/**
 * Active or completed mining operations from stations to asteroids.
 */
export const miningOperations = pgTable(
  'mining_operations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    stationId: uuid('station_id')
      .references(() => stations.id, { onDelete: 'cascade' })
      .notNull(),
    asteroidId: uuid('asteroid_id')
      .references(() => asteroid.id)
      .notNull(),
    status: text('status').default('flying_to_destination').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).defaultNow().notNull(),
    phaseStartedAt: timestamp('phase_started_at', { withTimezone: true }).defaultNow().notNull(),
    phaseFinishAt: timestamp('phase_finish_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    dueAt: timestamp('due_at', { withTimezone: true }),
    cargoCapacity: integer('cargo_capacity').default(0).notNull(),
    travelMs: integer('travel_ms').default(0).notNull(),
    miningRateUnitsPerMin: doublePrecision('mining_rate_units_per_min').notNull(),
    quantity: integer('quantity').default(0).notNull(),
    quantityTarget: integer('quantity_target').default(0).notNull(),
    estimatedAsteroidRemainingUnits: integer('estimated_asteroid_remaining_units'),
    asteroidRemainingUnitsAtLaunch: integer('asteroid_remaining_units_at_launch'),
    returnReason: text('return_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('mining_operations_station_completed_idx').on(table.stationId, table.completedAt),
    index('mining_operations_completed_at_idx').on(table.completedAt),
    index('mining_operations_due_at_idx').on(table.dueAt),
    index('mining_operations_status_completed_idx').on(table.status, table.completedAt),
    index('mining_operations_active_asteroid_idx')
      .on(table.asteroidId)
      .where(sql`${table.completedAt} is null`),
    check('mining_operations_cargo_capacity_non_negative_chk', sql`${table.cargoCapacity} >= 0`),
    check('mining_operations_travel_ms_non_negative_chk', sql`${table.travelMs} >= 0`),
    check(
      'mining_operations_mining_rate_positive_chk',
      sql`${table.miningRateUnitsPerMin} > 0 and ${table.miningRateUnitsPerMin} < 'Infinity'::double precision`,
    ),
    check('mining_operations_quantity_non_negative_chk', sql`${table.quantity} >= 0`),
    check('mining_operations_quantity_target_non_negative_chk', sql`${table.quantityTarget} >= 0`),
    check(
      'mining_operations_quantity_le_target_chk',
      sql`${table.quantity} <= ${table.quantityTarget}`,
    ),
    check(
      'mining_operations_return_reason_chk',
      sql`${table.returnReason} is null or (${table.status} = 'returning' and ${table.returnReason} in ('cargo_full', 'asteroid_depleted', 'destination_occupied', 'destination_depleted'))`,
    ),
  ],
)

/**
 * Status of a stored factory job (ADR-0006, section 5): the `FactoryJobStatus` values of
 * `@beltwork/domain` without `pending`, which lives only inside one instant of the simulation and
 * is never stored. Written out like `account_kind`; `station.repository.test.ts` checks the list.
 */
export const factoryJobStatusEnum = pgEnum('factory_job_status', [
  'running',
  'blocked',
  'completed',
] as const satisfies readonly Exclude<FactoryJobStatus, 'pending'>[])

/**
 * Why a factory job cannot start its next cycle (ADR-0006, section 5): the values of
 * `FACTORY_BLOCKED_REASONS` of `@beltwork/domain`, in its order, written out like `account_kind`.
 */
export const factoryBlockedReasonEnum = pgEnum('factory_blocked_reason', [
  'storage_full',
  'missing_inputs',
] as const satisfies readonly FactoryBlockedReason[])

/**
 * The factory job of a station building (ADR-0006): at most one per building. The station
 * repository stores the `job` of each building of the station aggregate here.
 */
export const factoryJobs = pgTable(
  'factory_jobs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    stationId: uuid('station_id')
      .references(() => stations.id, { onDelete: 'cascade' })
      .notNull(),
    factoryBuildingId: uuid('factory_building_id')
      .references(() => stationBuildings.id, { onDelete: 'cascade' })
      .notNull(),
    blueprintKey: text('blueprint_key').notNull(),
    status: factoryJobStatusEnum('status').notNull(),
    blockedReason: factoryBlockedReasonEnum('blocked_reason'),
    cycleStartedAt: timestamp('cycle_started_at', { withTimezone: true }),
    cycleDurationMs: integer('cycle_duration_ms'),
    cycleOutputPermille: integer('cycle_output_permille'),
    cyclesCompleted: integer('cycles_completed').default(0).notNull(),
    targetCycles: integer('target_cycles'),
    /**
     * The remainder of each output line in thousandths of a unit (ADR-0006, section 3): a JSON
     * object from resource key to a whole number from 0 to 999, the `outputRemainders` of the
     * domain. A line without a key has a remainder of 0.
     */
    outputRemainder: jsonb('output_remainder')
      .$type<Record<string, number>>()
      .default({})
      .notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('factory_jobs_building_unique_idx').on(table.factoryBuildingId),
    index('factory_jobs_station_id_idx').on(table.stationId),
    check('factory_jobs_cycles_completed_non_negative_chk', sql`${table.cyclesCompleted} >= 0`),
    check(
      'factory_jobs_target_cycles_valid_chk',
      sql`${table.targetCycles} is null or ${table.targetCycles} > 0`,
    ),
    check(
      'factory_jobs_cycle_chk',
      sql`(${table.status} = 'running') = (${table.cycleStartedAt} is not null)
        and (${table.status} = 'running') = (${table.cycleDurationMs} is not null)
        and (${table.status} = 'running') = (${table.cycleOutputPermille} is not null)
        and (${table.cycleDurationMs} is null or ${table.cycleDurationMs} > 0)
        and (${table.cycleOutputPermille} is null or ${table.cycleOutputPermille} >= 0)`,
    ),
    check(
      'factory_jobs_blocked_reason_chk',
      sql`(${table.status} = 'blocked') = (${table.blockedReason} is not null)`,
    ),
    check(
      'factory_jobs_target_chk',
      sql`case ${table.status}
        when 'completed' then ${table.targetCycles} is not null
          and ${table.cyclesCompleted} = ${table.targetCycles}
        else ${table.targetCycles} is null or ${table.cyclesCompleted} < ${table.targetCycles}
      end`,
    ),
    check(
      'factory_jobs_output_remainder_chk',
      sql`jsonb_typeof(${table.outputRemainder}) = 'object'
        and not jsonb_path_exists(${table.outputRemainder},
          '$.* ? (@.type() != "number" || @ < 0 || @ > 999 || @ != @.floor())')`,
    ),
  ],
)

/** The kind of a watched condition (`STATION_CONDITION_KINDS` of the domain, roadmap item `P4-07`). */
export const stationConditionKindEnum = pgEnum('station_condition_kind', [
  'station_throttled',
  'storage_over_capacity',
  'resource_dry',
  'factory_blocked',
] as const satisfies readonly StationConditionKind[])

/**
 * The condition records of a station (roadmap item `P4-07`, `conditions.ts` of the domain): one row
 * per throttle, storage over capacity, dry resource or blocked factory job that holds, or that
 * cleared less than the hold ago. The station repository stores the `conditions` of the station
 * aggregate here. The subject columns that a kind uses are set and the others are `null`: a dry
 * resource names its `resource_key`, a blocked job its building, blueprint and reason.
 */
export const stationConditions = pgTable(
  'station_conditions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    stationId: uuid('station_id')
      .references(() => stations.id, { onDelete: 'cascade' })
      .notNull(),
    kind: stationConditionKindEnum('kind').notNull(),
    buildingId: uuid('building_id').references(() => stationBuildings.id, {
      onDelete: 'cascade',
    }),
    blueprintKey: text('blueprint_key'),
    blockedReason: factoryBlockedReasonEnum('blocked_reason'),
    resourceKey: text('resource_key'),
    /** Instant the condition began and its warning was written. */
    openedAt: timestamp('opened_at', { withTimezone: true }).notNull(),
    /** Instant the condition last cleared, or `null` while it holds. */
    clearedAt: timestamp('cleared_at', { withTimezone: true }),
    /** How many times the condition began since `opened_at`. */
    occurrences: integer('occurrences').notNull(),
  },
  (table) => [
    unique('station_conditions_subject_unique')
      .on(
        table.stationId,
        table.kind,
        table.buildingId,
        table.blueprintKey,
        table.blockedReason,
        table.resourceKey,
      )
      .nullsNotDistinct(),
    check('station_conditions_occurrences_chk', sql`${table.occurrences} >= 1`),
    check(
      'station_conditions_cleared_chk',
      sql`${table.clearedAt} is null or ${table.clearedAt} >= ${table.openedAt}`,
    ),
    check(
      'station_conditions_subject_chk',
      sql`case ${table.kind}
        when 'factory_blocked' then ${table.buildingId} is not null
          and ${table.blueprintKey} is not null
          and ${table.blockedReason} is not null
          and ${table.resourceKey} is null
        when 'resource_dry' then ${table.resourceKey} is not null
          and ${table.buildingId} is null
          and ${table.blueprintKey} is null
          and ${table.blockedReason} is null
        else ${table.buildingId} is null
          and ${table.blueprintKey} is null
          and ${table.blockedReason} is null
          and ${table.resourceKey} is null
      end`,
    ),
  ],
)

/**
 * Outbox-style domain events for deferred processing.
 */
export const domainEvents = pgTable(
  'domain_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    /**
     * The station of a station-scoped event, and `null` for a world-scoped one. It repeats
     * `scope_id` for the station scope, so that deleting a station deletes its events.
     */
    stationId: uuid('station_id').references(() => stations.id, { onDelete: 'cascade' }),
    scopeType: domainEventScopeTypeEnum('scope_type').notNull(),
    /** Id of the row the scope names: the station id, or `null` for the world scope. */
    scopeId: uuid('scope_id'),
    eventType: text('event_type').notNull(),
    payloadJson: jsonb('payload_json').default({}).notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    dueAt: timestamp('due_at', { withTimezone: true }).defaultNow().notNull(),
    /**
     * Never set today: a handler deletes its row instead. A row is pending only while this and
     * `failed_at` are `null`, and ADR-0003, section 3, names it among the columns that the wake
     * upsert resets.
     */
    processedAt: timestamp('processed_at', { withTimezone: true }),
    /** Failed runs of the handler so far. */
    attempts: integer('attempts').default(0).notNull(),
    /** Message of the last failure, or `null` before the first one. */
    lastError: text('last_error'),
    /** When a failed event runs again; `null` means at `due_at`. */
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }),
    /** When the event was parked after its last allowed attempt failed. */
    failedAt: timestamp('failed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('domain_events_pending_attempt_idx')
      .on(sql`coalesce(${table.nextAttemptAt}, ${table.dueAt})`)
      .where(sql`${table.processedAt} is null and ${table.failedAt} is null`),
    index('domain_events_station_id_idx').on(table.stationId),
    uniqueIndex('domain_events_idempotency_key_unique_idx').on(table.idempotencyKey),
    check(
      'domain_events_scope_chk',
      sql`(${table.scopeType} = 'station' and ${table.stationId} is not null and ${table.scopeId} = ${table.stationId}) or (${table.scopeType} = 'world' and ${table.stationId} is null and ${table.scopeId} is null)`,
    ),
    check('domain_events_attempts_non_negative_chk', sql`${table.attempts} >= 0`),
  ],
)

/**
 * Player-facing journal history for completed game events.
 */
export const playerJournalEntries = pgTable(
  'player_journal_entries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    playerId: uuid('player_id')
      .references(() => players.id, { onDelete: 'cascade' })
      .notNull(),
    stationId: uuid('station_id').references(() => stations.id, { onDelete: 'cascade' }),
    eventType: text('event_type').notNull(),
    importance: journalImportanceEnum('importance').notNull(),
    description: text('description').notNull(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
    metadataJson: jsonb('metadata_json').default({}).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('player_journal_entries_player_occurred_idx').on(table.playerId, table.occurredAt),
    index('player_journal_entries_station_occurred_idx').on(table.stationId, table.occurredAt),
    index('player_journal_entries_event_type_idx').on(table.eventType),
  ],
)

/**
 * Login sessions and lifecycle metadata for authenticated players.
 */
export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    playerId: uuid('player_id')
      .references(() => players.id, { onDelete: 'cascade' })
      .notNull(),
    sessionToken: text('session_token').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('sessions_session_token_unique_idx').on(table.sessionToken),
    index('sessions_player_id_idx').on(table.playerId),
    index('sessions_expires_revoked_idx').on(table.expiresAt, table.revokedAt),
  ],
)

/**
 * Longest idempotency key, in characters: `IDEMPOTENCY_KEY_MAX_LENGTH` of `@beltwork/contracts`,
 * written out because Drizzle Kit loads this file without the workspace packages;
 * `idempotency-keys.test.ts` checks that the two are equal.
 */
export const MAX_IDEMPOTENCY_KEY_LENGTH = 255

/**
 * The response of each idempotent command a player ran with an `Idempotency-Key` (roadmap item
 * `P1-10`, `docs/route.md`). The row is written in the transaction of the command, under the
 * station lock, so it exists exactly when the command committed; a refused command rolls it back
 * with everything else. A row older than `IDEMPOTENCY_KEY_RETENTION_HOURS` is deleted by the
 * world-scoped event `world.idempotency_keys.cleanup.v1`, which `created_at_idx` serves.
 */
export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    playerId: uuid('player_id')
      .references(() => players.id, { onDelete: 'cascade' })
      .notNull(),
    /** The key the client sent, unique per player. */
    key: text('key').notNull(),
    /** The route of the command, as `"<METHOD> <path pattern>"`, for diagnostics. */
    route: text('route').notNull(),
    /** SHA-256 (hex) of the route and the parsed inputs of the request; see `http/idempotency.ts`. */
    requestHash: text('request_hash').notNull(),
    /**
     * The `200` body sent for the command. `json`, not `jsonb`, so that the text is kept as
     * written and a replay sends its keys in the same order.
     */
    responseBody: json('response_body').notNull(),
    /** `effectiveAt` of the command (ADR-0003, section 2): the clock time of the request. */
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({ name: 'idempotency_keys_pkey', columns: [table.playerId, table.key] }),
    index('idempotency_keys_created_at_idx').on(table.createdAt),
    check(
      'idempotency_keys_key_length_chk',
      sql`char_length(${table.key}) between 1 and ${sql.raw(String(MAX_IDEMPOTENCY_KEY_LENGTH))}`,
    ),
  ],
)

/**
 * External identity provider mappings linked to players.
 */
export const playerIdentities = pgTable(
  'player_identities',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    playerId: uuid('player_id')
      .references(() => players.id, { onDelete: 'cascade' })
      .notNull(),
    provider: text('provider').notNull(),
    providerUserId: text('provider_user_id').notNull(),
    email: text('email'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('player_identities_provider_user_unique_idx').on(
      table.provider,
      table.providerUserId,
    ),
    index('player_identities_player_id_idx').on(table.playerId),
  ],
)

/**
 * Largest absolute balance or entry amount, in credits: `Number.MAX_SAFE_INTEGER`, so that the API
 * reads every `bigint` amount of the ledger as an exact JavaScript number (ADR-0004, ADR-0008).
 */
export const MAX_CREDIT_AMOUNT = Number.MAX_SAFE_INTEGER

const maxCreditAmount = sql.raw(String(MAX_CREDIT_AMOUNT))

/**
 * Ledger accounts (ADR-0008, section 2): one row per balance. A player has a `wallet` and a
 * `transit` account, created with their station. The world bootstrap creates the `treasury` and one
 * `hub` account per hub (`hub_id`) and one `contract` account per issuing hub of
 * `gameconfig/contracts.json` (`hub_id`, ADR-0011, section 10). The balance is the sum of the account's `ledger_entries`, updated in the transaction
 * that posts them (`infra/ledger.ts`).
 */
export const accounts = pgTable(
  'accounts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    kind: accountKindEnum('kind').notNull(),
    /**
     * Owner of a `wallet` or `transit` account; `null` for a system account. Deleting the player
     * sets it to `null` and keeps the account, its balance and its entries, so the ledger stays
     * whole.
     */
    playerId: uuid('player_id').references(() => players.id, { onDelete: 'set null' }),
    /**
     * The hub of a `hub` account, or of a `contract` account; `null` for every other kind.
     * A hub has at most one account of each kind.
     */
    hubId: text('hub_id').references(() => hubs.id),
    /** Credits, a whole number. Only a system account may go below zero. */
    balance: bigint('balance', { mode: 'number' }).default(0).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('accounts_player_kind_unique_idx')
      .on(table.playerId, table.kind)
      .where(sql`${table.playerId} is not null`),
    uniqueIndex('accounts_treasury_unique_idx')
      .on(table.kind)
      .where(sql`${table.kind} = 'treasury'`),
    uniqueIndex('accounts_hub_kind_unique_idx')
      .on(table.hubId, table.kind)
      .where(sql`${table.hubId} is not null`),
    check(
      'accounts_system_account_has_no_player_chk',
      sql`${table.kind} in ('wallet', 'transit') or ${table.playerId} is null`,
    ),
    check(
      'accounts_hub_account_has_hub_chk',
      sql`(${table.kind} in ('hub', 'contract')) = (${table.hubId} is not null)`,
    ),
    check(
      'accounts_balance_non_negative_chk',
      sql`${table.balance} >= 0 or ${table.kind} in ('hub', 'contract', 'treasury')`,
    ),
    check(
      'accounts_balance_safe_integer_chk',
      sql`${table.balance} between -${maxCreditAmount} and ${maxCreditAmount}`,
    ),
  ],
)

/**
 * The double-entry ledger (ADR-0008, section 3): one row per posting, append-only. Every movement of
 * credits is two rows of one kind, a negative one on the account the credits leave and a positive
 * one on the account they reach, and the rows of one `transaction_id` sum to zero. Two triggers of
 * migration `0011_wallet_ledger` enforce both rules: `ledger_entries_append_only` refuses any
 * `UPDATE` or `DELETE`, and the deferred constraint trigger `ledger_entries_balanced_transaction`
 * refuses, at commit, a transaction whose rows do not sum to zero.
 */
export const ledgerEntries = pgTable(
  'ledger_entries',
  {
    /** Order of insertion; the id of an entry in the wallet routes. */
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    /** The ledger transaction: every row written for one cause. */
    transactionId: uuid('transaction_id').notNull(),
    accountId: uuid('account_id')
      .references(() => accounts.id)
      .notNull(),
    kind: ledgerEntryKindEnum('kind').notNull(),
    /** Signed credits, never zero. */
    amount: bigint('amount', { mode: 'number' }).notNull(),
    /**
     * `effectiveAt` of the command that wrote the entry (ADR-0003, section 2), or the instant of the
     * change a settle applied: the trip's `arrive_at` for a `transit_release`.
     */
    effectiveAt: timestamp('effective_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('ledger_entries_transaction_id_idx').on(table.transactionId),
    index('ledger_entries_account_effective_idx').on(table.accountId, table.effectiveAt, table.id),
    index('ledger_entries_effective_at_idx').on(table.effectiveAt),
    check(
      'ledger_entries_amount_chk',
      sql`${table.amount} <> 0 and ${table.amount} between -${maxCreditAmount} and ${maxCreditAmount}`,
    ),
  ],
)

/**
 * Largest hub stock: `Number.MAX_SAFE_INTEGER`, so that the API reads every `bigint` stock as an
 * exact JavaScript number (ADR-0004).
 */
export const MAX_HUB_STOCK = Number.MAX_SAFE_INTEGER

const maxHubStock = sql.raw(String(MAX_HUB_STOCK))

/**
 * Trading hubs (ADR-0009, section 1): one row per hub of `gameconfig/hubs.json`, created by the
 * world bootstrap and never deleted. The id is the config id. The name, the operator and the
 * position stay in the config. The row is what the hub lock locks (`withHubLock`, step 5 of the
 * lock order of ADR-0003) and what the hub's other rows reference.
 */
export const hubs = pgTable('hubs', {
  id: text('id').primaryKey(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
})

/**
 * The state of one commodity at one hub (ADR-0009, sections 1 and 4): the stock, a whole number of
 * units that only a committed trade changes (D21), and the parameters last applied, which the world
 * bootstrap copies from the config. The hub lock covers these rows. A row whose commodity has left
 * the config is kept with its stock and is not traded. When and why a row changed is in
 * `hub_trades`.
 */
export const hubCommodities = pgTable(
  'hub_commodities',
  {
    hubId: text('hub_id')
      .references(() => hubs.id)
      .notNull(),
    resourceId: text('resource_id').notNull(),
    /** Whole units. Seeded at `target_stock`; it may lie above `max_stock` after a retune. */
    stock: bigint('stock', { mode: 'number' }).notNull(),
    targetStock: bigint('target_stock', { mode: 'number' }).notNull(),
    maxStock: bigint('max_stock', { mode: 'number' }).notNull(),
    basePrice: bigint('base_price', { mode: 'number' }).notNull(),
    elasticity: doublePrecision('elasticity').notNull(),
    spread: doublePrecision('spread').notNull(),
    hubBuys: boolean('hub_buys').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.hubId, table.resourceId] }),
    check(
      'hub_commodities_stock_chk',
      sql`${table.stock} >= 0 and ${table.stock} <= ${maxHubStock}`,
    ),
    check(
      'hub_commodities_parameters_chk',
      sql`${table.targetStock} >= 1 and ${table.maxStock} >= 1 and ${table.basePrice} >= 1 and ${table.elasticity} > 0 and ${table.spread} >= 0 and ${table.spread} < 2`,
    ),
  ],
)

/**
 * What happened to a hub stock, in commit order (`id`): one row per trade line (`sale` or
 * `purchase`, written by the trip commit of roadmap item `P6-05`) and one `retune` row per change of
 * a commodity's parameters (ADR-0009, section 4). The spot price after the row is stored, never
 * derived later, so a change of parameters does not rewrite the past, and a `retune` row keeps the
 * parameters it replaced, so the rows can be priced again in commit order (`P6-09`). No column names a player or
 * a station.
 */
export const hubTrades = pgTable(
  'hub_trades',
  {
    /** Order of insertion, which is the order of the commits that moved the stock. */
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    hubId: text('hub_id').notNull(),
    resourceId: text('resource_id').notNull(),
    kind: hubTradeKindEnum('kind').notNull(),
    /** Units traded; zero for a `retune`. */
    quantity: bigint('quantity', { mode: 'number' }).notNull(),
    /** Proceeds of a sale or cost of a purchase, in whole credits, before commission; zero for a `retune`. */
    totalCredits: bigint('total_credits', { mode: 'number' }).notNull(),
    /** The stock after the row: after the trade, or the unchanged stock of a `retune`. */
    stockAfter: bigint('stock_after', { mode: 'number' }).notNull(),
    /** Spot price before a `retune`, under the old parameters; `null` for a trade. */
    spotPriceBefore: doublePrecision('spot_price_before'),
    /** Spot price at `stock_after`, under the parameters in force after the row. */
    spotPriceAfter: doublePrecision('spot_price_after').notNull(),
    /**
     * The parameters a `retune` replaced, those in force until the row; `null` for a trade. The
     * parameters in force after the last `retune` are in `hub_commodities`, so the history gives the
     * parameters of every period, and the first `previous_target_stock` is the seed.
     */
    previousTargetStock: bigint('previous_target_stock', { mode: 'number' }),
    previousMaxStock: bigint('previous_max_stock', { mode: 'number' }),
    previousBasePrice: bigint('previous_base_price', { mode: 'number' }),
    previousElasticity: doublePrecision('previous_elasticity'),
    previousSpread: doublePrecision('previous_spread'),
    previousHubBuys: boolean('previous_hub_buys'),
    /**
     * Effective time of the commit or of the bootstrap run that wrote the row, or the time of the
     * commodity's last row when that is later, so the rows of a commodity are in time order in
     * commit order.
     */
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    foreignKey({
      name: 'hub_trades_hub_commodity_fk',
      columns: [table.hubId, table.resourceId],
      foreignColumns: [hubCommodities.hubId, hubCommodities.resourceId],
    }),
    /** The history of a commodity in time order: the price history of roadmap item `P6-08`. */
    index('hub_trades_hub_resource_occurred_idx').on(
      table.hubId,
      table.resourceId,
      table.occurredAt,
      table.id,
    ),
    /**
     * The `retune` rows of a commodity in time order, so that finding its first `retune` (whose
     * `previous_base_price` gives the seed price) reads one entry, however many trades it has.
     */
    index('hub_trades_hub_resource_retune_idx')
      .on(table.hubId, table.resourceId, table.occurredAt, table.id)
      .where(sql`${table.kind} = 'retune'`),
    check(
      'hub_trades_quantity_chk',
      sql`case when ${table.kind} = 'retune' then ${table.quantity} = 0 and ${table.totalCredits} = 0 and ${table.spotPriceBefore} is not null else ${table.quantity} >= 1 and ${table.totalCredits} >= 0 and ${table.spotPriceBefore} is null end`,
    ),
    check(
      'hub_trades_previous_parameters_chk',
      sql`num_nulls(${table.previousTargetStock}, ${table.previousMaxStock}, ${table.previousBasePrice}, ${table.previousElasticity}, ${table.previousSpread}, ${table.previousHubBuys}) = case when ${table.kind} = 'retune' then 0 else 6 end`,
    ),
    check(
      'hub_trades_amounts_chk',
      sql`${table.quantity} <= ${maxHubStock} and ${table.totalCredits} <= ${maxCreditAmount} and ${table.stockAfter} >= 0 and ${table.stockAfter} <= ${maxHubStock}`,
    ),
  ],
)

/**
 * Freighter trips (ADR-0009, section 5, and ADR-0011, section 7): one freighter from a station to
 * one destination and back, committed by the trip commit of roadmap item `P6-05` for a hub and by
 * the delivery commit of `P6-18` for the cycler. The destination is a hub (`hub_id`) or the cycler
 * of a contract week (`contract_week_id`), exactly one of the two (`trade_trips_destination_chk`),
 * and a trip to the cycler stores where it meets it (`meet_x`, `meet_y`). The rows are
 * station-owned: the station lock covers them, and the station repository loads every trip that is
 * not `completed` into the station aggregate. Everything but the phase is fixed at commit. The
 * settle moves the phase to `returning` at `arrive_at`, when it releases what the trip left in
 * transit (net sale proceeds or the delivery reward), and to `completed` at `return_at`, when the
 * goods bought enter the inventory and the freighter is free. It reads the stored times and never
 * reads the hub, the contract or the contract week. A trip is never deleted while its station
 * exists (no recall, D20).
 */
export const tradeTrips = pgTable(
  'trade_trips',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    stationId: uuid('station_id')
      .references(() => stations.id, { onDelete: 'cascade' })
      .notNull(),
    /** The hub of a trip to a hub; `null` for a trip to the cycler. */
    hubId: text('hub_id').references(() => hubs.id),
    /** The contract week whose cycler a delivery trip meets; `null` for a trip to a hub. */
    contractWeekId: uuid('contract_week_id').references(() => contractWeeks.id),
    /** Where a delivery trip meets the cycler, at `arrive_at`; `null` for a trip to a hub. */
    meetX: doublePrecision('meet_x'),
    meetY: doublePrecision('meet_y'),
    phase: tradeTripPhaseEnum('phase').notNull(),
    /** The commit's effective time. */
    launchedAt: timestamp('launched_at', { withTimezone: true }).notNull(),
    /**
     * The freighter reaches its destination: `launched_at` plus one leg for a hub, the meeting
     * time of `meetCycler` for the cycler.
     */
    arriveAt: timestamp('arrive_at', { withTimezone: true }).notNull(),
    /**
     * The freighter is home: `arrive_at` plus one leg of the same duration for a hub, plus the
     * flight from the meeting point for the cycler.
     */
    returnAt: timestamp('return_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('trade_trips_station_active_idx')
      .on(table.stationId)
      .where(sql`${table.phase} <> 'completed'`),
    // The latest trips of a station, for `GET /v1/trade/trips` (roadmap item P6-05).
    index('trade_trips_station_launched_idx').on(table.stationId, table.launchedAt, table.id),
    // The target of `trade_trip_lines_trip_week_fk`, which ties a delivery line to its trip's week.
    uniqueIndex('trade_trips_id_contract_week_unique_idx').on(table.id, table.contractWeekId),
    check(
      'trade_trips_destination_chk',
      sql`(${table.hubId} is null) <> (${table.contractWeekId} is null)`,
    ),
    check(
      'trade_trips_meeting_point_chk',
      sql`(${table.meetX} is null) = (${table.contractWeekId} is null) and (${table.meetY} is null) = (${table.contractWeekId} is null)`,
    ),
    // The legs to a hub last as long as each other; the return leg from the cycler starts at the
    // meeting point and may differ from the outbound leg, which met a moving cycler.
    check(
      'trade_trips_legs_chk',
      sql`${table.arriveAt} >= ${table.launchedAt} and ${table.returnAt} >= ${table.arriveAt} and (${table.hubId} is null or ${table.returnAt} - ${table.arriveAt} = ${table.arriveAt} - ${table.launchedAt})`,
    ),
  ],
)

/**
 * The lines of a trip, one per resource, with the amount that the commit fixed (D19): the final
 * total and the commission of a sale or a purchase at a hub, or the reward of a delivery
 * (`deliver`, with the `contract_id` it was delivered to and no commission). The release at
 * `arrive_at` is computed from them alone (ADR-0009, section 6, and ADR-0011, section 7). The
 * domain keeps sale and purchase lines on trips to a hub and delivery lines on trips to the cycler.
 */
export const tradeTripLines = pgTable(
  'trade_trip_lines',
  {
    tripId: uuid('trip_id')
      .references(() => tradeTrips.id, { onDelete: 'cascade' })
      .notNull(),
    resourceId: text('resource_id').notNull(),
    side: tradeSideEnum('side').notNull(),
    /** The contract a `deliver` line delivered to; `null` for a sale or a purchase. */
    contractId: uuid('contract_id'),
    /**
     * The week of that contract, which is the week of the line's trip; `null` for a sale or a
     * purchase. It exists for the two composite foreign keys that tie the contract to the trip's week.
     */
    contractWeekId: uuid('contract_week_id'),
    /** Whole units, at least 1. */
    quantity: bigint('quantity', { mode: 'number' }).notNull(),
    /**
     * Proceeds of a sale or cost of a purchase, before commission, or the reward of a delivery
     * (`quantity * reward_per_unit`), in whole credits.
     */
    totalCredits: bigint('total_credits', { mode: 'number' }).notNull(),
    /** Commission of a sale in whole credits; zero for a purchase and a delivery. */
    commissionCredits: bigint('commission_credits', { mode: 'number' }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.tripId, table.resourceId] }),
    check(
      'trade_trip_lines_amounts_chk',
      sql`${table.quantity} between 1 and ${maxHubStock} and ${table.totalCredits} between 0 and ${maxCreditAmount} and ${table.commissionCredits} between 0 and ${table.totalCredits}`,
    ),
    check(
      'trade_trip_lines_purchase_commission_chk',
      sql`${table.side} = 'sale' or ${table.commissionCredits} = 0`,
    ),
    // Written with the two older values: the migration that adds `deliver` runs in one
    // transaction, in which PostgreSQL refuses a literal of an enum value added in it.
    check(
      'trade_trip_lines_contract_chk',
      sql`(${table.side} in ('sale', 'purchase')) = (${table.contractId} is null)`,
    ),
    check(
      'trade_trip_lines_contract_week_chk',
      sql`(${table.contractId} is null) = (${table.contractWeekId} is null)`,
    ),
    // A delivery line names the week of its trip: a trip to a hub has no week, so it can carry no
    // delivery line, and a delivery trip carries no line for another week.
    foreignKey({
      name: 'trade_trip_lines_trip_week_fk',
      columns: [table.tripId, table.contractWeekId],
      foreignColumns: [tradeTrips.id, tradeTrips.contractWeekId],
    }).onDelete('cascade'),
    // ... and its contract belongs to that week.
    foreignKey({
      name: 'trade_trip_lines_contract_week_fk',
      columns: [table.contractId, table.contractWeekId],
      foreignColumns: [contracts.id, contracts.contractWeekId],
    }),
  ],
)

/**
 * One row per player and UTC day on which the player connected (ADR-0011, section 5, D32). The
 * authentication step inserts the row of the request's day when the player's `last_seen_at` lay in
 * an earlier day, or was unset, in the statement that moves `last_seen_at`. Rows are never changed
 * and are deleted only with their player. The count of the rows of registered players over the seven
 * UTC days before a contract week sizes that week's contracts.
 */
export const playerConnectionDays = pgTable(
  'player_connection_days',
  {
    playerId: uuid('player_id')
      .references(() => players.id, { onDelete: 'cascade' })
      .notNull(),
    /** The UTC day of the connection. */
    day: date('day', { mode: 'string' }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.playerId, table.day] }),
    // The count of a week reads a range of days.
    index('player_connection_days_day_idx').on(table.day),
  ],
)

/**
 * Contract weeks (ADR-0011, section 2): one row per ISO week in UTC that has contracts, created by
 * `ensureContractWeek` and never changed or deleted. `closes_at` is `opens_at` plus seven days. The
 * entry and exit points are the path of the week's Aldrin Cycler, drawn from the config when the row
 * was created, so a later change of the seed, the margin or the map moves no cycler. The row is what
 * the cycler lock locks (`withCyclerLock`, step 5 of the lock order of ADR-0003), and it covers the
 * week's contracts and their contributions.
 */
export const contractWeeks = pgTable(
  'contract_weeks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    /** Monday at 00:00 UTC. */
    opensAt: timestamp('opens_at', { withTimezone: true }).notNull(),
    /** `opens_at` plus seven days, the next week's `opens_at`. */
    closesAt: timestamp('closes_at', { withTimezone: true }).notNull(),
    /** Where the cycler is at `opens_at`, on one side of the map. */
    entryX: doublePrecision('entry_x').notNull(),
    entryY: doublePrecision('entry_y').notNull(),
    /** Where the cycler is at `closes_at`, on the opposite side. */
    exitX: doublePrecision('exit_x').notNull(),
    exitY: doublePrecision('exit_y').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('contract_weeks_opens_at_unique_idx').on(table.opensAt),
    check(
      'contract_weeks_iso_week_chk',
      sql`date_trunc('week', ${table.opensAt} at time zone 'UTC') = ${table.opensAt} at time zone 'UTC' and ${table.closesAt} = ${table.opensAt} + interval '7 days'`,
    ),
  ],
)

/**
 * Delivery contracts (ADR-0011, section 1): one row per template (issuing hub and resource) and
 * contract week, created with its week by `ensureContractWeek` and never deleted. The reward, the
 * demand, the budget and the active player days it was sized from are fixed at creation. Only a
 * delivery commit (roadmap item `P6-18`) changes `committed_units` and `filled_at`, under the cycler
 * lock of the contract's week. `filled_at` is set exactly when the demand is reached.
 */
export const contracts = pgTable(
  'contracts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    contractWeekId: uuid('contract_week_id')
      .references(() => contractWeeks.id)
      .notNull(),
    /** The issuing hub, whose `contract` account pays the reward. */
    hubId: text('hub_id')
      .references(() => hubs.id)
      .notNull(),
    resourceId: text('resource_id').notNull(),
    /** Whole credits paid per unit delivered, in the price range of the template. */
    rewardPerUnit: bigint('reward_per_unit', { mode: 'number' }).notNull(),
    /** Whole units the contract asks for: `floor(budget_credits / reward_per_unit)`. */
    demandUnits: bigint('demand_units', { mode: 'number' }).notNull(),
    /** Whole credits: `floor(base_budget_credits * active_player_days / 7)`. */
    budgetCredits: bigint('budget_credits', { mode: 'number' }).notNull(),
    /** Connection days of registered players over the seven UTC days before the week, at least the floor. */
    activePlayerDays: integer('active_player_days').notNull(),
    /** Whole units delivered so far, the sum of the contributions. */
    committedUnits: bigint('committed_units', { mode: 'number' }).default(0).notNull(),
    /** Commit time of the delivery that reached the demand; `null` while the contract is not full. */
    filledAt: timestamp('filled_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('contracts_week_hub_resource_unique_idx').on(
      table.contractWeekId,
      table.hubId,
      table.resourceId,
    ),
    // The predecessor of a template: its latest contract in an earlier week.
    index('contracts_hub_resource_idx').on(table.hubId, table.resourceId),
    // The target of `trade_trip_lines_contract_week_fk`, which ties a delivery line's contract to
    // the week of its trip.
    uniqueIndex('contracts_id_contract_week_unique_idx').on(table.id, table.contractWeekId),
    check(
      'contracts_terms_chk',
      sql`${table.rewardPerUnit} between 1 and ${maxCreditAmount} and ${table.demandUnits} between 1 and ${maxHubStock} and ${table.budgetCredits} between ${table.rewardPerUnit} and ${maxCreditAmount} and ${table.activePlayerDays} >= 1`,
    ),
    check(
      'contracts_committed_units_chk',
      sql`${table.committedUnits} between 0 and ${table.demandUnits}`,
    ),
    check(
      'contracts_filled_at_chk',
      sql`(${table.filledAt} is not null) = (${table.committedUnits} = ${table.demandUnits})`,
    ),
  ],
)

/**
 * What one player has delivered to one contract (ADR-0011, section 8): the leaderboard rows. A row
 * is written only by its own player's delivery commit (roadmap item `P6-18`), under the cycler lock
 * of the contract's week, and never deleted. Deleting the player sets `player_id` to `null` and
 * keeps the row, so the contributions of a contract still sum to its `committed_units`.
 */
export const contractContributions = pgTable(
  'contract_contributions',
  {
    contractId: uuid('contract_id')
      .references(() => contracts.id)
      .notNull(),
    playerId: uuid('player_id').references(() => players.id, { onDelete: 'set null' }),
    /** Whole units this player has delivered to the contract, at least 1. */
    units: bigint('units', { mode: 'number' }).notNull(),
    /** Commit time of this player's latest delivery to the contract. */
    reachedAt: timestamp('reached_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    uniqueIndex('contract_contributions_contract_player_unique_idx').on(
      table.contractId,
      table.playerId,
    ),
    // The leaderboard order: more units first, then the earlier `reached_at`, then the player id.
    index('contract_contributions_leaderboard_idx').on(
      table.contractId,
      table.units.desc(),
      table.reachedAt,
      table.playerId,
    ),
    check('contract_contributions_units_chk', sql`${table.units} between 1 and ${maxHubStock}`),
  ],
)

/**
 * The net worth of every station and its four parts (ADR-0012), in whole credits: the read model of
 * the net worth leaderboard (`GET /v1/leaderboard`). One row per station, a row of the station that
 * its lock covers. The settle sequence writes it at the end of step 5 from the state it saves, so
 * every settle and every command of the station keeps it current, and the creation of a station
 * writes its first row. The world bootstrap counts every row again from the stored rows of its
 * station, since a change of `base_value_credits` or of a building cost changes every value, and
 * creates the rows that are missing. Each part is at most `Number.MAX_SAFE_INTEGER`, where
 * `netWorthCalculator` saturates.
 */
export const stationNetWorth = pgTable(
  'station_net_worth',
  {
    stationId: uuid('station_id')
      .primaryKey()
      .references(() => stations.id, { onDelete: 'cascade' }),
    /** The station's player, as in `stations.player_id`: the board ranks players. */
    playerId: uuid('player_id')
      .references(() => players.id, { onDelete: 'cascade' })
      .notNull(),
    /** The sum of the four parts, saturating at `Number.MAX_SAFE_INTEGER`. */
    netWorth: bigint('net_worth', { mode: 'number' }).notNull(),
    /** The wallet and the transit account. */
    credits: bigint('credits', { mode: 'number' }).notNull(),
    /** The inventory at the base values. */
    inventoryCredits: bigint('inventory_credits', { mode: 'number' }).notNull(),
    /** The goods bought at a hub that are on a freighter, at the base values. */
    freighterCargoCredits: bigint('freighter_cargo_credits', { mode: 'number' }).notNull(),
    /** Every paid level of every building, at the base values of its construction cost. */
    buildingsCredits: bigint('buildings_credits', { mode: 'number' }).notNull(),
    /**
     * The instant of the station state the row counts: the settle instant, which is the station's
     * `last_simulated_at` when the row is written, or that column as the bootstrap read it.
     */
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    uniqueIndex('station_net_worth_player_id_unique_idx').on(table.playerId),
    // The board order: the larger net worth first, then the player id (ADR-0012, section 3).
    // `NULLS FIRST` is what `ORDER BY net_worth DESC` means, so the planner reads the top from
    // this index; with `NULLS LAST` it would sort the whole table, although no value is null.
    index('station_net_worth_board_idx').on(table.netWorth.desc().nullsFirst(), table.playerId),
    check(
      'station_net_worth_parts_chk',
      sql`${table.credits} between 0 and ${maxCreditAmount}
        and ${table.inventoryCredits} between 0 and ${maxCreditAmount}
        and ${table.freighterCargoCredits} between 0 and ${maxCreditAmount}
        and ${table.buildingsCredits} between 0 and ${maxCreditAmount}
        and ${table.netWorth} = least(${table.credits} + ${table.inventoryCredits}
          + ${table.freighterCargoCredits} + ${table.buildingsCredits}, ${maxCreditAmount})`,
    ),
  ],
)

/**
 * The messages of the world chat, one conversation of every player. A message is never changed, and
 * `world.chat_messages.cleanup.v1` deletes it after `CHAT_MESSAGE_RETENTION_DAYS`.
 *
 * Posts run one at a time (`AdvisoryLockKey.chatPost`), so `id` grows in the order in which the
 * messages become visible and works as the cursor of a reader.
 */
export const chatMessages = pgTable(
  'chat_messages',
  {
    id: bigint('id', { mode: 'number' }).generatedAlwaysAsIdentity().primaryKey(),
    /** The author, or `null` once the player is deleted: the conversation keeps its messages. */
    playerId: uuid('player_id').references(() => players.id, { onDelete: 'set null' }),
    /** The author's display name when they posted, so a rename leaves the conversation readable. */
    authorName: text('author_name').notNull(),
    /** Plain text on one line, 1 to 280 characters. */
    body: text('body').notNull(),
    /** The injected clock's time of the post, not the database's `now()`. */
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    // The deletion of a player finds their messages.
    index('chat_messages_player_sent_at_idx').on(table.playerId, table.sentAt),
    // The cleanup deletes the oldest messages.
    index('chat_messages_sent_at_idx').on(table.sentAt),
    check('chat_messages_body_chk', sql`char_length(${table.body}) between 1 and 280`),
  ],
)

/**
 * Where each player who ever sent a chat message stands with the pace limit and the bans of the
 * world chat (`services/chat-standing.service.ts`). The row is locked while it changes, so
 * simultaneous posts of a player count one after the other.
 */
export const chatStandings = pgTable('chat_standings', {
  playerId: uuid('player_id')
    .references(() => players.id, { onDelete: 'cascade' })
    .primaryKey(),
  /** When the player's latest messages were sent, posted or not: `CHAT_POST_MAX` at most. */
  recentAttempts: timestamp('recent_attempts', { withTimezone: true })
    .array()
    .default(sql`'{}'::timestamptz[]`)
    .notNull(),
  /** Bans in a row, which set the length of the next one. */
  banCount: integer('ban_count').default(0).notNull(),
  /** End of the last ban, `null` for a player who never had one. */
  bannedUntil: timestamp('banned_until', { withTimezone: true }),
})

/**
 * The players that the bots process plays. A bot is an ordinary row of `players` with its own row
 * here, and this table is the only place that tells the two apart: no public route reads it.
 */
export const botPlayers = pgTable(
  'bot_players',
  {
    playerId: uuid('player_id')
      .references(() => players.id, { onDelete: 'cascade' })
      .primaryKey(),
    /** Id of its profile in `gameconfig/bots.json`. */
    profileId: text('profile_id').notNull(),
    status: botStatusEnum('status').default('active').notNull(),
    /** Whether it chats, drawn at its creation from its profile. */
    chats: boolean('chats').notNull(),
    /** Its personality and backstory (`BotCharacter`), or `null` before the model wrote them. */
    character: jsonb('character').$type<BotCharacter>(),
    /** The memory text that its strategy and chat calls share. */
    memory: text('memory').default('').notNull(),
    /** Its last valid strategy, or `null` before the first one. */
    strategy: jsonb('strategy'),
    lastChatMessageId: bigint('last_chat_message_id', { mode: 'number' }),
    /** When its next session starts; `null` once it is retired. */
    nextSessionAt: timestamp('next_session_at', { withTimezone: true }),
    /** Length of its next session, in minutes. */
    nextSessionMinutes: integer('next_session_minutes'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    retiredAt: timestamp('retired_at', { withTimezone: true }),
    /** Why it retired: `real_players_joined` or `daily_replacement`. */
    retiredReason: text('retired_reason'),
  },
  (table) => [index('bot_players_status_next_session_idx').on(table.status, table.nextSessionAt)],
)

/** Play sessions of the bots, for the operator. Deleted after `ai.log_retention_days`. */
export const botSessions = pgTable(
  'bot_sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    playerId: uuid('player_id')
      .references(() => botPlayers.playerId, { onDelete: 'cascade' })
      .notNull(),
    status: botSessionStatusEnum('status').default('running').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    plannedEndAt: timestamp('planned_end_at', { withTimezone: true }).notNull(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    /** The message of the error that ended a `failed` session. */
    error: text('error'),
  },
  (table) => [
    index('bot_sessions_player_started_idx').on(table.playerId, table.startedAt),
    index('bot_sessions_started_idx').on(table.startedAt),
  ],
)

/** Every call to the language model, with its full prompt and answer (`AiCallRecord`). */
export const botAiCalls = pgTable(
  'bot_ai_calls',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    sessionId: uuid('session_id')
      .references(() => botSessions.id, { onDelete: 'cascade' })
      .notNull(),
    purpose: text('purpose').notNull(),
    model: text('model').notNull(),
    status: text('status').notNull(),
    systemPrompt: text('system_prompt').notNull(),
    prompt: text('prompt').notNull(),
    responseText: text('response_text'),
    parsed: jsonb('parsed'),
    error: text('error'),
    inputTokens: integer('input_tokens'),
    cachedInputTokens: integer('cached_input_tokens'),
    outputTokens: integer('output_tokens'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    latencyMs: integer('latency_ms').notNull(),
    memoryBefore: text('memory_before').notNull(),
    memoryAfter: text('memory_after').notNull(),
  },
  (table) => [
    index('bot_ai_calls_session_idx').on(table.sessionId, table.id),
    index('bot_ai_calls_started_idx').on(table.startedAt),
  ],
)

/** What the bots did in the game, in order (`BotActionRecord`). */
export const botActions = pgTable(
  'bot_actions',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    sessionId: uuid('session_id')
      .references(() => botSessions.id, { onDelete: 'cascade' })
      .notNull(),
    at: timestamp('at', { withTimezone: true }).notNull(),
    kind: text('kind').notNull(),
    outcome: text('outcome').notNull(),
    code: text('code'),
    reason: text('reason').notNull(),
    detail: jsonb('detail').notNull(),
  },
  (table) => [index('bot_actions_session_idx').on(table.sessionId, table.id)],
)
