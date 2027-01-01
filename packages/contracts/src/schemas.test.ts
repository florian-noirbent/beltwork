import { describe, expect, it } from 'vitest'
import {
  accountSettingsRequestSchema,
  COMMANDER_PORTRAIT_COUNT,
  loginRequestSchema,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  sessionBootstrapResponseSchema,
  type AuthenticatedSessionResponse,
} from './auth.js'
import {
  catalogBlueprintLineSchema,
  catalogIdSchema,
  catalogResponseSchema,
  type CatalogResponse,
} from './catalog.js'
import {
  entityIdSchema,
  isoDateTimeSchema,
  notModifiedResponseSchema,
  requestUuidSchema,
} from './common.js'
import { apiErrorResponseSchema, apiErrorSchema } from './errors.js'
import {
  contractDemandLimitErrorSchema,
  contractsQuerySchema,
  contractsResponseSchema,
  cyclerOutOfReachErrorSchema,
  deliveryQuoteRequestSchema,
  type ContractsResponse,
} from './contract.js'
import {
  freighterTripSchema,
  hubStockLimitErrorSchema,
  zeroProceedsErrorSchema,
  priceMovedErrorSchema,
  tradeQuoteRequestSchema,
  tradeTripRequestSchema,
  tradeTripSchema,
  type DeliveryTripResponse,
  type TradeTripResponse,
} from './trade.js'
import {
  DEFAULT_HUB_PRICE_HISTORY_RANGE,
  HUB_MARKET_STATS_WINDOW_MS,
  HUB_PRICE_HISTORY_RANGE_VALUES,
  HUB_PRICE_HISTORY_RANGES,
  hubCommoditySchema,
  hubPriceHistoryQuerySchema,
  hubPriceHistoryResponseSchema,
  hubPricePointSchema,
  hubSchema,
  hubsResponseSchema,
  hubTradeDockSchema,
  type HubPriceHistoryResponse,
  type Hub,
  type HubCommodity,
  type HubTradeDock,
} from './hub.js'
import {
  JOURNAL_EVENT_TYPE_REGISTRY,
  JOURNAL_EVENT_TYPES,
  journalEventsQuerySchema,
  journalEventsResponseSchema,
  journalEventTypeSchema,
} from './journal.js'
import {
  walletEntriesQuerySchema,
  walletEntriesResponseSchema,
  walletEntrySchema,
  walletResponseSchema,
  type WalletEntry,
} from './wallet.js'
import {
  NET_WORTH_LEADERBOARD_TOP_SIZE,
  netWorthLeaderboardResponseSchema,
  type NetWorthLeaderboardResponse,
} from './leaderboard.js'
import { objectivesResponseSchema, type ObjectivesResponse } from './objectives.js'
import { mapQuerySchema, mapSnapshotResponseSchema, type MapSnapshotResponse } from './map.js'
import { startMiningOperationRequestSchema } from './mining.js'
import { startProductionRequestSchema } from './production.js'
import {
  createStationBuildingRequestSchema,
  stationSnapshotResponseSchema,
  type StationSnapshotResponse,
} from './station.js'

const stationSnapshot: StationSnapshotResponse = {
  id: '0f5f1c1e-6a51-4f0a-9d7e-2b8f1a3c4d5e',
  x: 1234,
  y: 5678,
  course: null,
  inventory: [{ resource_key: 'metals', amount: 100 }],
  buildings: [
    {
      id: '1a2b3c4d-5e6f-4a1b-8c2d-3e4f5a6b7c8d',
      building_type: 'mining_docks',
      level: 1,
      status: 'upgrading',
      upgrade_started_at: '2026-12-13T09:55:45.000Z',
      upgrade_finish_at: '2026-12-13T10:01:00.000Z',
      slot_index: 1,
      factory_job: null,
      next_level: {
        level: 2,
        cost: [{ resource_key: 'metals', amount: 136 }],
        duration_sec: 315,
        unmet_prerequisites: [],
        effects: [{ kind: 'power_generation_w', current: 120_000, next: 153_600 }],
        life_support_gate: null,
      },
    },
    {
      id: '4d5e6f7a-8b9c-4d4e-9f5a-6b7c8d9e0f1a',
      building_type: 'refinery',
      level: 3,
      status: 'idle',
      upgrade_started_at: null,
      upgrade_finish_at: null,
      slot_index: 3,
      factory_job: {
        blueprint_id: 'refine_metal_plates',
        status: 'running',
        blocked_reason: null,
        target_cycles: null,
        cycles_completed: 2,
        cycle_started_at: '2026-12-13T10:00:00.000Z',
        cycle_finish_at: '2026-12-13T10:00:47.832Z',
        slowdown_reason: null,
      },
      next_level: null,
    },
  ],
  buildable_buildings: [
    {
      id: 'refinery',
      name: 'Refinery',
      cost: [{ resource_key: 'metals', amount: 70 }],
      duration_sec: 200,
      unmet_prerequisites: [{ building_type: 'life_support', level: 1, current_level: 0 }],
    },
  ],
  mining_rig_capacity: 1,
  docks_mining_rate_units_per_min: 65.4,
  mining_rig: { cargo_units: 600, move_speed_units_per_min: 300 },
  freighter_capacity: 1,
  drift: null,
  construction_queue: { capacity: 0, jobs: [] },
  mining_queue: { capacity: 0, trips: [] },
  active_mining_operations: [
    {
      id: '2b3c4d5e-6f7a-4b2c-9d3e-4f5a6b7c8d9e',
      asteroid_id: '3c4d5e6f-7a8b-4c3d-8e4f-5a6b7c8d9e0f',
      status: 'returning',
      started_at: '2026-12-13T10:00:00.000Z',
      phase_started_at: '2026-12-13T10:00:00.000Z',
      phase_finish_at: '2026-12-13T10:05:00.000Z',
      return_origin_progress: 0.5,
      quantity: 40,
      quantity_target: 600,
      cargo_capacity: 600,
      estimated_asteroid_remaining_units: null,
      asteroid_remaining_units_at_launch: 900,
      mining_rate_units_per_min: 75.21,
      travel_ms: 240_000,
    },
  ],
  status: {
    power: { generation_w: 120_000, demand_w: 49_000, factor_permille: 1000 },
    heat: { production_mhps: 6_500, dissipation_mhps: 3_600, factor_permille: 553 },
    storage: { used_cm3: 80_000, capacity_cm3: 60_000_000, over_capacity: false },
    burned_resources: [
      {
        resource_key: 'water',
        rate_millionths_per_ms: 80,
        dry: false,
        dry_at: '2026-12-13T10:20:50.000Z',
      },
    ],
    life_support_dry: false,
    efficiency_permille: 553,
    slowdown_reason: 'too_hot',
    allowed_factory_level: 3,
  },
  next_change_at: '2026-12-13T10:05:00.000Z',
  tier: {
    tier: 1,
    name: 'Outpost',
    total_levels: 4,
    min_total_levels: 0,
    next: { name: 'Settlement', min_total_levels: 12 },
  },
}

