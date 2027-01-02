import type { ChatReportReason, Language } from '@beltwork/contracts'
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

export const authTypeEnum = pgEnum('auth_type', ['guest', 'local', 'google', 'apple'])
export const journalImportanceEnum = pgEnum('journal_importance', ['info', 'important', 'warning'])

/**
 * A `station` event belongs to one station, a `world` event to none. It decides which lock the
 * event processor takes first (ADR-0003, section 5).
 */
export const domainEventScopeTypeEnum = pgEnum('domain_event_scope_type', ['station', 'world'])

/**
 * The values of `ACCOUNT_KINDS` of `@beltwork/domain`, written out because Drizzle Kit loads this
 * file without the workspace packages. `ledger.test.ts` checks that the lists are equal.
 */
export const accountKindEnum = pgEnum('account_kind', [
  'wallet',
  'transit',
  'hub',
  'contract',
  'treasury',
] as const satisfies readonly AccountKind[])

/** The values of `LEDGER_ENTRY_KINDS` of `@beltwork/domain`, written out like `account_kind`. */
export const ledgerEntryKindEnum = pgEnum('ledger_entry_kind', [
  'starting_grant',
  'shop_grant',
  'daily_gift',
  'hub_sale',
  'contract_reward',
  'hub_purchase',
  'commission',
  'transit_release',
] as const satisfies readonly LedgerEntryKind[])

/**
 * `sale` and `purchase` are seen from the player. `retune` is a change of parameters by the world
 * bootstrap (ADR-0009, section 4).
 */
export const hubTradeKindEnum = pgEnum('hub_trade_kind', [
  'sale',
  'purchase',
  'retune',
] as const satisfies readonly (TradeSide | 'retune')[])

/**
 * The values of `TRADE_TRIP_PHASES` of `@beltwork/domain`, written out like `account_kind`.
 * `station.repository.trips.test.ts` checks them.
 */
export const tradeTripPhaseEnum = pgEnum('trade_trip_phase', [
  'outbound',
  'returning',
  'completed',
] as const satisfies readonly TradeTripPhase[])

/**
 * The values of `TRIP_LINE_SIDES` of `@beltwork/domain`, written out like `account_kind`.
 * `station.repository.trips.test.ts` checks them.
 */
export const tradeSideEnum = pgEnum('trade_side', [
  'sale',
  'purchase',
  'deliver',
  'help',
] as const satisfies readonly TripLineSide[])

/**
 * The values of `BUILDING_STATUSES` of `@beltwork/domain`, written out like `account_kind`.
 * `station.repository.test.ts` checks them.
 */
export const buildingStatusEnum = pgEnum('building_status', [
  'constructing',
  'idle',
  'upgrading',
] as const satisfies readonly BuildingStatus[])

export const purchaseStatusEnum = pgEnum('purchase_status', [
  'open',
  'processing',
  'paid',
  'refunded',
  'expired',
  'failed',
])

/** `web` is Stripe. */
export const shopStoreEnum = pgEnum('shop_store', ['web', 'apple', 'google'])

export const botStatusEnum = pgEnum('bot_status', ['active', 'retired'])

export const botSessionStatusEnum = pgEnum('bot_session_status', [
  'running',
  'completed',
  'interrupted',
  'failed',
])

export const players = pgTable(
  'players',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    displayName: text('display_name').notNull(),
    email: text('email'),
    passwordHash: text('password_hash'),
    authType: authTypeEnum('auth_type').default('guest').notNull(),
    /**
     * The time of an authenticated request, written at most once per `LAST_SEEN_THROTTLE_SECONDS`
     * unless the UTC day changed (ADR-0011, section 5).
     */
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
    /**
     * Start of the absence whose summary the player has not seen yet. The authentication step sets
     * it and keeps an earlier value. `null` once the summary is acknowledged.
     */
    awaySince: timestamp('away_since', { withTimezone: true }),
    /**
     * The commander portrait, from 1 to `COMMANDER_PORTRAIT_COUNT`: a random one at creation, then
     * the one picked on the account page. `null` only for a player older than the portraits, whose
     * profile shows `defaultCommanderPortrait` until they pick one.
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

export const stations = pgTable(
  'stations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    playerId: uuid('player_id')
      .references(() => players.id, { onDelete: 'cascade' })
      .notNull(),
    /** Where the station is parked, or where it was at `course_started_at`. */
    x: doublePrecision('x').notNull(),
    y: doublePrecision('y').notNull(),
    /** Where the course of a drifting station ends. All of the course is null while it is parked. */
    courseToX: doublePrecision('course_to_x'),
    courseToY: doublePrecision('course_to_y'),
    /** In map units per hour. */
    courseSpeed: doublePrecision('course_speed'),
    /** Null too while a station with a course waits for supplies. */
    courseStartedAt: timestamp('course_started_at', { withTimezone: true }),
    /**
     * The end of the VIP time that the player has paid for. The payment events write it under the
     * station lock, and a settle only reads it.
     */
    vipUntil: timestamp('vip_until', { withTimezone: true }),
    /** The constructions and upgrades that wait, in the order they start. They are paid for. */
    waitingBuilds: jsonb('waiting_builds')
      .$type<
        {
          id: string
          building_id: string
          building_type: string
          slot_index: number
          level: number
        }[]
      >()
      .default([])
      .notNull(),
    /** The mining trips that wait for a rig, in the order they start. */
    waitingTrips: jsonb('waiting_trips')
      .$type<{ id: string; asteroid_id: string }[]>()
      .default([])
      .notNull(),
    spawnedAt: timestamp('spawned_at', { withTimezone: true }).defaultNow().notNull(),
    lastSimulatedAt: timestamp('last_simulated_at', { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('stations_player_id_unique_idx').on(table.playerId),
    check(
      'stations_course_complete_chk',
      sql`num_nulls(${table.courseToX}, ${table.courseToY}, ${table.courseSpeed}) in (0, 3) and (${table.courseStartedAt} is null or ${table.courseToX} is not null)`,
    ),
    check('stations_course_speed_chk', sql`${table.courseSpeed} > 0`),
  ],
)

export const stationBuildings = pgTable(
  'station_buildings',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    stationId: uuid('station_id')
      .references(() => stations.id, { onDelete: 'cascade' })
      .notNull(),
    slotIndex: integer('slot_index').notNull(),
    buildingType: text('building_type').notNull(),
    /** 0 while the building is under construction. */
    level: integer('level').default(1).notNull(),
    status: buildingStatusEnum('status').default('idle').notNull(),
    /** `null` while `idle`. */
    upgradeStartedAt: timestamp('upgrade_started_at', { withTimezone: true }),
    /** `null` while `idle`. */
    finishAt: timestamp('finish_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    // Checked at the commit (`DEFERRABLE INITIALLY DEFERRED`, which Drizzle cannot say), so that two
    // buildings can swap their slots.
    unique('station_buildings_station_slot_unique').on(table.stationId, table.slotIndex),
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

/** Lets the API read every `bigint` amount as an exact JavaScript number (ADR-0004). */
export const MAX_INVENTORY_AMOUNT = Number.MAX_SAFE_INTEGER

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
     * Part of a unit that has left `amount` and is not consumed yet, in millionths (ADR-0007,
     * section 6).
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

export const asteroid = pgTable(
  'asteroid',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    templateId: text('template_id').notNull(),
    /** Where the asteroid was at `createdAt` (`asteroidPositionAt`). */
    x: integer('x').notNull(),
    y: integer('y').notNull(),
    /** In map units per hour. */
    driftX: doublePrecision('drift_x').default(0).notNull(),
    driftY: doublePrecision('drift_y').default(0).notNull(),
    remainingUnits: integer('remaining_units').notNull(),
    isDepleted: boolean('is_depleted').default(false).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('asteroid_depleted_template_idx').on(table.isDepleted, table.templateId),
    index('asteroid_depleted_updated_idx')
      .on(table.updatedAt)
      .where(sql`${table.isDepleted}`),
    check('asteroid_remaining_units_non_negative_chk', sql`${table.remainingUnits} >= 0`),
  ],
)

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
    index('scanned_asteroids_asteroid_id_idx').on(table.asteroidId),
    check('scanned_asteroids_remaining_units_non_negative_chk', sql`${table.remainingUnits} >= 0`),
  ],
)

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
    index('mining_operations_asteroid_idx').on(table.asteroidId),
    // For the rigs that came home early, in `GET /v1/map/ships`.
    index('mining_operations_completed_idx')
      .on(table.completedAt)
      .where(sql`${table.completedAt} is not null`),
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
 * `FactoryJobStatus` of `@beltwork/domain` without `pending`, which is never stored.
 * `station.repository.test.ts` checks them.
 */
