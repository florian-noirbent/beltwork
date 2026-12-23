import type {
  ContractResponse,
  ContractsResponse,
  FreighterTripResponse,
  Hub,
  HubCommodity,
  MapAsteroid,
  StationBuilding,
  StationSnapshotResponse,
} from '@beltwork/contracts'
import type { BotProfileConfig, BotStrategy, GameCatalog } from '@beltwork/game-config'
import type { GameView } from '../game/view.js'

/** The instant of every test view: a Wednesday evening. */
export const AT = Date.parse('2026-03-11T18:00:00.000Z')

const HOUR_MS = 3_600_000

/** An instant some hours after `AT`, as the API writes it. */
export function hoursLater(hours: number): string {
  return new Date(AT + hours * HOUR_MS).toISOString()
}

/** A strategy that asks for nothing, with some lines set. */
export function strategyWith(change: Partial<BotStrategy> = {}): BotStrategy {
  return {
    plan: '',
    build: [],
    produce: [],
    sell: [],
    buy: [],
    mine: [],
    deliver: [],
    haul: false,
    ...change,
  }
}

/** The first profile of the config without its mistakes, with some values set. */
export function profileWith(
  catalog: GameCatalog,
  change: Partial<BotProfileConfig> = {},
): BotProfileConfig {
  const [first] = catalog.config.bots.profiles
  if (first === undefined) {
    throw new Error('the config has no bot profile')
  }
  return {
    ...first,
    active_hours_utc: [...first.active_hours_utc],
    mistake_permille: 0,
    water_reserve_units: 0,
    ...change,
  }
}

/** A placed building that is idle, with some values set. */
export function building(
  type: string,
  level: number,
  change: Partial<StationBuilding> = {},
): StationBuilding {
  return {
    id: `building-${type}`,
    building_type: type,
    level,
    status: 'idle',
    upgrade_started_at: null,
    upgrade_finish_at: null,
    slot_index: 1,
    factory_job: null,
    next_level: null,
    ...change,
  }
}

/** A factory job. */
export function job(
  blueprint: string,
  change: Partial<NonNullable<StationBuilding['factory_job']>> = {},
): NonNullable<StationBuilding['factory_job']> {
  return {
    blueprint_id: blueprint,
    status: 'running',
    blocked_reason: null,
    target_cycles: 10,
    cycles_completed: 0,
    cycle_started_at: null,
    cycle_finish_at: null,
    slowdown_reason: null,
    ...change,
  }
}

/** A scanned asteroid near the station, scanned at `AT`. */
export function asteroid(
  id: string,
  composition: Readonly<Record<string, number>>,
  change: Partial<Extract<MapAsteroid, { is_scanned: true }>> = {},
): Extract<MapAsteroid, { is_scanned: true }> {
  return {
    id,
    x: 100,
    y: 0,
    is_scanned: true,
    in_scan_range: true,
    name: `Asteroid ${id}`,
    yield_multiplier: 1,
    composition: { ...composition },
    template_id: 'common_chondrite',
    scanned_remaining_units: 5000,
    scanned_at: hoursLater(0),
    ...change,
  }
}

/** A commodity at its target stock, where the spot price is `price`, with a spread of 10%. */
export function commodity(
  resource: string,
  price: number,
  change: Partial<HubCommodity> = {},
): HubCommodity {
  const stock = 10_000
  return {
    resource_id: resource,
    hub_buys: true,
    stock_units: stock,
    target_stock_units: stock,
    max_stock_units: 2 * stock,
    base_price_credits: price,
    elasticity: 1,
    spread: 0.1,
    spot_price_credits: price,
    bid_price_credits: price * 0.95,
    ask_price_credits: price * 1.05,
    price_range: { lowest_bid_credits: 0, highest_ask_credits: price * 10 },
    max_sale_units: stock,
    max_purchase_units: stock,
    spot_price_24h_ago_credits: price,
    spot_price_change_24h_credits: 0,
    traded_units_24h: 0,
    ...change,
  }
}

/** A hub an hour away. */
export function hub(id: string, commodities: HubCommodity[], change: Partial<Hub> = {}): Hub {
  return {
    id,
    name: id,
    operator: 'mars',
    x: 0,
    y: 0,
    distance_units: 100,
    leg_duration_ms: HOUR_MS,
    commodities,
    ...change,
  }
}

/** A contract with nothing delivered. */
export function contract(
  resource: string,
  change: Partial<ContractResponse> = {},
): ContractResponse {
  return {
    id: `contract-${resource}`,
    hub_id: 'ares_depot',
    resource_id: resource,
    reward_per_unit_credits: 10_000,
    demand_units: 1000,
    committed_units: 0,
    filled_at: null,
    budget_credits: 10_000_000,
    contribution: null,
    total_contributors: 0,
    leaderboard_top: [],
    previous: null,
    ...change,
  }
}