describe('startProductionRequestSchema', () => {
  it('accepts a continuous job and a batch of at least one cycle', () => {
    expect(
      startProductionRequestSchema.parse({
        blueprint_id: 'refine_metal_plates',
        mode: 'continuous',
      }),
    ).toEqual({ blueprint_id: 'refine_metal_plates', mode: 'continuous' })
    expect(
      startProductionRequestSchema.parse({
        blueprint_id: 'refine_metal_plates',
        mode: 'batch',
        batch_count: 3,
      }),
    ).toEqual({ blueprint_id: 'refine_metal_plates', mode: 'batch', batch_count: 3 })
  })

  it.each([
    ['a batch without a count', { blueprint_id: 'b', mode: 'batch' }],
    ['a batch of zero cycles', { blueprint_id: 'b', mode: 'batch', batch_count: 0 }],
    ['a fractional batch', { blueprint_id: 'b', mode: 'batch', batch_count: 1.5 }],
    ['an unknown mode', { blueprint_id: 'b', mode: 'forever' }],
    ['an empty blueprint id', { blueprint_id: '', mode: 'continuous' }],
  ])('rejects %s', (_name, body) => {
    expect(startProductionRequestSchema.safeParse(body).success).toBe(false)
  })
})

describe('common schemas', () => {
  it('accepts any Postgres UUID in responses but only RFC 9562 UUIDs in requests', () => {
    const nonRfcUuid = '00000000-0000-0000-0000-000000000001'
    expect(entityIdSchema.safeParse(nonRfcUuid).success).toBe(true)
    expect(requestUuidSchema.safeParse(nonRfcUuid).success).toBe(false)
    expect(requestUuidSchema.safeParse(stationSnapshot.id).success).toBe(true)
  })

  it('accepts the timestamps toISOString produces, and nothing looser', () => {
    expect(isoDateTimeSchema.safeParse(new Date(0).toISOString()).success).toBe(true)
    expect(isoDateTimeSchema.safeParse('2026-12-13 10:00:00').success).toBe(false)
    expect(isoDateTimeSchema.safeParse('2026-12-13T10:00:00+01:00').success).toBe(false)
  })
})

describe('error envelope', () => {
  it('accepts a code with optional Zod issue details', () => {
    expect(apiErrorResponseSchema.safeParse({ error: 'unauthorized' }).success).toBe(true)
    expect(
      apiErrorResponseSchema.safeParse({
        error: 'invalid_payload',
        details: [
          { code: 'invalid_type', expected: 'string', path: ['email', 0], message: 'Required' },
          { message: 'email and password must be provided together' },
        ],
      }).success,
    ).toBe(true)
  })

  it('rejects bodies that are not the envelope', () => {
    expect(apiErrorResponseSchema.safeParse({ error: '' }).success).toBe(false)
    expect(apiErrorResponseSchema.safeParse({ status: 'not_ready' }).success).toBe(false)
    expect(apiErrorResponseSchema.safeParse({ error: 'unauthorized', details: [{}] }).success).toBe(
      false,
    )
  })

  it('accepts only the codes of API_ERROR_CODES', () => {
    expect(apiErrorResponseSchema.safeParse({ error: 'teapot' }).success).toBe(false)
  })

  it('narrows the code with apiErrorSchema', () => {
    const schema = apiErrorSchema(['slot_occupied', 'building_type_already_exists'])
    expect(schema.parse({ error: 'slot_occupied' })).toEqual({ error: 'slot_occupied' })
    expect(schema.safeParse({ error: 'unauthorized' }).success).toBe(false)
  })
})

describe('request schemas', () => {
  it('trims the login email before checking it', () => {
    expect(loginRequestSchema.parse({ email: ' pilot@example.com ', password: 'x' })).toEqual({
      email: 'pilot@example.com',
      password: 'x',
    })
    expect(loginRequestSchema.safeParse({ email: 'pilot', password: 'x' }).success).toBe(false)
  })

  it('accepts partial account settings and rejects a blank display name', () => {
    expect(accountSettingsRequestSchema.parse({})).toEqual({})
    expect(accountSettingsRequestSchema.safeParse({ display_name: '  ' }).success).toBe(false)
    expect(accountSettingsRequestSchema.safeParse({ display_name: 'x'.repeat(101) }).success).toBe(
      false,
    )
  })

  it('saves a password only within the length rules, and signs in with any', () => {
    const save = (password: string) =>
      accountSettingsRequestSchema.safeParse({ email: 'pilot@example.com', password }).success
    expect(save('x'.repeat(PASSWORD_MIN_LENGTH - 1))).toBe(false)
    expect(save('x'.repeat(PASSWORD_MIN_LENGTH))).toBe(true)
    expect(save('x'.repeat(PASSWORD_MAX_LENGTH))).toBe(true)
    expect(save('x'.repeat(PASSWORD_MAX_LENGTH + 1))).toBe(false)
    // Kept as typed: the spaces count.
    expect(accountSettingsRequestSchema.parse({ password: ' pass word ' }).password).toBe(
      ' pass word ',
    )
    expect(
      loginRequestSchema.safeParse({ email: 'pilot@example.com', password: 'x' }).success,
    ).toBe(true)
  })

  it('bounds the building slot to the station slots', () => {
    const build = (slot_index: unknown) =>
      createStationBuildingRequestSchema.safeParse({ building_type: 'storage', slot_index }).success
    expect(build(1)).toBe(true)
    expect(build(10)).toBe(true)
    expect(build(0)).toBe(false)
    expect(build(11)).toBe(false)
    expect(build(1.5)).toBe(false)
    expect(build('1')).toBe(false)
  })

  it('keeps unknown body keys out of the parsed value', () => {
    expect(
      startMiningOperationRequestSchema.parse({
        asteroid_id: stationSnapshot.id,
        player_id: 'ignored',
      }),
    ).toEqual({ asteroid_id: stationSnapshot.id, queue: false })
  })
})

describe('journal event type registry', () => {
  it('lists every registered type, in the order of the registry', () => {
    expect(JOURNAL_EVENT_TYPES).toEqual([
      'station.building.construction.completed.v1',
      'station.building.upgrade.finalize.v1',
      'station.mining.rig.arrived.v1',
      'station.mining.rig.returned.v1',
      'station.mining.trip.dropped.v1',
      'station.trade.trip.committed.v1',
      'station.trade.trip.arrived.v1',
      'station.trade.trip.returned.v1',
      'station.contract.delivery.committed.v1',
      'station.contract.reward.received.v1',
      'station.contract.delivery.returned.v1',
      'station.help.sent.v1',
      'station.help.answered.v1',
      'station.help.returned.v1',
      'station.help.received.v1',
      'station.inventory.discarded.v1',
      'station.factory.first_cycle.finished.v1',
      'station.factory.batch.finished.v1',
      'station.factory.blocked.v1',
      'station.constraint.slowdown.v1',
      'station.constraint.over_capacity.v1',
      'station.constraint.supply.v1',
      'shop.purchase.received.v1',
      'shop.gift.received.v1',
      'station.vip.started.v1',
      'station.vip.ended.v1',
      'station.drift.arrived.v1',
      'station.relocated.v1',
    ])
  })

  it('accepts exactly the registered types as filter values', () => {
    for (const eventType of JOURNAL_EVENT_TYPES) {
      expect(journalEventTypeSchema.parse(eventType)).toBe(eventType)
    }
    expect(journalEventTypeSchema.safeParse('station.unknown.v1').success).toBe(false)
  })

  it('gives every type a label of its own', () => {
    const labels = JOURNAL_EVENT_TYPES.map(
      (eventType) => JOURNAL_EVENT_TYPE_REGISTRY[eventType].label,
    )
    expect(labels.every((label) => label.length > 0)).toBe(true)
    expect(new Set(labels).size).toBe(labels.length)
  })
})