export const factoryJobStatusEnum = pgEnum('factory_job_status', [
  'running',
  'blocked',
  'completed',
] as const satisfies readonly Exclude<FactoryJobStatus, 'pending'>[])

/**
 * The values of `FACTORY_BLOCKED_REASONS` of `@beltwork/domain`, written out like `account_kind`.
 */
export const factoryBlockedReasonEnum = pgEnum('factory_blocked_reason', [
  'storage_full',
  'missing_inputs',
] as const satisfies readonly FactoryBlockedReason[])

/** At most one per building (ADR-0006). */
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
     * A JSON object from resource key to thousandths of a unit, 0 to 999 (ADR-0006, section 3). A
     * line without a key has a remainder of 0.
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

export const stationConditionKindEnum = pgEnum('station_condition_kind', [
  'station_throttled',
  'storage_over_capacity',
  'resource_dry',
  'factory_blocked',
] as const satisfies readonly StationConditionKind[])

/**
 * The condition records of a station (`conditions.ts` of the domain). Only the subject columns that
 * a kind uses are set.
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
    /** When the warning was written. */
    openedAt: timestamp('opened_at', { withTimezone: true }).notNull(),
    clearedAt: timestamp('cleared_at', { withTimezone: true }),
    /** Times the condition began since `opened_at`. */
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

export const domainEvents = pgTable(
  'domain_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    /**
     * `null` for a world-scoped event. It repeats `scope_id`, so that deleting a station deletes
     * its events.
     */
    stationId: uuid('station_id').references(() => stations.id, { onDelete: 'cascade' }),
    scopeType: domainEventScopeTypeEnum('scope_type').notNull(),
    /** The station id, or `null` for the world scope. */
    scopeId: uuid('scope_id'),
    eventType: text('event_type').notNull(),
    payloadJson: jsonb('payload_json').default({}).notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    dueAt: timestamp('due_at', { withTimezone: true }).defaultNow().notNull(),
    /** Failed runs of the handler. */
    attempts: integer('attempts').default(0).notNull(),
    lastError: text('last_error'),
    /** `null` means at `due_at`. */
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }),
    /** When the last allowed attempt failed. */
    failedAt: timestamp('failed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('domain_events_pending_attempt_idx')
      .on(sql`coalesce(${table.nextAttemptAt}, ${table.dueAt})`)
      .where(sql`${table.failedAt} is null`),
    index('domain_events_station_id_idx').on(table.stationId),
    uniqueIndex('domain_events_idempotency_key_unique_idx').on(table.idempotencyKey),
    check(
      'domain_events_scope_chk',
      sql`(${table.scopeType} = 'station' and ${table.stationId} is not null and ${table.scopeId} = ${table.stationId}) or (${table.scopeType} = 'world' and ${table.stationId} is null and ${table.scopeId} is null)`,
    ),
    check('domain_events_attempts_non_negative_chk', sql`${table.attempts} >= 0`),
  ],
)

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
    index('player_journal_entries_player_type_occurred_idx').on(
      table.playerId,
      table.eventType,
      table.occurredAt,
    ),
    index('player_journal_entries_occurred_idx').on(table.occurredAt),
    index('player_journal_entries_station_occurred_idx').on(table.stationId, table.occurredAt),
  ],
)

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
  },
  (table) => [
    uniqueIndex('sessions_session_token_unique_idx').on(table.sessionToken),
    index('sessions_player_id_idx').on(table.playerId),
    index('sessions_expires_revoked_idx').on(table.expiresAt, table.revokedAt),
    index('sessions_revoked_idx')
      .on(table.revokedAt)
      .where(sql`${table.revokedAt} is not null`),
  ],
)