/** The current contract week, open to the station for `lastDeliveryHours` more hours. */
export function contractWeek(
  contracts: ContractResponse[],
  {
    mayDeliver = true,
    lastDeliveryHours = 72,
  }: { readonly mayDeliver?: boolean; readonly lastDeliveryHours?: number | null } = {},
): ContractsResponse {
  return {
    week: {
      id: 'week',
      opens_at: hoursLater(-66),
      closes_at: hoursLater(102),
      current: true,
      cycler_path: { entry: { x: 0, y: 0 }, exit: { x: 1, y: 1 } },
    },
    station: {
      position: { x: 0, y: 0 },
      freighter_speed_units_per_min: 10,
      last_delivery_at: lastDeliveryHours === null ? null : hoursLater(lastDeliveryHours),
      closest_approach_at: hoursLater(24),
    },
    delivery_gate: {
      min_trade_dock_level: 5,
      trade_dock_level: mayDeliver ? 5 : 1,
      station_may_deliver: mayDeliver,
    },
    contracts,
  }
}

/** A trip home from a hub with one purchase. */
export function purchaseTrip(
  resource: string,
  quantity: number,
  phase: 'outbound' | 'returning' | 'completed' = 'outbound',
): FreighterTripResponse {
  return {
    id: `trip-${resource}`,
    destination: 'hub',
    hub_id: 'ares_depot',
    phase,
    launched_at: hoursLater(0),
    arrive_at: hoursLater(1),
    return_at: hoursLater(2),
    transit_credits: 0,
    lines: [
      {
        resource_id: resource,
        side: 'purchase',
        quantity,
        total_credits: 1,
        commission_credits: 0,
      },
    ],
  }
}

/** A rig on its way to an asteroid. */
export function rigTrip(
  asteroidId: string,
  units: number,
): StationSnapshotResponse['active_mining_operations'][number] {
  return {
    id: `operation-${asteroidId}`,
    asteroid_id: asteroidId,
    status: 'flying_to_destination',
    phase_started_at: hoursLater(0),
    phase_finish_at: hoursLater(1),
    return_origin_progress: null,
    quantity: 0,
    quantity_target: units,
    cargo_capacity: units,
    estimated_asteroid_remaining_units: null,
    asteroid_remaining_units_at_launch: null,
    mining_rate_units_per_min: 10,
    travel_ms: HOUR_MS,
  }
}

/** What a test says about a view. Everything else is a healthy station with free vehicles. */
export interface ViewOptions {
  readonly levels?: Readonly<Record<string, number>>
  readonly buildings?: StationBuilding[]
  readonly inventory?: Readonly<Record<string, number>>
  readonly rigs?: number
  readonly rigTrips?: StationSnapshotResponse['active_mining_operations']
  readonly storageShare?: number
  readonly status?: Partial<StationSnapshotResponse['status']>
  readonly asteroids?: MapAsteroid[]
  readonly hubs?: Hub[]
  readonly freighters?: number
  readonly cargo?: number
  readonly credits?: number
  readonly trips?: FreighterTripResponse[]
  readonly contracts?: ContractsResponse | null
}

const CAPACITY_CM3 = 10_000_000_000

/** The starter station with one hub that trades nothing, changed by the options. */
export function viewWith(options: ViewOptions = {}): GameView {
  const levels = options.levels ?? {
    fusion_reactor: 1,
    storage: 1,
    scanner_survey: 1,
    mining_docks: 1,
  }
  const buildings =
    options.buildings ??
    Object.entries(levels).map(([type, level], index) =>
      building(type, level, { slot_index: index + 1 }),
    )
  const freighters = options.freighters ?? 1
  return {
    at: AT,
    station: {
      id: 'station',
      x: 0,
      y: 0,
      inventory: Object.entries(options.inventory ?? {}).map(([resource_key, amount]) => ({
        resource_key,
        amount,
      })),
      buildings,
      buildable_buildings: [],
      mining_rig_capacity: options.rigs ?? 1,
      docks_mining_rate_units_per_min: 10,
      mining_rig: { cargo_units: 200, move_speed_units_per_min: 10 },
      active_mining_operations: options.rigTrips ?? [],
      status: {
        power: { generation_w: 1, demand_w: 1, factor_permille: 1000 },
        heat: { production_mhps: 1, dissipation_mhps: 1, factor_permille: 1000 },
        storage: {
          used_cm3: (options.storageShare ?? 0.2) * CAPACITY_CM3,
          capacity_cm3: CAPACITY_CM3,
          over_capacity: false,
        },
        burned_resources: [],
        life_support_dry: false,
        efficiency_permille: 1000,
        slowdown_reason: null,
        allowed_factory_level: 1,
        ...options.status,
      },
      next_change_at: null,
      tier: { tier: 1, name: 'Outpost' },
    },
    map: {
      world_bounds: { min_x: -5000, max_x: 5000, min_y: -5000, max_y: 5000 },
      stations: [],
      hubs: [],
      asteroids: options.asteroids ?? [],
      scan_area: null,
      cycler: null,
    },
    hubs: {
      hubs: options.hubs ?? [hub('ares_depot', [])],
      trade_dock:
        freighters === 0
          ? null
          : {
              level: 1,
              commission_rate: 0.05,
              cargo_units: options.cargo ?? 500,
              max_active_freighters: freighters,
            },
    },
    wallet: { balance_credits: options.credits ?? 100_000, in_transit_credits: 0 },
    trips: options.trips ?? [],
    contracts: options.contracts ?? null,
  }
}