describe('journal query', () => {
  it('parses comma-separated filters, trimming and de-duplicating them in order', () => {
    expect(
      journalEventsQuerySchema.parse({
        date_range: '7d',
        importance: 'warning, info,warning',
        event_type: 'station.mining.rig.returned.v1',
        cursor: 'abc',
      }),
    ).toEqual({
      date_range: '7d',
      importance: ['warning', 'info'],
      event_type: ['station.mining.rig.returned.v1'],
      cursor: 'abc',
    })
    expect(journalEventsQuerySchema.parse({})).toEqual({})
  })

  it('reports the issues the route has always sent', () => {
    const issues = (query: Record<string, unknown>) =>
      JSON.parse(JSON.stringify(journalEventsQuerySchema.safeParse(query).error?.issues)) as unknown

    expect(issues({ importance: ['info', 'warning'] })).toEqual([
      { code: 'custom', path: ['importance'], message: 'Expected query string value' },
    ])
    expect(issues({ event_type: 'station.mining.rig.returned.v1,,' })).toEqual([
      { code: 'custom', path: ['event_type'], message: 'Invalid comma-separated values' },
    ])
    expect(issues({ importance: '' })).toEqual([
      { code: 'custom', path: ['importance'], message: 'Invalid comma-separated values' },
    ])
    expect(issues({ importance: 'info,urgent' })).toEqual([
      expect.objectContaining({ code: 'invalid_value', path: ['importance', 1] }),
    ])
    expect(issues({ date_range: '1y' })).toEqual([
      expect.objectContaining({ code: 'invalid_value', path: ['date_range'] }),
    ])
  })

  it('keeps the issue keys in the order the route has always sent them', () => {
    const [issue] = journalEventsQuerySchema.safeParse({ importance: 'a,,b' }).error?.issues ?? []
    expect(Object.keys(issue ?? {})).toEqual(['code', 'path', 'message'])
  })
})

describe('map query', () => {
  it('parses a bounding box into a rectangle with inclusive integer bounds', () => {
    expect(mapQuerySchema.parse({ bbox: '-100,20,300,20' })).toEqual({
      bbox: { min_x: -100, max_x: 300, min_y: 20, max_y: 20 },
    })
    expect(mapQuerySchema.parse({ bbox: '-2147483648,-2147483648,2147483647,2147483647' })).toEqual(
      {
        bbox: {
          min_x: -2147483648,
          max_x: 2147483647,
          min_y: -2147483648,
          max_y: 2147483647,
        },
      },
    )
    expect(mapQuerySchema.parse({})).toEqual({})
  })

  it.each([
    ['too few values', '0,0,10'],
    ['too many values', '0,0,10,10,10'],
    ['an empty value', '0,,10,10'],
    ['a decimal', '0,0,10.5,10'],
    ['a value that is not a number', '0,0,ten,10'],
    ['an unsafe integer', '0,0,9007199254740993,10'],
    ['a value above the 32-bit integer range', '0,0,2147483648,10'],
    ['a value below the 32-bit integer range', '-2147483649,0,10,10'],
    ['a minimum above its maximum', '10,0,0,10'],
    ['an empty string', ''],
  ])('rejects %s', (_label, bbox) => {
    expect(mapQuerySchema.safeParse({ bbox }).success).toBe(false)
  })

  it('rejects a bounding box given twice', () => {
    expect(mapQuerySchema.safeParse({ bbox: ['0,0,1,1', '0,0,2,2'] }).error?.issues).toEqual([
      expect.objectContaining({ path: ['bbox'], message: 'Expected query string value' }),
    ])
  })
})