/** The links of the password reset emails. Using one deletes every row of its player. */
export const passwordResetTokens = pgTable(
  'password_reset_tokens',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    playerId: uuid('player_id')
      .references(() => players.id, { onDelete: 'cascade' })
      .notNull(),
    /** SHA-256 (hex), so that reading the table opens no account. */
    tokenHash: text('token_hash').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    uniqueIndex('password_reset_tokens_token_hash_unique_idx').on(table.tokenHash),
    index('password_reset_tokens_player_id_idx').on(table.playerId),
    index('password_reset_tokens_expires_idx').on(table.expiresAt),
  ],
)

/**
 * `IDEMPOTENCY_KEY_MAX_LENGTH` of `@beltwork/contracts`, written out like `account_kind`.
 * `idempotency-keys.test.ts` checks it.
 */
export const MAX_IDEMPOTENCY_KEY_LENGTH = 255

/**
 * The response of each idempotent command (`docs/route.md`), written in the transaction of the
 * command. `world.idempotency_keys.cleanup.v1` deletes old rows.
 */
export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    playerId: uuid('player_id')
      .references(() => players.id, { onDelete: 'cascade' })
      .notNull(),
    /** Unique per player. */
    key: text('key').notNull(),
    /** `"<METHOD> <path pattern>"`, for diagnostics. */
    route: text('route').notNull(),
    /** SHA-256 (hex) of the route and the parsed inputs. */
    requestHash: text('request_hash').notNull(),
    /** `json`, not `jsonb`, so that a replay sends its keys in the same order. */
    responseBody: json('response_body').notNull(),
    /** The `effectiveAt` of the command. */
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

/** Lets the API read every `bigint` amount of the ledger as an exact JavaScript number (ADR-0004). */
export const MAX_CREDIT_AMOUNT = Number.MAX_SAFE_INTEGER

const maxCreditAmount = sql.raw(String(MAX_CREDIT_AMOUNT))

/**
 * Ledger accounts (ADR-0008, section 2). A player has a `wallet` and a `transit` account. The world
 * bootstrap creates the `treasury`, one `hub` account per hub and one `contract` account per
 * issuing hub. The balance is the sum of the account's `ledger_entries`.
 */