describe('response schemas', () => {
  it('accepts a full station snapshot', () => {
    expect(stationSnapshotResponseSchema.parse(stationSnapshot)).toEqual(stationSnapshot)
  })

  it('accepts a building under construction at level 0, and no negative level', () => {
    const [building] = stationSnapshot.buildings
    const withBuilding = (changes: Record<string, unknown>) =>
      stationSnapshotResponseSchema.safeParse({
        ...stationSnapshot,
        buildings: [{ ...building, ...changes }],
      }).success
    expect(withBuilding({ level: 0, status: 'constructing' })).toBe(true)
    expect(withBuilding({ level: -1 })).toBe(false)
    expect(withBuilding({ status: 'demolishing' })).toBe(false)
  })

  it('accepts a factory job slowdown reason of ADR-0007 or none', () => {
    const [, factoryBuilding] = stationSnapshot.buildings
    const withSlowdownReason = (slowdownReason: unknown) =>
      stationSnapshotResponseSchema.safeParse({
        ...stationSnapshot,
        buildings: [
          {
            ...factoryBuilding,
            factory_job: { ...factoryBuilding?.factory_job, slowdown_reason: slowdownReason },
          },
        ],
      }).success
    expect(withSlowdownReason(null)).toBe(true)
    expect(withSlowdownReason('low_power')).toBe(true)
    expect(withSlowdownReason('too_hot')).toBe(true)
    expect(withSlowdownReason('no_water')).toBe(true)
    expect(withSlowdownReason('storage_full')).toBe(false)
    expect(withSlowdownReason(undefined)).toBe(false)
  })

  it('accepts next level effects of the four kinds and a life support gate', () => {
    const [building] = stationSnapshot.buildings
    const withNextLevel = (changes: Record<string, unknown>) =>
      stationSnapshotResponseSchema.safeParse({
        ...stationSnapshot,
        buildings: [{ ...building, next_level: { ...building?.next_level, ...changes } }],
      }).success
    expect(
      withNextLevel({
        effects: [
          { kind: 'heat_dissipation_mhps', current: 0, next: 3_600 },
          { kind: 'storage_capacity_cm3', current: 60_000_000, next: 100_000_000 },
          { kind: 'factory_level_gate', current: 3, next: 4 },
        ],
      }),
    ).toBe(true)
    expect(withNextLevel({ effects: [], life_support_gate: { allowed_level: 0 } })).toBe(true)
    expect(withNextLevel({ effects: [{ kind: 'mining_rate', current: 1, next: 2 }] })).toBe(false)
    expect(
      withNextLevel({ effects: [{ kind: 'factory_level_gate', current: 1.5, next: 2 }] }),
    ).toBe(false)
    expect(withNextLevel({ life_support_gate: { allowed_level: -1 } })).toBe(false)
    expect(withNextLevel({ life_support_gate: undefined })).toBe(false)
  })

  it('accepts a status with whole figures and factors from the floor to 1000', () => {
    const withStatus = (changes: Record<string, unknown>) =>
      stationSnapshotResponseSchema.safeParse({
        ...stationSnapshot,
        status: { ...stationSnapshot.status, ...changes },
      }).success
    expect(
      withStatus({ life_support_dry: true, efficiency_permille: 250, slowdown_reason: 'no_water' }),
    ).toBe(true)
    expect(withStatus({ burned_resources: [], slowdown_reason: null })).toBe(true)
    expect(
      withStatus({
        burned_resources: [
          { resource_key: 'water', rate_millionths_per_ms: 80, dry: true, dry_at: null },
        ],
      }),
    ).toBe(true)
    expect(withStatus({ efficiency_permille: 0 })).toBe(false)
    expect(withStatus({ efficiency_permille: 1001 })).toBe(false)
    expect(withStatus({ power: { generation_w: 1.5, demand_w: 0, factor_permille: 1000 } })).toBe(
      false,
    )
    expect(
      withStatus({ heat: { production_mhps: 1, dissipation_mhps: 0, factor_permille: -1 } }),
    ).toBe(false)
    expect(withStatus({ slowdown_reason: 'storage_full' })).toBe(false)
    expect(withStatus({ allowed_factory_level: undefined })).toBe(false)
  })

  it('accepts a buildable building with whole costs, a positive duration and levels', () => {
    const [buildable] = stationSnapshot.buildable_buildings
    const withBuildable = (changes: Record<string, unknown>) =>
      stationSnapshotResponseSchema.safeParse({
        ...stationSnapshot,
        buildable_buildings: [{ ...buildable, ...changes }],
      }).success
    expect(withBuildable({ cost: [], unmet_prerequisites: [] })).toBe(true)
    expect(withBuildable({ cost: [{ resource_key: 'metals', amount: 1.5 }] })).toBe(false)
    expect(withBuildable({ duration_sec: 0 })).toBe(false)
    expect(withBuildable({ duration_sec: 1.5 })).toBe(false)
    expect(
      withBuildable({
        unmet_prerequisites: [{ building_type: 'life_support', level: 0, current_level: 0 }],
      }),
    ).toBe(false)
    expect(withBuildable({ cost: undefined })).toBe(false)
  })

  it('accepts positive mining rates, and no docks rate without docks', () => {
    const [operation] = stationSnapshot.active_mining_operations
    const withRates = (docksRate: unknown, operationRate: unknown) =>
      stationSnapshotResponseSchema.safeParse({
        ...stationSnapshot,
        docks_mining_rate_units_per_min: docksRate,
        active_mining_operations: [{ ...operation, mining_rate_units_per_min: operationRate }],
      }).success
    expect(withRates(null, 60)).toBe(true)
    expect(withRates(0, 60)).toBe(false)
    expect(withRates(65.4, 0)).toBe(false)
    expect(withRates(65.4, null)).toBe(false)
  })

  it('takes the rig of the docks, or null without docks', () => {
    const withRig = (rig: unknown) =>
      stationSnapshotResponseSchema.safeParse({ ...stationSnapshot, mining_rig: rig }).success
    expect(withRig(null)).toBe(true)
    expect(withRig({ cargo_units: 600, move_speed_units_per_min: 12.5 })).toBe(true)
    expect(withRig({ cargo_units: 0, move_speed_units_per_min: 300 })).toBe(false)
    expect(withRig({ cargo_units: 1.5, move_speed_units_per_min: 300 })).toBe(false)
    expect(withRig({ cargo_units: 600, move_speed_units_per_min: 0 })).toBe(false)
    expect(withRig(undefined)).toBe(false)
  })

  it('takes the flight time of an operation in whole milliseconds', () => {
    const [operation] = stationSnapshot.active_mining_operations
    const withTravel = (travelMs: unknown) =>
      stationSnapshotResponseSchema.safeParse({
        ...stationSnapshot,
        active_mining_operations: [{ ...operation, travel_ms: travelMs }],
      }).success
    expect(withTravel(0)).toBe(true)
    expect(withTravel(240_000)).toBe(true)
    expect(withTravel(-1)).toBe(false)
    expect(withTravel(0.5)).toBe(false)
    expect(withTravel(undefined)).toBe(false)
  })

  it('takes the next change as an instant, or null, and requires it', () => {
    const withNextChange = (nextChangeAt: unknown) =>
      stationSnapshotResponseSchema.safeParse({ ...stationSnapshot, next_change_at: nextChangeAt })
        .success
    expect(withNextChange(null)).toBe(true)
    expect(withNextChange('2026-12-13T10:05:00.000Z')).toBe(true)
    expect(withNextChange(1_765_620_300_000)).toBe(false)
    expect(withNextChange(undefined)).toBe(false)
  })

  it('rejects keys the contract does not declare', () => {
    expect(
      stationSnapshotResponseSchema.safeParse({ ...stationSnapshot, building_layout: [] }).success,
    ).toBe(false)
  })

  it.each([
    ['a fractional', 100.5],
    ['a negative', -1],
  ])('rejects %s inventory amount: amounts are whole units', (_name, amount) => {
    expect(
      stationSnapshotResponseSchema.safeParse({
        ...stationSnapshot,
        inventory: [{ resource_key: 'metals', amount }],
      }).success,
    ).toBe(false)
  })

  it('tells scanned and unscanned asteroids apart', () => {
    const map: MapSnapshotResponse = {
      world_bounds: { min_x: 0, max_x: 10_000, min_y: 0, max_y: 10_000 },
      stations: [
        {
          id: stationSnapshot.id,
          x: 1,
          y: 2,
          course: null,
          name: 'Pilot',
          tier: 1,
          help_request: null,
        },
      ],
      hubs: [{ id: 'ares_depot', name: 'Ares Freight Depot', operator: 'mars', x: 8400, y: 1800 }],
      asteroids: [
        {
          id: stationSnapshot.id,
          x: 3,
          y: 4,
          is_scanned: false,
          positioned_at: '2026-01-01T00:00:00.000Z',
          drift: { x: 12.5, y: -30 },
          occupied_until: null,
        },
        {
          id: '1a2b3c4d-5e6f-4a1b-8c2d-3e4f5a6b7c8d',
          x: 5,
          y: 6,
          is_scanned: true,
          positioned_at: '2026-01-01T00:00:00.000Z',
          drift: { x: 12.5, y: -30 },
          occupied_until: '2026-12-13T11:00:00.000Z',
          name: 'Metal-Rich Fragment',
          yield_multiplier: 1.15,
          composition: { metals: 0.7, water: 0.3 },
          template_id: 'metal_rich',
          scanned_remaining_units: 999,
          scanned_at: '2026-12-13T10:00:00.000Z',
        },
      ],
      scan_area: { x: 1, y: 2, range_units: 1200 },
      cycler: null,
    }
    expect(mapSnapshotResponseSchema.parse(map)).toEqual(map)

    const unscannedWithDetails = {
      ...map,
      asteroids: [
        {
          id: stationSnapshot.id,
          x: 3,
          y: 4,
          is_scanned: false,
          positioned_at: '2026-01-01T00:00:00.000Z',
          drift: { x: 12.5, y: -30 },
          occupied_until: null,
          name: 'Leak',
        },
      ],
    }
    expect(mapSnapshotResponseSchema.safeParse(unscannedWithDetails).success).toBe(false)
  })

  it('refuses a map hub of an unknown operator, or without the hubs field', () => {
    const map: MapSnapshotResponse = {
      world_bounds: { min_x: 0, max_x: 10_000, min_y: 0, max_y: 10_000 },
      stations: [],
      hubs: [{ id: 'ares_depot', name: 'Ares Freight Depot', operator: 'mars', x: 8400, y: 1800 }],
      asteroids: [],
      scan_area: null,
      cycler: null,
    }
    expect(mapSnapshotResponseSchema.parse(map)).toEqual(map)
    expect(
      mapSnapshotResponseSchema.safeParse({
        ...map,
        hubs: [{ ...map.hubs[0], operator: 'venus' }],
      }).success,
    ).toBe(false)
    expect(mapSnapshotResponseSchema.safeParse({ ...map, hubs: undefined }).success).toBe(false)
  })

  it('takes a null scan area, and refuses a scan range that is not above 0', () => {
    const map: MapSnapshotResponse = {
      world_bounds: { min_x: 0, max_x: 10_000, min_y: 0, max_y: 10_000 },
      stations: [],
      hubs: [],
      asteroids: [
        {
          id: stationSnapshot.id,
          x: 3,
          y: 4,
          is_scanned: false,
          positioned_at: '2026-01-01T00:00:00.000Z',
          drift: { x: 12.5, y: -30 },
          occupied_until: null,
        },
      ],
      scan_area: null,
      cycler: null,
    }
    expect(mapSnapshotResponseSchema.parse(map)).toEqual(map)
    expect(
      mapSnapshotResponseSchema.safeParse({ ...map, scan_area: { x: 0, y: 0, range_units: 0 } })
        .success,
    ).toBe(false)
    expect(
      mapSnapshotResponseSchema.safeParse({
        ...map,
        asteroids: [{ ...map.asteroids[0], in_scan_range: undefined }],
      }).success,
    ).toBe(false)
  })

  it("carries the week's cycler with its path and times, and refuses a cycler with a position", () => {
    const map: MapSnapshotResponse = {
      world_bounds: { min_x: 0, max_x: 10_000, min_y: 0, max_y: 10_000 },
      stations: [],
      hubs: [],
      asteroids: [],
      scan_area: null,
      cycler: {
        week_id: stationSnapshot.id,
        opens_at: '2027-01-04T00:00:00.000Z',
        closes_at: '2027-01-11T00:00:00.000Z',
        path: { entry: { x: 0, y: 3000.5 }, exit: { x: 10_000, y: 6000 } },
      },
    }
    expect(mapSnapshotResponseSchema.parse(map)).toEqual(map)
    expect(
      mapSnapshotResponseSchema.safeParse({ ...map, cycler: { ...map.cycler, x: 1, y: 2 } })
        .success,
    ).toBe(false)
    expect(mapSnapshotResponseSchema.safeParse({ ...map, cycler: undefined }).success).toBe(false)
  })

  it('accepts both session bootstrap variants', () => {
    const authenticated: AuthenticatedSessionResponse = {
      authenticated: true,
      profile: {
        id: stationSnapshot.id,
        display_name: 'Pilot',
        auth_type: 'guest',
        email: '',
        google_linked: false,
        google_linked_email: '',
        apple_linked: false,
        apple_linked_email: '',
        has_password: false,
        portrait: 3,
      },
    }
    expect(sessionBootstrapResponseSchema.parse(authenticated)).toEqual(authenticated)
    expect(sessionBootstrapResponseSchema.parse({ authenticated: false })).toEqual({
      authenticated: false,
    })
    expect(
      sessionBootstrapResponseSchema.safeParse({ authenticated: false, profile: {} }).success,
    ).toBe(false)
  })

  it('accepts a commander portrait from 1 to COMMANDER_PORTRAIT_COUNT only', () => {
    expect(accountSettingsRequestSchema.safeParse({ portrait: 1 }).success).toBe(true)
    expect(
      accountSettingsRequestSchema.safeParse({ portrait: COMMANDER_PORTRAIT_COUNT }).success,
    ).toBe(true)
    for (const portrait of [0, COMMANDER_PORTRAIT_COUNT + 1, 1.5, '2']) {
      expect(accountSettingsRequestSchema.safeParse({ portrait }).success).toBe(false)
    }
  })

  it('accepts a journal page with any event type string', () => {
    expect(
      journalEventsResponseSchema.safeParse({
        events: [
          {
            id: stationSnapshot.id,
            event_type: 'tests.journal.entry.v1',
            importance: 'warning',
            description: 'Rig returned',
            occurred_at: '2026-12-13T10:00:00.000Z',
          },
        ],
        next_cursor: null,
      }).success,
    ).toBe(true)
  })
})

describe('catalog schemas', () => {
  const catalog: CatalogResponse = {
    resources: [
      { id: 'metals', name: 'Metals', icon: 'res_metals', tags: ['raw'] },
      { id: 'metal_plates', name: 'Metal Plates', icon: 'cmp_metal_plates', tags: ['component'] },
    ],
    buildings: [
      {
        id: 'refinery',
        name: 'Refinery',
        icon: 'bld_refinery',
        description: 'Turns raw resources into components.',
        max_level: 10,
        enabled: true,
      },
    ],
    blueprints: [
      {
        id: 'refine_metal_plates',
        name: 'Metal Plating',
        icon: 'bp_refine_metal_plates',
        description: 'Presses metals into plates.',
        building_id: 'refinery',
        min_building_level: 1,
        inputs: [{ resource_id: 'metals', amount: 4 }],
        outputs: [{ resource_id: 'metal_plates', amount: 1 }],
        base_duration_sec: 30,
      },
    ],
    max_batch_cycles: 1000,
    default_price_tolerance_permille: 10,
  }

  it('accepts a full catalog', () => {
    expect(catalogResponseSchema.parse(catalog)).toEqual(catalog)
  })

  it('rejects a blueprint that carries a field the contract does not declare', () => {
    const [blueprint] = catalog.blueprints
    expect(
      catalogResponseSchema.safeParse({
        ...catalog,
        blueprints: [{ ...blueprint, mode: 'continuous' }],
      }).success,
    ).toBe(false)
  })

  it('rejects ids that are not snake_case and fractional recipe amounts', () => {
    expect(catalogIdSchema.safeParse('Metal-Plates').success).toBe(false)
    expect(
      catalogBlueprintLineSchema.safeParse({ resource_id: 'metals', amount: 1.5 }).success,
    ).toBe(false)
  })

  it('requires a positive whole max_batch_cycles', () => {
    const withMaxBatchCycles = (value: unknown) =>
      catalogResponseSchema.safeParse({ ...catalog, max_batch_cycles: value }).success
    expect(withMaxBatchCycles(1)).toBe(true)
    expect(withMaxBatchCycles(0)).toBe(false)
    expect(withMaxBatchCycles(2.5)).toBe(false)
    expect(withMaxBatchCycles(undefined)).toBe(false)
  })

  it('requires a whole default_price_tolerance_permille in [0, 1000)', () => {
    const withTolerance = (value: unknown) =>
      catalogResponseSchema.safeParse({ ...catalog, default_price_tolerance_permille: value })
        .success
    expect(withTolerance(0)).toBe(true)
    expect(withTolerance(999)).toBe(true)
    expect(withTolerance(-1)).toBe(false)
    expect(withTolerance(1000)).toBe(false)
    expect(withTolerance(2.5)).toBe(false)
    expect(withTolerance(undefined)).toBe(false)
  })

  it('accepts only an absent body for 304', () => {
    expect(notModifiedResponseSchema.safeParse(undefined).success).toBe(true)
    expect(notModifiedResponseSchema.safeParse({}).success).toBe(false)
  })
})

describe('wallet schemas', () => {
  const entry: WalletEntry = {
    id: 1,
    transaction_id: '00000000-0000-0000-0000-0000000000a1',
    account: 'wallet',
    kind: 'starting_grant',
    tag: 'faucet',
    amount_credits: 10_000,
    effective_at: '2026-12-15T10:00:00.000Z',
  }

  it('accepts whole balances of at least zero and refuses others', () => {
    expect(walletResponseSchema.parse({ balance_credits: 5, in_transit_credits: 0 })).toEqual({
      balance_credits: 5,
      in_transit_credits: 0,
    })
    expect(
      walletResponseSchema.safeParse({ balance_credits: -1, in_transit_credits: 0 }).success,
    ).toBe(false)
    expect(
      walletResponseSchema.safeParse({ balance_credits: 1.5, in_transit_credits: 0 }).success,
    ).toBe(false)
  })

  it('accepts a page of signed entries and refuses a zero amount or an unknown kind', () => {
    const page = { entries: [entry, { ...entry, id: 2, amount_credits: -40 }], next_cursor: 'x' }
    expect(walletEntriesResponseSchema.parse(page)).toEqual(page)
    expect(walletEntrySchema.safeParse({ ...entry, amount_credits: 0 }).success).toBe(false)
    expect(walletEntrySchema.safeParse({ ...entry, kind: 'building_cost' }).success).toBe(false)
    expect(walletEntrySchema.safeParse({ ...entry, account: 'treasury' }).success).toBe(false)
  })

  it('takes the cursor at most once', () => {
    expect(walletEntriesQuerySchema.parse({})).toEqual({})
    expect(walletEntriesQuerySchema.parse({ cursor: 'abc' })).toEqual({ cursor: 'abc' })
    expect(walletEntriesQuerySchema.safeParse({ cursor: ['a', 'b'] }).success).toBe(false)
  })
})