export const accounts = pgTable(
  'accounts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    kind: accountKindEnum('kind').notNull(),
    /**
     * `null` for a system account. Deleting the player sets it to `null` and keeps the account, so
     * the ledger stays whole.
     */
    playerId: uuid('player_id').references(() => players.id, { onDelete: 'set null' }),
    /** Set for `hub` and `contract` accounts only. */
    hubId: text('hub_id').references(() => hubs.id),
    /** Whole credits. Only a system account may go below zero. */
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
 * One row per posting, append-only (ADR-0008, section 3). The triggers of migration
 * `0011_wallet_ledger` refuse an `UPDATE` or `DELETE`, and a transaction whose rows do not sum to
 * zero.
 */
export const ledgerEntries = pgTable(
  'ledger_entries',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    transactionId: uuid('transaction_id').notNull(),
    accountId: uuid('account_id')
      .references(() => accounts.id)
      .notNull(),
    kind: ledgerEntryKindEnum('kind').notNull(),
    /** Never zero. */
    amount: bigint('amount', { mode: 'number' }).notNull(),
    /** The `effectiveAt` of the command, or the instant of the change that a settle applied. */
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

/** Lets the API read every `bigint` stock as an exact JavaScript number (ADR-0004). */
export const MAX_HUB_STOCK = Number.MAX_SAFE_INTEGER

const maxHubStock = sql.raw(String(MAX_HUB_STOCK))

/**
 * One row per hub of `gameconfig/hubs.json`, never deleted. The name, the operator and the position
 * stay in the config. The hub lock locks this row (`withHubLock`).
 */
export const hubs = pgTable('hubs', {
  id: text('id').primaryKey(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
})

/**
 * The stock and the parameters last applied of each hub commodity (ADR-0009, sections 1 and 4). The
 * hub lock covers these rows. A row whose commodity left the config is kept and not traded.
 */
export const hubCommodities = pgTable(
  'hub_commodities',
  {
    hubId: text('hub_id')
      .references(() => hubs.id)
      .notNull(),
    resourceId: text('resource_id').notNull(),
    /** It may lie above `max_stock` after a retune. */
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
 * What happened to a hub stock, in commit order: one row per trade line and one `retune` row per
 * change of parameters (ADR-0009, section 4). The spot price is stored, so a change of parameters
 * does not rewrite the past. No column names a player or a station.
 */
export const hubTrades = pgTable(
  'hub_trades',
  {
    /** The order of the commits that moved the stock. */
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    hubId: text('hub_id').notNull(),
    resourceId: text('resource_id').notNull(),
    kind: hubTradeKindEnum('kind').notNull(),
    /** Zero for a `retune`. */
    quantity: bigint('quantity', { mode: 'number' }).notNull(),
    /** Before commission. Zero for a `retune`. */
    totalCredits: bigint('total_credits', { mode: 'number' }).notNull(),
    /** Unchanged by a `retune`. */
    stockAfter: bigint('stock_after', { mode: 'number' }).notNull(),
    /** Under the old parameters. `null` for a trade. */
    spotPriceBefore: doublePrecision('spot_price_before'),
    /** Under the parameters in force after the row. */
    spotPriceAfter: doublePrecision('spot_price_after').notNull(),
    /** The parameters that a `retune` replaced. `null` for a trade. */
    previousTargetStock: bigint('previous_target_stock', { mode: 'number' }),
    previousMaxStock: bigint('previous_max_stock', { mode: 'number' }),
    previousBasePrice: bigint('previous_base_price', { mode: 'number' }),
    previousElasticity: doublePrecision('previous_elasticity'),
    previousSpread: doublePrecision('previous_spread'),
    previousHubBuys: boolean('previous_hub_buys'),
    /** Never before the time of the commodity's previous row, so time order is commit order. */
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    foreignKey({
      name: 'hub_trades_hub_commodity_fk',
      columns: [table.hubId, table.resourceId],
      foreignColumns: [hubCommodities.hubId, hubCommodities.resourceId],
    }),
    /** For the price history. */
    index('hub_trades_hub_resource_occurred_idx').on(
      table.hubId,
      table.resourceId,
      table.occurredAt,
      table.id,
    ),
    /** Finds the first `retune` of a commodity, which gives the seed price, with one entry. */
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
 * What a player asks the others for (ADR-0023). Without `sent_at` it is open. Once sent, the crate is
 * on its way until `received_at`. The station lock of the receiver covers a row, and the send also
 * holds the one of the sender. Sent rows are never deleted: they are the source of the belt
 * reputation and of the wait for the next request.
 */
export const helpRequests = pgTable(
  'help_requests',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    /** Who receives the crate. */
    playerId: uuid('player_id').references(() => players.id, { onDelete: 'set null' }),
    resources: jsonb('resources').$type<{ resource_key: string; amount: number }[]>().notNull(),
    /** The belt reputation that the sender gets. */
    reputation: bigint('reputation', { mode: 'number' }).notNull(),
    requestedAt: timestamp('requested_at', { withTimezone: true }).notNull(),
    /** Nobody can send the crate from then on. */
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    senderPlayerId: uuid('sender_player_id').references(() => players.id, { onDelete: 'set null' }),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    arriveAt: timestamp('arrive_at', { withTimezone: true }),
    receivedAt: timestamp('received_at', { withTimezone: true }),
  },
  (table) => [
    // The open requests, which the map reads. The station lock keeps a player to one at a time.
    index('help_requests_open_idx')
      .on(table.playerId, table.expiresAt)
      .where(sql`${table.sentAt} is null`),
    // The crates on their way, which every settle reads.
    index('help_requests_incoming_idx')
      .on(table.playerId)
      .where(sql`${table.sentAt} is not null and ${table.receivedAt} is null`),
    // The requests of a player's day.
    index('help_requests_player_requested_idx').on(table.playerId, table.requestedAt),
    index('help_requests_sender_idx').on(table.senderPlayerId),
    check('help_requests_reputation_chk', sql`${table.reputation} >= 0`),
    check(
      'help_requests_sent_chk',
      sql`(${table.sentAt} is null) = (${table.arriveAt} is null) and (${table.sentAt} is not null or (${table.senderPlayerId} is null and ${table.receivedAt} is null)) and ${table.arriveAt} >= ${table.sentAt} and ${table.sentAt} < ${table.expiresAt}`,
    ),
    check('help_requests_expiry_chk', sql`${table.expiresAt} > ${table.requestedAt}`),
  ],
)

/**
 * Freighter trips to a hub (ADR-0009, section 5), to the cycler of a contract week (ADR-0011,
 * section 7) or to the station that gets a help crate (ADR-0023), exactly one of the three. The station lock covers the rows. Everything but the phase is
 * fixed at the commit.
 */
export const tradeTrips = pgTable(
  'trade_trips',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    stationId: uuid('station_id')
      .references(() => stations.id, { onDelete: 'cascade' })
      .notNull(),
    /** `null` for a trip to the cycler or to a station. */
    hubId: text('hub_id').references(() => hubs.id),
    /** For a trip to the cycler only. */
    contractWeekId: uuid('contract_week_id').references(() => contractWeeks.id),
    /** For a trip with a help crate only. */
    helpRequestId: uuid('help_request_id').references(() => helpRequests.id),
    /** Where the freighter meets the cycler or the station. `null` for a trip to a hub. */
    meetX: doublePrecision('meet_x'),
    meetY: doublePrecision('meet_y'),
    phase: tradeTripPhaseEnum('phase').notNull(),
    /** The commit's effective time. */
    launchedAt: timestamp('launched_at', { withTimezone: true }).notNull(),
    /** The freighter reaches the hub or meets the cycler. */
    arriveAt: timestamp('arrive_at', { withTimezone: true }).notNull(),
    /** The freighter is home. */
    returnAt: timestamp('return_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('trade_trips_station_active_idx')
      .on(table.stationId)
      .where(sql`${table.phase} <> 'completed'`),
    // For `GET /v1/trade/trips`.
    index('trade_trips_station_launched_idx').on(table.stationId, table.launchedAt, table.id),
    // The target of `trade_trip_lines_trip_week_fk`.
    uniqueIndex('trade_trips_id_contract_week_unique_idx').on(table.id, table.contractWeekId),
    check(
      'trade_trips_destination_chk',
      sql`num_nonnulls(${table.hubId}, ${table.contractWeekId}, ${table.helpRequestId}) = 1`,
    ),
    check(
      'trade_trips_meeting_point_chk',
      sql`(${table.meetX} is null) = (${table.hubId} is not null) and (${table.meetY} is null) = (${table.hubId} is not null)`,
    ),
    // The return leg from the cycler starts at the meeting point, so it may differ from the
    // outbound leg.
    check(
      'trade_trips_legs_chk',
      sql`${table.arriveAt} >= ${table.launchedAt} and ${table.returnAt} >= ${table.arriveAt} and (${table.hubId} is null or ${table.returnAt} - ${table.arriveAt} = ${table.arriveAt} - ${table.launchedAt})`,
    ),
  ],
)

/**
 * One line per resource, with the amount that the commit fixed. The release at `arrive_at` is
 * computed from the lines alone.
 */
export const tradeTripLines = pgTable(
  'trade_trip_lines',
  {
    tripId: uuid('trip_id')
      .references(() => tradeTrips.id, { onDelete: 'cascade' })
      .notNull(),
    resourceId: text('resource_id').notNull(),
    side: tradeSideEnum('side').notNull(),
    /** For a delivery only. */
    contractId: uuid('contract_id'),
    /** It exists for the two composite foreign keys that tie the contract to the trip's week. */
    contractWeekId: uuid('contract_week_id'),
    quantity: bigint('quantity', { mode: 'number' }).notNull(),
    /** Before commission, or the reward of a delivery. Zero for a help crate. */
    totalCredits: bigint('total_credits', { mode: 'number' }).notNull(),
    /** Zero but for a sale. */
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
    // As text: PostgreSQL refuses a literal of an enum value in the transaction that adds it, and the
    // migrations of a new database run in one.
    check(
      'trade_trip_lines_contract_chk',
      sql`(${table.side}::text = 'deliver') = (${table.contractId} is not null)`,
    ),
    check(
      'trade_trip_lines_contract_week_chk',
      sql`(${table.contractId} is null) = (${table.contractWeekId} is null)`,
    ),
    // A trip to a hub has no week, so it can carry no delivery line.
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
 * One row per player and UTC day with a connection (ADR-0011, section 5), written by the
 * authentication step. The rows of the seven days before a contract week size its contracts.
 */
export const playerConnectionDays = pgTable(
  'player_connection_days',
  {
    playerId: uuid('player_id')
      .references(() => players.id, { onDelete: 'cascade' })
      .notNull(),
    day: date('day', { mode: 'string' }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.playerId, table.day] }),
    // The count of a week reads a range of days.
    index('player_connection_days_day_idx').on(table.day),
  ],
)

/**
 * One row per ISO week in UTC that has contracts (ADR-0011, section 2), never changed or deleted.
 * The path of the cycler is stored, so a later change of the config moves no cycler. The cycler
 * lock locks this row (`withCyclerLock`).
 */
export const contractWeeks = pgTable(
  'contract_weeks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    opensAt: timestamp('opens_at', { withTimezone: true }).notNull(),
    closesAt: timestamp('closes_at', { withTimezone: true }).notNull(),
    entryX: doublePrecision('entry_x').notNull(),
    entryY: doublePrecision('entry_y').notNull(),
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
 * One row per contract week, and one per template in the weeks before ADR-0022, never deleted. Only a delivery
 * commit changes `committed_units` and `filled_at`, under the cycler lock.
 */
export const contracts = pgTable(
  'contracts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    contractWeekId: uuid('contract_week_id')
      .references(() => contractWeeks.id)
      .notNull(),
    /** The issuing hub. */
    hubId: text('hub_id')
      .references(() => hubs.id)
      .notNull(),
    resourceId: text('resource_id').notNull(),
    rewardPerUnit: bigint('reward_per_unit', { mode: 'number' }).notNull(),
    /** `floor(budget_credits / reward_per_unit)` */
    demandUnits: bigint('demand_units', { mode: 'number' }).notNull(),
    /** `floor(base_budget_credits * active_player_days / 7)` */
    budgetCredits: bigint('budget_credits', { mode: 'number' }).notNull(),
    /** Over the seven UTC days before the week, at least the floor of the config. */
    activePlayerDays: integer('active_player_days').notNull(),
    committedUnits: bigint('committed_units', { mode: 'number' }).default(0).notNull(),
    /** `null` while the contract is not full. */
    filledAt: timestamp('filled_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('contracts_week_hub_resource_unique_idx').on(
      table.contractWeekId,
      table.hubId,
      table.resourceId,
    ),
    // For the predecessor of a template.
    index('contracts_hub_resource_idx').on(table.hubId, table.resourceId),
    // The target of `trade_trip_lines_contract_week_fk`.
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
 * The leaderboard rows of a contract (ADR-0011, section 8). Deleting the player keeps the row, so
 * the contributions still sum to `committed_units`.
 */
export const contractContributions = pgTable(
  'contract_contributions',
  {
    contractId: uuid('contract_id')
      .references(() => contracts.id)
      .notNull(),
    playerId: uuid('player_id').references(() => players.id, { onDelete: 'set null' }),
    units: bigint('units', { mode: 'number' }).notNull(),
    /** This player's latest delivery. */
    reachedAt: timestamp('reached_at', { withTimezone: true }).notNull(),
    /** Points for a place at the top, written once, when the next week is created (ADR-0022). */
    reputationBonus: bigint('reputation_bonus', { mode: 'number' }).default(0).notNull(),
  },
  (table) => [
    uniqueIndex('contract_contributions_contract_player_unique_idx').on(
      table.contractId,
      table.playerId,
    ),
    // For the reputation and the closed contracts of a player, and the deletion of an account.
    index('contract_contributions_player_idx').on(table.playerId),
    // The leaderboard order.
    index('contract_contributions_leaderboard_idx').on(
      table.contractId,
      table.units.desc(),
      table.reachedAt,
      table.playerId,
    ),
    check('contract_contributions_units_chk', sql`${table.units} between 1 and ${maxHubStock}`),
    check('contract_contributions_reputation_bonus_chk', sql`${table.reputationBonus} >= 0`),
  ],
)

/**
 * The read model of the leaderboard (ADR-0012), covered by the station lock. Every settle writes the
 * net worth from the state it saves. The reputation is the sum of the player's contract contributions
 * and bonuses and of the help crates they sent (ADR-0023), written by the deliveries, the sent crates
 * and the award of the bonuses (ADR-0022), which takes no
 * station lock. The world bootstrap counts every row again, since a change of the config changes
 * every value.
 */
export const stationNetWorth = pgTable(
  'station_net_worth',
  {
    stationId: uuid('station_id')
      .primaryKey()
      .references(() => stations.id, { onDelete: 'cascade' }),
    playerId: uuid('player_id')
      .references(() => players.id, { onDelete: 'cascade' })
      .notNull(),
    /** The sum of the four parts, at most `Number.MAX_SAFE_INTEGER`. */
    netWorth: bigint('net_worth', { mode: 'number' }).notNull(),
    credits: bigint('credits', { mode: 'number' }).notNull(),
    inventoryCredits: bigint('inventory_credits', { mode: 'number' }).notNull(),
    freighterCargoCredits: bigint('freighter_cargo_credits', { mode: 'number' }).notNull(),
    buildingsCredits: bigint('buildings_credits', { mode: 'number' }).notNull(),
    marsReputation: bigint('mars_reputation', { mode: 'number' }).default(0).notNull(),
    moonReputation: bigint('moon_reputation', { mode: 'number' }).default(0).notNull(),
    /** For the help crates sent (ADR-0023). */
    beltReputation: bigint('belt_reputation', { mode: 'number' }).default(0).notNull(),
    /** All reputations at `reputation.score_per_point` of the config. */
    reputationScore: bigint('reputation_score', { mode: 'number' }).default(0).notNull(),
    /** What the leaderboard ranks. The database keeps it, so no writer can forget a part. */
    score: bigint('score', { mode: 'number' })
      .generatedAlwaysAs(sql`least(net_worth + reputation_score, ${maxCreditAmount})`)
      .notNull(),
    /** The `last_simulated_at` of the state whose net worth the row counts. */
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    uniqueIndex('station_net_worth_player_id_unique_idx').on(table.playerId),
    // `NULLS FIRST` is what `ORDER BY score DESC` means. With `NULLS LAST` the planner would
    // sort the whole table.
    index('station_net_worth_score_idx').on(table.score.desc().nullsFirst(), table.playerId),
    check(
      'station_net_worth_parts_chk',
      sql`${table.credits} between 0 and ${maxCreditAmount}
        and ${table.inventoryCredits} between 0 and ${maxCreditAmount}
        and ${table.freighterCargoCredits} between 0 and ${maxCreditAmount}
        and ${table.buildingsCredits} between 0 and ${maxCreditAmount}
        and ${table.netWorth} = least(${table.credits} + ${table.inventoryCredits}
          + ${table.freighterCargoCredits} + ${table.buildingsCredits}, ${maxCreditAmount})`,
    ),
    check(
      'station_net_worth_reputation_chk',
      sql`${table.marsReputation} >= 0 and ${table.moonReputation} >= 0 and ${table.beltReputation} >= 0
        and ${table.reputationScore} between 0 and ${maxCreditAmount}`,
    ),
  ],
)

/**
 * The world chat. A message is never changed. Posts run one at a time (`AdvisoryLockKey.chatPost`),
 * so `id` grows in the order in which the messages become visible and works as the cursor of a
 * reader.
 */
export const chatMessages = pgTable(
  'chat_messages',
  {
    id: bigint('id', { mode: 'number' }).generatedAlwaysAsIdentity().primaryKey(),
    /**
     * Without a foreign key: it stays when the player is deleted, so that their messages stay hidden
     * from those who blocked them. `null` on messages from before it did.
     */
    playerId: uuid('player_id'),
    /** The name when they posted, so a rename leaves the conversation readable. */
    authorName: text('author_name').notNull(),
    /** Plain text on one line. */
    body: text('body').notNull(),
    /** The injected clock's time, not the database's `now`. */
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    // For the deletion of a player, and for a block.
    index('chat_messages_player_sent_at_idx').on(table.playerId, table.sentAt),
    // For the cleanup.
    index('chat_messages_sent_at_idx').on(table.sentAt),
    check('chat_messages_body_chk', sql`char_length(${table.body}) between 1 and 280`),
  ],
)

/**
 * Where each player who ever sent a chat message stands with the pace limit and the bans. The row
 * is locked while it changes, so simultaneous posts of a player count one after the other.
 */
export const chatStandings = pgTable('chat_standings', {
  playerId: uuid('player_id')
    .references(() => players.id, { onDelete: 'cascade' })
    .primaryKey(),
  /** The player's latest messages, posted or not: `CHAT_POST_MAX` at most. */
  recentAttempts: timestamp('recent_attempts', { withTimezone: true })
    .array()
    .default(sql`'{}'::timestamptz[]`)
    .notNull(),
  /** Bans in a row, which set the length of the next one. */
  banCount: integer('ban_count').default(0).notNull(),
  /** End of the last ban, `null` for a player who never had one. */
  bannedUntil: timestamp('banned_until', { withTimezone: true }),
  /** When the publisher last stopped the player from posting, `null` for never, or once lifted. */
  suspendedAt: timestamp('suspended_at', { withTimezone: true }),
  /** End of that suspension, `null` when only the publisher ends it. */
  suspendedUntil: timestamp('suspended_until', { withTimezone: true }),
})

/** Players whose chat messages a player does not want to see. */
export const chatBlocks = pgTable(
  'chat_blocks',
  {
    playerId: uuid('player_id')
      .references(() => players.id, { onDelete: 'cascade' })
      .notNull(),
    /** Without a foreign key, like the author of a message. */
    blockedPlayerId: uuid('blocked_player_id').notNull(),
    /** The name on their latest message at that time. */
    blockedName: text('blocked_name').notNull(),
    blockedAt: timestamp('blocked_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.playerId, table.blockedPlayerId] }),
    check('chat_blocks_not_self_chk', sql`${table.playerId} <> ${table.blockedPlayerId}`),
  ],
)

/**
 * One per message and player who reported it. It copies the message, which the publisher may read
 * after its deletion.
 */
export const chatReports = pgTable(
  'chat_reports',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    /** Without a foreign key, since the message may be deleted first. */
    messageId: bigint('message_id', { mode: 'number' }).notNull(),
    /** `null` once the player who reported is deleted. */
    reporterId: uuid('reporter_id').references(() => players.id, { onDelete: 'set null' }),
    /** Without a foreign key, like the author of a message. */
    reportedPlayerId: uuid('reported_player_id'),
    authorName: text('author_name').notNull(),
    body: text('body').notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull(),
    reason: text('reason').$type<ChatReportReason>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    /** SHA-256 of the token in the publisher's email, `null` for a report that sent none. */
    tokenHash: text('token_hash'),
  },
  (table) => [
    uniqueIndex('chat_reports_message_reporter_uq').on(table.messageId, table.reporterId),
    uniqueIndex('chat_reports_token_hash_uq').on(table.tokenHash),
    // For the deletion of a player.
    index('chat_reports_reporter_idx').on(table.reporterId),
    index('chat_reports_reported_player_idx').on(table.reportedPlayerId),
    // For the cleanup.
    index('chat_reports_created_at_idx').on(table.createdAt),
  ],
)

/**
 * The players that the bots process plays. This table is the only place that tells a bot from a
 * player: no public route reads it.
 */
export const botPlayers = pgTable(
  'bot_players',
  {
    playerId: uuid('player_id')
      .references(() => players.id, { onDelete: 'cascade' })
      .primaryKey(),
    profileId: text('profile_id').notNull(),
    status: botStatusEnum('status').default('active').notNull(),
    /** Drawn at its creation from its profile. */
    chats: boolean('chats').notNull(),
    /** `null` before the model wrote it. */
    character: jsonb('character').$type<BotCharacter>(),
    memory: text('memory').default('').notNull(),
    /** The last valid strategy, or `null` before the first one. */
    strategy: jsonb('strategy'),
    lastChatMessageId: bigint('last_chat_message_id', { mode: 'number' }),
    /** `null` once it is retired. */
    nextSessionAt: timestamp('next_session_at', { withTimezone: true }),
    nextSessionMinutes: integer('next_session_minutes'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    retiredAt: timestamp('retired_at', { withTimezone: true }),
    /** `real_players_joined` or `daily_replacement`. */
    retiredReason: text('retired_reason'),
  },
  (table) => [index('bot_players_status_next_session_idx').on(table.status, table.nextSessionAt)],
)

/** For the operator. Deleted after `ai.log_retention_days`. */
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
    /** Of a `failed` session. */
    error: text('error'),
  },
  (table) => [
    index('bot_sessions_player_started_idx').on(table.playerId, table.startedAt),
    index('bot_sessions_started_idx').on(table.startedAt),
  ],
)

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

/** When a player first saw a deal of `gameconfig/shop.json`, and when it ends for them. */
export const shopOffers = pgTable(
  'shop_offers',
  {
    playerId: uuid('player_id')
      .references(() => players.id, { onDelete: 'cascade' })
      .notNull(),
    dealId: text('deal_id').notNull(),
    shownAt: timestamp('shown_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({ name: 'shop_offers_pkey', columns: [table.playerId, table.dealId] }),
    check('shop_offers_interval_chk', sql`${table.endsAt} > ${table.shownAt}`),
  ],
)

/** The last daily gift of each player, written under the station lock. */
export const dailyGifts = pgTable(
  'daily_gifts',
  {
    playerId: uuid('player_id')
      .references(() => players.id, { onDelete: 'cascade' })
      .primaryKey(),
    claimedAt: timestamp('claimed_at', { withTimezone: true }).notNull(),
    credits: integer('credits').notNull(),
    resources: jsonb('resources').$type<{ resource_key: string; amount: number }[]>().notNull(),
  },
  (table) => [check('daily_gifts_credits_non_negative_chk', sql`${table.credits} >= 0`)],
)

/**
 * One row per checkout (ADR-0016), written under the player's station lock. It is a record of a
 * payment, so it outlives its player. No card or billing data is stored: the payment provider
 * keeps it.
 */
export const purchases = pgTable(
  'purchases',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    playerId: uuid('player_id').references(() => players.id, { onDelete: 'set null' }),
    /** Of a deal or of the VIP subscription, whose contents are empty. */
    productId: text('product_id').notNull(),
    /**
     * The name, contents and price at checkout, so a later config change alters no order. The price is
     * that of the web: Apple and Google set and charge their own.
     */
    productName: text('product_name').notNull(),
    credits: bigint('credits', { mode: 'number' }).notNull(),
    resources: jsonb('resources').$type<{ resource_key: string; amount: number }[]>().notNull(),
    amountCents: integer('amount_cents').notNull(),
    currency: text('currency').notNull(),
    status: purchaseStatusEnum('status').default('open').notNull(),
    store: shopStoreEnum('store').default('web').notNull(),
    /**
     * Of a deal bought in a phone app: Apple's transaction or Google's purchase token. A subscription
     * keeps its own id in `vip_subscriptions`.
     */
    storeTransactionId: text('store_transaction_id'),
    /** Paid with the test money of Apple or Google. */
    isTest: boolean('is_test').default(false).notNull(),
    /** Stripe's. `null` until it has answered. */
    checkoutSessionId: text('checkout_session_id'),
    /** Opens the payment form in the player's browser. */
    checkoutClientSecret: text('checkout_client_secret'),
    /** The provider's payment, which a refund names. */
    paymentId: text('payment_id'),
    /** When the buyer last asked for the delivery right away, before they paid. */
    deliveryRequestedAt: timestamp('delivery_requested_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    /** Of the page the buyer paid on, for the email that confirms it. `null` when none is sent. */
    language: text('language').$type<Language>(),
    /** When the provider closes an unpaid checkout. */
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    /** When the contents reached the station. */
    paidAt: timestamp('paid_at', { withTimezone: true }),
  },
  (table) => [
    index('purchases_player_idx').on(table.playerId, table.productId),
    uniqueIndex('purchases_unfinished_unique_idx')
      .on(table.playerId, table.productId)
      .where(sql`${table.status} in ('open', 'processing')`),
    uniqueIndex('purchases_checkout_session_unique_idx').on(table.checkoutSessionId),
    uniqueIndex('purchases_store_transaction_unique_idx').on(table.store, table.storeTransactionId),
    index('purchases_payment_idx').on(table.paymentId),
    check('purchases_amount_positive_chk', sql`${table.amountCents} > 0`),
    check('purchases_credits_non_negative_chk', sql`${table.credits} >= 0`),
    check(
      'purchases_paid_at_status_chk',
      sql`(${table.paidAt} is not null) = (${table.status} in ('paid', 'refunded'))`,
    ),
  ],
)

/** `past_due`: a renewal was not paid, and the provider still tries. `cancelled`: it will not renew. */
export const vipSubscriptionStatusEnum = pgEnum('vip_subscription_status', [
  'active',
  'past_due',
  'cancelled',
  'ended',
])

/**
 * The VIP subscriptions as the payment provider last reported them (ADR-0016). A subscription is a
 * record of payments, so it outlives its player.
 */
export const vipSubscriptions = pgTable(
  'vip_subscriptions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    playerId: uuid('player_id').references(() => players.id, { onDelete: 'set null' }),
    /** The checkout that opened it. */
    purchaseId: uuid('purchase_id')
      .references(() => purchases.id)
      .notNull(),
    store: shopStoreEnum('store').default('web').notNull(),
    /** The provider's ids. */
    subscriptionId: text('subscription_id').notNull(),
    customerId: text('customer_id'),
    /** Of the last paid period, which a refund names. */
    paymentId: text('payment_id'),
    status: vipSubscriptionStatusEnum('status').notNull(),
    /** The end of the last paid period, or `null` when it was refunded or never paid. */
    paidUntil: timestamp('paid_until', { withTimezone: true }),
    /** Rises with every write, so an answer read before another one was stored is not. */
    revision: integer('revision').default(1).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    index('vip_subscriptions_player_idx').on(table.playerId, table.createdAt),
    uniqueIndex('vip_subscriptions_purchase_unique_idx').on(table.purchaseId),
    uniqueIndex('vip_subscriptions_subscription_unique_idx').on(table.subscriptionId),
    index('vip_subscriptions_payment_idx').on(table.paymentId),
  ],
)

/**
 * Analytics (ADR-0021). These tables have no foreign key on purpose: their rows outlive the player,
 * and a write of them never waits for a lock of the game. Only `infra/analytics.ts` writes them, and
 * no route reads them. The views of the `analytics` schema read them.
 */

/** Where a player plays. A browser on a phone is not one of the apps. */
export const analyticsPlatforms = ['web_desktop', 'web_phone', 'android', 'ios'] as const

/** What a player is worth, the highest that applies. */
export const analyticsStatuses = ['guest', 'registered', 'paid_once', 'subscribed'] as const

export const analyticsPlayers = pgTable(
  'analytics_players',
  {
    /** Random, and shown nowhere in the game. */
    id: uuid('id').defaultRandom().primaryKey(),
    /** `null` once the player is deleted: nothing then leads from the statistics to the person. */
    playerId: uuid('player_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    firstPlatform: text('first_platform', { enum: analyticsPlatforms }),
    lastActivityAt: timestamp('last_activity_at', { withTimezone: true }),
    registeredAt: timestamp('registered_at', { withTimezone: true }),
    firstPaidAt: timestamp('first_paid_at', { withTimezone: true }),
    firstSubscribedAt: timestamp('first_subscribed_at', { withTimezone: true }),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    /** When the journal was last read for milestones. `null` reads all of it. */
    milestonesReadAt: timestamp('milestones_read_at', { withTimezone: true }),
  },
  (table) => [uniqueIndex('analytics_players_player_unique_idx').on(table.playerId)],
)

/** One stretch of play on one platform. A longer pause than `PLAY_SESSION_GAP_MS` starts a new one. */
export const analyticsSessions = pgTable(
  'analytics_sessions',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    analyticsPlayerId: uuid('analytics_player_id').notNull(),
    platform: text('platform', { enum: analyticsPlatforms }).notNull(),
    /** At the last activity. */
    status: text('status', { enum: analyticsStatuses }).notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    lastActivityAt: timestamp('last_activity_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    index('analytics_sessions_player_started_idx').on(table.analyticsPlayerId, table.startedAt),
    index('analytics_sessions_last_activity_idx').on(table.lastActivityAt),
  ],
)

/** How far a station had come at the end of a UTC day with play. */
export const analyticsPlayerDays = pgTable(
  'analytics_player_days',
  {
    analyticsPlayerId: uuid('analytics_player_id').notNull(),
    day: date('day', { mode: 'string' }).notNull(),
    netWorth: bigint('net_worth', { mode: 'number' }).notNull(),
    credits: bigint('credits', { mode: 'number' }).notNull(),
    /** The sum of the levels of all buildings. */
    buildingLevels: integer('building_levels').notNull(),
  },
  (table) => [primaryKey({ columns: [table.analyticsPlayerId, table.day] })],
)

/** The milestones of the current config, in the order a player meets them. */
export const analyticsMilestones = pgTable('analytics_milestones', {
  milestone: text('milestone').primaryKey(),
  step: integer('step').notNull(),
  title: text('title').notNull(),
})

/** When a player first reached a milestone. */
export const analyticsPlayerMilestones = pgTable(
  'analytics_player_milestones',
  {
    analyticsPlayerId: uuid('analytics_player_id').notNull(),
    milestone: text('milestone').notNull(),
    reachedAt: timestamp('reached_at', { withTimezone: true }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.analyticsPlayerId, table.milestone] })],
)

/** The lines of the freighter trips, with their trader, which `hub_trades` does not name. */
export const analyticsTrades = pgTable(
  'analytics_trades',
  {
    tripId: uuid('trip_id').notNull(),
    resourceId: text('resource_id').notNull(),
    analyticsPlayerId: uuid('analytics_player_id').notNull(),
    /** `null` for a delivery to the cycler. */
    hubId: text('hub_id'),
    side: tradeSideEnum('side').notNull(),
    quantity: bigint('quantity', { mode: 'number' }).notNull(),
    totalCredits: bigint('total_credits', { mode: 'number' }).notNull(),
    tradedAt: timestamp('traded_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.tripId, table.resourceId] }),
    index('analytics_trades_traded_idx').on(table.tradedAt),
  ],
)

/**
 * The purchases of deleted players, whose rows of `purchases` name nobody any more. By day and
 * without the id of the purchase, so that the payment does not lead back to the player.
 */
export const analyticsDeletedPurchases = pgTable('analytics_deleted_purchases', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  analyticsPlayerId: uuid('analytics_player_id').notNull(),
  productId: text('product_id').notNull(),
  store: shopStoreEnum('store').notNull(),
  status: purchaseStatusEnum('status').notNull(),
  amountCents: integer('amount_cents').notNull(),
  currency: text('currency').notNull(),
  paidOn: date('paid_on', { mode: 'string' }).notNull(),
})