describe('hub schemas', () => {
  const commodity: HubCommodity = {
    resource_id: 'water',
    hub_buys: true,
    stock_units: 20_000,
    target_stock_units: 20_000,
    max_stock_units: 50_000,
    base_price_credits: 140,
    elasticity: 1.2,
    spread: 0.1,
    spot_price_credits: 140,
    bid_price_credits: 133,
    ask_price_credits: 147,
    price_range: { lowest_bid_credits: 29.5, highest_ask_credits: 401.2 },
    max_sale_units: 30_000,
    max_purchase_units: 20_000,
    spot_price_24h_ago_credits: 150.5,
    spot_price_change_24h_credits: -10.5,
    traded_units_24h: 4_000,
  }
  const hub: Hub = {
    id: 'ares_depot',
    name: 'Ares Freight Depot',
    operator: 'mars',
    x: 8400,
    y: 1800,
    distance_units: 1250.5,
    leg_duration_ms: 250_100,
    commodities: [commodity],
  }
  const tradeDock: HubTradeDock = {
    level: 2,
    commission_rate: 0.056,
    cargo_units: 500,
    max_active_freighters: 1,
  }

  it('accepts a hub with fractional prices and distance', () => {
    const body = { hubs: [hub], trade_dock: tradeDock }
    expect(hubsResponseSchema.parse(body)).toEqual(body)
  })

  it('accepts no Trade Dock, and refuses one with a commission rate of 1 or a level of 0', () => {
    expect(hubsResponseSchema.parse({ hubs: [], trade_dock: null }).trade_dock).toBeNull()
    expect(hubTradeDockSchema.safeParse({ ...tradeDock, commission_rate: 1 }).success).toBe(false)
    expect(hubTradeDockSchema.safeParse({ ...tradeDock, level: 0 }).success).toBe(false)
  })

  it('refuses a spread of 2 or more and a base price or elasticity of zero', () => {
    expect(hubCommoditySchema.safeParse({ ...commodity, spread: 2 }).success).toBe(false)
    expect(hubCommoditySchema.safeParse({ ...commodity, base_price_credits: 0 }).success).toBe(
      false,
    )
    expect(hubCommoditySchema.safeParse({ ...commodity, elasticity: 0 }).success).toBe(false)
  })

  it('accepts no bid for a commodity the hub does not buy, and no distance without a station', () => {
    const sellOnly = {
      ...commodity,
      hub_buys: false,
      bid_price_credits: null,
      price_range: { lowest_bid_credits: null, highest_ask_credits: 401.2 },
      max_sale_units: 0,
    }
    expect(
      hubSchema.parse({
        ...hub,
        distance_units: null,
        leg_duration_ms: null,
        commodities: [sellOnly],
      }),
    ).toEqual({
      ...hub,
      distance_units: null,
      leg_duration_ms: null,
      commodities: [sellOnly],
    })
  })

  it('refuses a negative or fractional stock, a negative price and an unknown operator', () => {
    expect(hubCommoditySchema.safeParse({ ...commodity, stock_units: -1 }).success).toBe(false)
    expect(hubCommoditySchema.safeParse({ ...commodity, max_sale_units: 1.5 }).success).toBe(false)
    expect(hubCommoditySchema.safeParse({ ...commodity, ask_price_credits: -1 }).success).toBe(
      false,
    )
    expect(hubSchema.safeParse({ ...hub, operator: 'earth' }).success).toBe(false)
  })

  it('accepts a negative 24-hour change and refuses a fractional or negative traded volume', () => {
    expect(hubCommoditySchema.parse(commodity).spot_price_change_24h_credits).toBe(-10.5)
    expect(hubCommoditySchema.safeParse({ ...commodity, traded_units_24h: -1 }).success).toBe(false)
    expect(hubCommoditySchema.safeParse({ ...commodity, traded_units_24h: 0.5 }).success).toBe(
      false,
    )
    expect(
      hubCommoditySchema.safeParse({ ...commodity, spot_price_24h_ago_credits: -1 }).success,
    ).toBe(false)
  })
})

describe('hub price history schemas', () => {
  const history: HubPriceHistoryResponse = {
    hub_id: 'ares_depot',
    resource_id: 'water',
    range: '24h',
    from: '2026-12-15T10:30:00.000Z',
    to: '2026-12-16T10:30:00.000Z',
    bucket_ms: 3_600_000,
    points: [
      { at: '2026-12-15T10:30:00.000Z', spot_price_credits: 100, source: 'boundary' },
      { at: '2026-12-15T10:45:00.000Z', spot_price_credits: 90.5, source: 'sale' },
      { at: '2026-12-16T10:30:00.000Z', spot_price_credits: 90.5, source: 'boundary' },
    ],
  }

  it('defaults the range to 24h and accepts every range of HUB_PRICE_HISTORY_RANGES', () => {
    expect(hubPriceHistoryQuerySchema.parse({})).toEqual({ range: DEFAULT_HUB_PRICE_HISTORY_RANGE })
    expect(DEFAULT_HUB_PRICE_HISTORY_RANGE).toBe('24h')
    for (const range of HUB_PRICE_HISTORY_RANGE_VALUES) {
      expect(hubPriceHistoryQuerySchema.parse({ range })).toEqual({ range })
    }
    expect(HUB_PRICE_HISTORY_RANGE_VALUES).toEqual(['24h', '7d', '30d'])
  })

  it('refuses an unknown range and a range given twice', () => {
    expect(hubPriceHistoryQuerySchema.safeParse({ range: '1y' }).success).toBe(false)
    expect(hubPriceHistoryQuerySchema.safeParse({ range: ['24h', '7d'] }).success).toBe(false)
  })

  it('gives every range a length that is a whole number of buckets', () => {
    for (const { durationMs, bucketMs } of Object.values(HUB_PRICE_HISTORY_RANGES)) {
      expect(bucketMs).toBeGreaterThan(0)
      expect(durationMs % bucketMs).toBe(0)
    }
    expect(HUB_MARKET_STATS_WINDOW_MS).toBe(24 * 3_600_000)
  })

  it('accepts a history and refuses one without its two boundaries or with an unknown source', () => {
    expect(hubPriceHistoryResponseSchema.parse(history)).toEqual(history)
    expect(
      hubPriceHistoryResponseSchema.safeParse({ ...history, points: history.points.slice(0, 1) })
        .success,
    ).toBe(false)
    expect(hubPricePointSchema.safeParse({ ...history.points[0], source: 'tick' }).success).toBe(
      false,
    )
  })
})

describe('trade schemas', () => {
  const sale = { resource_id: 'metal_plates', side: 'sale', quantity: 100 } as const
  const purchase = { resource_id: 'water', side: 'purchase', quantity: 200 } as const

  it('takes quote lines without a limit and commit lines with one', () => {
    expect(tradeQuoteRequestSchema.parse({ lines: [sale, purchase] })).toEqual({
      lines: [sale, purchase],
    })
    const commit = {
      hub_id: 'ares_depot',
      lines: [
        { ...sale, limit_total_credits: 46_000 },
        { ...purchase, limit_total_credits: 21_500 },
      ],
    }
    expect(tradeTripRequestSchema.parse(commit)).toEqual(commit)
  })

  it('requires the limit on every commit line', () => {
    expect(tradeTripRequestSchema.safeParse({ hub_id: 'ares_depot', lines: [sale] }).success).toBe(
      false,
    )
    expect(
      tradeTripRequestSchema.safeParse({
        hub_id: 'ares_depot',
        lines: [{ ...sale, limit_total_credits: -1 }],
      }).success,
    ).toBe(false)
  })

  it('refuses no line, a commodity named twice, a quantity below 1 and an unknown side', () => {
    expect(tradeQuoteRequestSchema.safeParse({ lines: [] }).success).toBe(false)
    const twice = tradeQuoteRequestSchema.safeParse({
      lines: [sale, { ...sale, side: 'purchase' }],
    })
    expect(twice.success).toBe(false)
    expect(twice.error?.issues[0]?.path).toEqual(['lines', 1, 'resource_id'])
    expect(tradeQuoteRequestSchema.safeParse({ lines: [{ ...sale, quantity: 0 }] }).success).toBe(
      false,
    )
    expect(tradeQuoteRequestSchema.safeParse({ lines: [{ ...sale, quantity: 1.5 }] }).success).toBe(
      false,
    )
    expect(
      tradeQuoteRequestSchema.safeParse({ lines: [{ ...sale, side: 'deliver' }] }).success,
    ).toBe(false)
  })

  it('accepts a trip with its times and lines', () => {
    const trip: TradeTripResponse = {
      id: '00000000-0000-4000-8000-000000000001',
      destination: 'hub',
      hub_id: 'ares_depot',
      phase: 'outbound',
      launched_at: '2026-12-15T10:00:00.000Z',
      arrive_at: '2026-12-15T10:15:00.000Z',
      return_at: '2026-12-15T10:30:00.000Z',
      transit_credits: 22_909,
      lines: [{ ...sale, total_credits: 46_332, commission_credits: 2_317 }],
    }
    expect(tradeTripSchema.parse(trip)).toEqual(trip)
    expect(tradeTripSchema.safeParse({ ...trip, phase: 'recalled' }).success).toBe(false)
  })

  it('gives a stock limit refusal and a moved price their details, which are API error details', () => {
    const stockLimit = {
      error: 'hub_stock_limit',
      details: [
        {
          message: 'sale of 100 water is above the stock limit',
          path: ['lines', 1],
          resource_id: 'water',
          side: 'sale',
          quantity: 100,
          max_quantity: 40,
        },
      ],
    }
    expect(hubStockLimitErrorSchema.parse(stockLimit)).toEqual(stockLimit)
    expect(apiErrorResponseSchema.safeParse(stockLimit).success).toBe(true)
    expect(
      hubStockLimitErrorSchema.safeParse({
        ...stockLimit,
        details: [{ ...stockLimit.details[0], max_quantity: undefined }],
      }).success,
    ).toBe(false)
    expect(
      priceMovedErrorSchema.safeParse({ error: 'price_moved', details: stockLimit.details })
        .success,
    ).toBe(false)
  })

  it('gives the zero_proceeds refusal of ADR-0013 its details, which are API error details', () => {
    const detail = {
      message: 'a sale of 700 water is above the stock limit: at most 600',
      path: ['lines', 0],
      resource_id: 'water',
      side: 'sale',
      quantity: 700,
      max_quantity: 600,
    }
    const zeroProceeds = {
      error: 'zero_proceeds',
      details: [{ message: 'pays nothing', path: ['lines', 2], resource_id: 'slag', quantity: 1 }],
    }
    expect(zeroProceedsErrorSchema.parse(zeroProceeds)).toEqual(zeroProceeds)
    expect(apiErrorResponseSchema.safeParse(zeroProceeds).success).toBe(true)
    expect(
      zeroProceedsErrorSchema.safeParse({ error: 'zero_proceeds', details: [detail] }).success,
    ).toBe(false)
  })
})

describe('delivery schemas', () => {
  const CONTRACT_A = '00000000-0000-4000-8000-00000000c001'
  const CONTRACT_B = '00000000-0000-4000-8000-00000000c002'
  const deliver = (contractId: string, quantity: number) =>
    ({ side: 'deliver', contract_id: contractId, quantity }) as const
  const sale = {
    resource_id: 'metal_plates',
    side: 'sale',
    quantity: 100,
    limit_total_credits: 0,
  } as const

  it('takes a trip to the cycler and a trip to a hub, with or without its destination', () => {
    const cycler = { destination: 'cycler', lines: [deliver(CONTRACT_A, 10)] }
    expect(tradeTripRequestSchema.parse(cycler)).toEqual(cycler)
    const hub = { destination: 'hub', hub_id: 'ares_depot', lines: [sale] }
    expect(tradeTripRequestSchema.parse(hub)).toEqual(hub)
    expect(tradeTripRequestSchema.safeParse({ hub_id: 'ares_depot', lines: [sale] }).success).toBe(
      true,
    )
  })

  it('refuses a hub on a trip to the cycler, and a trip to a hub without one', () => {
    expect(
      tradeTripRequestSchema.safeParse({
        destination: 'cycler',
        hub_id: 'ares_depot',
        lines: [deliver(CONTRACT_A, 1)],
      }).success,
    ).toBe(false)
    expect(
      tradeTripRequestSchema.safeParse({ destination: 'hub', lines: [deliver(CONTRACT_A, 1)] })
        .success,
    ).toBe(false)
  })

  it('leaves a trip that mixes trade and delivery lines to the route, which refuses it with its own code', () => {
    const mixed = { destination: 'cycler', lines: [sale, deliver(CONTRACT_A, 1)] }
    expect(tradeTripRequestSchema.parse(mixed)).toEqual(mixed)
  })

  it('refuses a contract named twice, in a commit and in a quote, at the second line', () => {
    const twice = tradeTripRequestSchema.safeParse({
      destination: 'cycler',
      lines: [deliver(CONTRACT_A, 1), deliver(CONTRACT_B, 1), deliver(CONTRACT_A, 2)],
    })
    expect(twice.success).toBe(false)
    expect(
      twice.error?.issues.some((issue) => issue.path.join('.') === 'lines.2.contract_id'),
    ).toBe(true)
    const quoteTwice = deliveryQuoteRequestSchema.safeParse({
      lines: [
        { contract_id: CONTRACT_A, quantity: 1 },
        { contract_id: CONTRACT_A, quantity: 1 },
      ],
    })
    expect(quoteTwice.error?.issues[0]?.path).toEqual(['lines', 1, 'contract_id'])
    expect(
      deliveryQuoteRequestSchema.safeParse({ lines: [{ contract_id: 'x', quantity: 1 }] }).success,
    ).toBe(false)
    expect(
      deliveryQuoteRequestSchema.safeParse({ lines: [{ contract_id: CONTRACT_A, quantity: 0 }] })
        .success,
    ).toBe(false)
  })

  it('tells a delivery trip from a trip to a hub by its destination', () => {
    const trip: DeliveryTripResponse = {
      id: '00000000-0000-4000-8000-000000000002',
      destination: 'cycler',
      contract_week_id: '00000000-0000-4000-8000-00000000e001',
      phase: 'outbound',
      launched_at: '2027-01-06T12:00:00.000Z',
      arrive_at: '2027-01-06T12:03:24.075Z',
      return_at: '2027-01-06T12:06:48.150Z',
      meeting_point: { x: 3574.8, y: 4072.44 },
      transit_credits: 30_000,
      lines: [
        {
          side: 'deliver',
          contract_id: CONTRACT_A,
          resource_id: 'station_parts',
          quantity: 10,
          total_credits: 30_000,
        },
      ],
    }
    expect(freighterTripSchema.parse(trip)).toEqual(trip)
    expect(tradeTripSchema.safeParse(trip).success).toBe(false)
    expect(freighterTripSchema.safeParse({ ...trip, hub_id: 'ares_depot' }).success).toBe(false)
  })

  it('reads the week of a contracts request as a UTC date, once', () => {
    expect(contractsQuerySchema.parse({ week: '2027-01-06' })).toEqual({ week: '2027-01-06' })
    expect(contractsQuerySchema.parse({})).toEqual({})
    expect(contractsQuerySchema.safeParse({ week: '2027-01-06T00:00:00Z' }).success).toBe(false)
    expect(contractsQuerySchema.safeParse({ week: ['2027-01-06', '2027-01-13'] }).success).toBe(
      false,
    )
  })

  it('accepts a contract week with its path, the station facts and a contract', () => {
    const body: ContractsResponse = {
      week: {
        id: '00000000-0000-4000-8000-00000000e001',
        opens_at: '2027-01-04T00:00:00.000Z',
        closes_at: '2027-01-11T00:00:00.000Z',
        current: true,
        cycler_path: { entry: { x: 0, y: 3000 }, exit: { x: 10_000, y: 6000 } },
      },
      station: {
        position: { x: 4_000, y: 5_000 },
        freighter_speed_units_per_min: 300,
        last_delivery_at: '2027-01-10T23:23:24.549Z',
        closest_approach_at: '2027-01-06T10:00:00.000Z',
      },
      delivery_gate: { min_trade_dock_level: 3, trade_dock_level: 3, station_may_deliver: true },
      contracts: [
        {
          id: CONTRACT_A,
          hub_id: 'ares_depot',
          resource_id: 'station_parts',
          reward_per_unit_credits: 3_000,
          demand_units: 800,
          committed_units: 10,
          filled_at: null,
          budget_credits: 2_400_000,
          contribution: {
            rank: 1,
            units: 10,
            reached_at: '2027-01-06T12:00:00.000Z',
            reputation_bonus: 0,
          },
          total_contributors: 1,
          reputation_bonus_places: 1,
          leaderboard_top: [
            {
              rank: 1,
              player_id: null,
              display_name: null,
              units: 10,
              reached_at: '2027-01-06T12:00:00.000Z',
              reputation_bonus: 0,
              is_own: false,
            },
          ],
        },
      ],
      reputation: { belt: 5, mars: 10, moon: 0 },
      reputation_bonus_permille: 500,
    }
    expect(contractsResponseSchema.parse(body)).toEqual(body)
  })

  it('gives a demand limit and an unreachable cycler their details, which are API error details', () => {
    const demandLimit = {
      error: 'contract_demand_limit',
      details: [
        {
          message: '8 units exceed the 2 the contract can still take',
          path: ['lines', 0],
          contract_id: CONTRACT_A,
          quantity: 8,
          max_quantity: 2,
        },
      ],
    }
    expect(contractDemandLimitErrorSchema.parse(demandLimit)).toEqual(demandLimit)
    expect(apiErrorResponseSchema.safeParse(demandLimit).success).toBe(true)
    const outOfReach = {
      error: 'cycler_out_of_reach',
      details: [
        {
          message: 'the freighter would meet the cycler after the week ends',
          last_delivery_at: null,
          closes_at: '2027-01-11T00:00:00.000Z',
        },
      ],
    }
    expect(cyclerOutOfReachErrorSchema.parse(outOfReach)).toEqual(outOfReach)
    expect(apiErrorResponseSchema.safeParse(outOfReach).success).toBe(true)
  })
})

describe('leaderboard schemas', () => {
  const stationId = '00000000-0000-4000-8000-000000000001'
  const board: NetWorthLeaderboardResponse = {
    computed_at: '2026-03-11T18:00:00.000Z',
    player_count: 2,
    entries: [
      {
        rank: 1,
        station_id: stationId,
        display_name: 'Ada',
        score: 9_000,
        is_own: false,
      },
      {
        rank: 2,
        station_id: null,
        display_name: 'Ben',
        score: 7_000,
        is_own: true,
      },
    ],
    own: {
      rank: 2,
      station_id: null,
      display_name: 'Ben',
      score: 7_000,
      reputation: { belt: 0, mars: 1_000, moon: 2_000 },
      reputation_score: 3_000,
      credits: 1_000,
      inventory_credits: 1_500,
      freighter_cargo_credits: 500,
      buildings_credits: 1_000,
    },
    focus: null,
  }

  it("accepts a board with the caller's row, or without one", () => {
    expect(netWorthLeaderboardResponseSchema.parse(board)).toEqual(board)
    expect(netWorthLeaderboardResponseSchema.parse({ ...board, own: null }).own).toBeNull()
  })

  it('refuses a rank of zero, a negative score and more rows than the top', () => {
    const [first] = board.entries
    if (!first) {
      throw new Error('the sample board has rows')
    }
    const parse = (entries: unknown[]) =>
      netWorthLeaderboardResponseSchema.safeParse({ ...board, entries }).success
    expect(parse([{ ...first, rank: 0 }])).toBe(false)
    expect(parse([{ ...first, score: -1 }])).toBe(false)
    expect(parse(Array.from({ length: NET_WORTH_LEADERBOARD_TOP_SIZE + 1 }, () => first))).toBe(
      false,
    )
  })
})

describe('objectives schemas', () => {
  const body: ObjectivesResponse = {
    objectives: [
      {
        id: 'send_rig',
        title: 'Send a mining rig',
        hint: 'Open the Map.',
        goal_kind: 'rig_reaches_asteroid',
        building_id: null,
        blueprint_id: null,
        completed_at: '2026-03-11T18:00:00.000Z',
      },
      {
        id: 'build_refinery',
        title: 'Build a Refinery',
        hint: 'Select a slot.',
        goal_kind: 'building_built',
        building_id: 'refinery',
        blueprint_id: null,
        completed_at: null,
      },
    ],
    contract_steps: [
      {
        id: 'open_contracts',
        title: 'Upgrade the Trade Dock',
        hint: 'Select the Trade Dock.',
        goal_kind: 'building_upgraded',
        building_id: 'trade_dock',
        blueprint_id: null,
        completed_at: null,
      },
    ],
  }

  it('accepts objectives that are done and not done', () => {
    expect(objectivesResponseSchema.parse(body)).toEqual(body)
  })

  it('refuses a completion that is not an instant, and an unknown key', () => {
    const [first] = body.objectives
    if (!first) {
      throw new Error('the sample body has objectives')
    }
    const parse = (objective: unknown) =>
      objectivesResponseSchema.safeParse({ ...body, objectives: [objective] }).success
    expect(parse({ ...first, completed_at: 'yesterday' })).toBe(false)
    expect(parse({ ...first, done: true })).toBe(false)
  })
})
