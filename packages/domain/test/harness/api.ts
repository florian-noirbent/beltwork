import type { BotSessionInput } from '@beltwork/bots'
import type {
  ContractsResponse,
  FreighterTripResponse,
  HubsResponse,
  MapSnapshotResponse,
  RouteContract,
  StationSnapshotResponse,
} from '@beltwork/contracts'
import {
  askPrice,
  bidPrice,
  buildingLevelEffects,
  closestApproach,
  constructionCost,
  constructionDurationMs,
  distanceUnits,
  factoryLevelGate,
  findBuiltStationBuilding,
  hubBuysCommodity,
  isDeliveryTrip,
  lastDeliveryInstant,
  miningRateMultiplierForLevel,
  miningRateUnitsPerMin,
  maxActiveFreighters,
  miningRigCapacityForLevel,
  priceRange,
  saleCommissionRate,
  spotPrice,
  stationBuildingLevels,
  stationBuildingStatus,
  stationScanArea,
  stationStatus,
  stationTier,
  stationTradeDockLevel,
  tradableQuantities,
  tradeTripLegMs,
  unmetLevelPrerequisites,
  type BuildingConstruction,
  type BuildingLevels,
  type StationBuildingState,
  type StationState,
  type TradeLine,
} from '../../src/index.js'
import { rigCargoUnits } from '../scenarios/first-hour.js'
import { isoInstant } from './instant.js'
import type { CommandResult, EconomyWorld } from './world.js'

/**
 * What `runBotSession` plays through in place of the HTTP API, with only the routes that a session
 * without a language model uses. A read settles the bot's station and answers in the shape of the
 * route's contract.
 *
 * It differs from the API in what no rule of a bot reads: ids are not UUIDs, a refusal is always a
 * 409, the map shows no other station, and `next_change_at`, the leaderboards, the 24 hour price
 * window and the previous week's terms are left empty.
 */
export function harnessApi(
  world: EconomyWorld,
  botId: string,
  now: () => number,
  onFailure: (error: Error) => void,
): BotSessionInput['api'] {
  const answer = (contract: RouteContract, inputs: Inputs): Answer => {
    const at = now()
    world.settle(botId, at)
    const station = () => ok(stationSnapshot(world, botId))
    const done = (result: CommandResult, body: () => Answer): Answer =>
      result.ok ? body() : refused(result.code)
    const { params = {}, body = {} } = inputs
    switch (`${contract.method} ${contract.path}`) {
      case 'GET /v1/station':
        return station()
      case 'GET /v1/map':
        return ok(mapSnapshot(world, botId))
      case 'GET /v1/hubs':
        return ok(hubs(world, botId, at))
      case 'GET /v1/wallet': {
        const { walletCredits, transitCredits } = world.station(botId)
        return ok({ balance_credits: walletCredits, in_transit_credits: transitCredits })
      }
      case 'GET /v1/trade/trips':
        return ok({ trips: trips(world.station(botId)) })
      case 'GET /v1/contracts': {
        const contracts = contractWeek(world, botId, at)
        return contracts === null
          ? { status: 404, body: { error: 'contract_week_not_found' } }
          : ok(contracts)
      }
      // Without crates to ask for, no bot helps another in the simulation.
      case 'GET /v1/help':
        return ok({
          belt_reputation: 0,
          options: [],
          request: null,
          next_request_at: null,
          requests_left: 0,
          incoming: [],
        })
      case 'POST /v1/asteroids/:id/scan': {
        const id = String(params.id)
        return done(world.scan(botId, at, id), () => {
          const scan = world.field(botId).find((asteroid) => asteroid.id === id)?.scan
          return ok({
            scanned: true,
            asteroid_id: id,
            remaining_units: scan?.remainingUnits ?? 0,
            scanned_at: isoInstant(scan?.at ?? at),
          })
        })
      }
      case 'POST /v1/mining/operations':
        return done(world.launchTo(botId, at, String(body.asteroid_id)), station)
      case 'POST /v1/station/buildings':
        return done(
          world.build(botId, at, String(body.building_type), Number(body.slot_index)),
          station,
        )
      case 'PATCH /v1/station/buildings/:buildingId':
        return done(world.upgrade(botId, at, String(params.buildingId)), station)
      case 'PUT /v1/station/buildings/:buildingId/production':
        return done(
          world.startJob(
            botId,
            at,
            String(params.buildingId),
            String(body.blueprint_id),
            body.mode === 'batch' ? Number(body.batch_count) : null,
          ),
          station,
        )
      case 'POST /v1/station/inventory/discard':
        return done(
          world.discard(botId, at, String(body.resource_key), Number(body.amount)),
          station,
        )
      case 'DELETE /v1/station/buildings/:buildingId/production':
        return done(world.stopJob(botId, at, String(params.buildingId)), station)
      case 'POST /v1/trade/trips':
        return done(commitTrip(world, botId, at, body), () => {
          const trip = trips(world.station(botId)).at(-1)
          const { walletCredits, transitCredits } = world.station(botId)
          return ok({
            trip,
            wallet: { balance_credits: walletCredits, in_transit_credits: transitCredits },
          })
        })
      default:
        throw new Error(`the harness does not answer ${contract.method} ${contract.path}`)
    }
  }
  return {
    // The bodies are built in the shape that the contract of each route declares.
    request: (route, inputs) => {
      try {
        return Promise.resolve(answer(route, inputs as Inputs) as never)
      } catch (thrown) {
        // A bot takes a failed request for a lost connection and plays on, so the run is told.
        const error = thrown instanceof Error ? thrown : new Error(String(thrown))
        onFailure(error)
        return Promise.reject(error)
      }
    },
  }
}

interface Inputs {
  readonly params?: Readonly<Record<string, unknown>>
  readonly body?: Readonly<Record<string, unknown>>
}

interface Answer {
  readonly status: number
  readonly body: unknown
}

const ok = (body: unknown): Answer => ({ status: 200, body })
const refused = (code: string): Answer => ({ status: 409, body: { error: code } })

function commitTrip(
  world: EconomyWorld,
  botId: string,
  at: number,
  body: Readonly<Record<string, unknown>>,
): CommandResult {
  const lines = body.lines as readonly Readonly<Record<string, unknown>>[]
  if (body.destination !== 'cycler') {
    return world.trade(
      botId,
      at,
      String(body.hub_id),
      lines.map((line): TradeLine => ({
        resourceId: String(line.resource_id),
        side: line.side === 'sale' ? 'sale' : 'purchase',
        quantity: Number(line.quantity),
        limitTotalCredits: Number(line.limit_total_credits),
      })),
    )
  }
  const week = world.weekAt(at)
  return world.deliver(
    botId,
    at,
    lines.map((line) => {
      const contract = week?.contracts.find((candidate) => candidate.id === line.contract_id)
      if (contract === undefined) {
        throw new Error(`no contract ${String(line.contract_id)} is open`)
      }
      return { resourceId: contract.template.resourceId, quantity: Number(line.quantity) }
    }),
  )
}

function costLines(cost: Readonly<Record<string, number>>) {
  return Object.entries(cost).map(([resource_key, amount]) => ({ resource_key, amount }))
}

function constructionLevel(building: BuildingConstruction, level: number, levels: BuildingLevels) {
  return {
    cost: costLines(constructionCost(building, level)),
    duration_sec: constructionDurationMs(building, level) / 1000,
    unmet_prerequisites: unmetLevelPrerequisites(building, level, levels).map((requirement) => ({
      building_type: requirement.buildingId,
      level: requirement.level,
      current_level: levels.get(requirement.buildingId) ?? 0,
    })),
  }
}

/** As `GET /v1/station` shows it. */
function stationSnapshot(world: EconomyWorld, botId: string): StationSnapshotResponse {
  const { rules } = world
  const state = world.station(botId)
  const stationRules = rules.scenario.station
  const levels = stationBuildingLevels(state)
  const status = stationStatus(state, stationRules)
  const { efficiency } = status
  const { docks } = rules.scenario
  const builtDocks = findBuiltStationBuilding(state, docks.buildingType)
  const tradeDockLevel = stationTradeDockLevel(state, rules.tradeDock)
  const tiers = rules.config.buildings.station_tiers
  const tier = stationTier(state.buildings, tiers)
  const field = world.field(botId)

  const building = (placed: StationBuildingState): StationSnapshotResponse['buildings'][number] => {
    const definition = rules.buildings.get(placed.buildingType)
    const next = placed.level + 1
    const gate = factoryLevelGate(placed.buildingType, levels, stationRules)
    const { job, upgrade } = placed
    if (job?.status === 'pending') {
      throw new Error(`the job of ${placed.id} has not been through the start pass`)
    }
    const cycle = job?.status === 'running' ? job.cycle : null
    return {
      id: placed.id,
      building_type: placed.buildingType,
      level: placed.level,
      status: stationBuildingStatus(placed),
      upgrade_started_at: upgrade ? isoInstant(upgrade.startedAt) : null,
      upgrade_finish_at: upgrade ? isoInstant(upgrade.finishAt) : null,
      slot_index: placed.slotIndex,
      factory_job:
        job === null
          ? null
          : {
              blueprint_id: job.blueprintId,
              status: job.status,
              blocked_reason: job.status === 'blocked' ? job.blockedReason : null,
              target_cycles: job.targetCycles,
              cycles_completed: job.cyclesCompleted,
              cycle_started_at: cycle ? isoInstant(cycle.startedAt) : null,
              cycle_finish_at: cycle ? isoInstant(cycle.startedAt + cycle.durationMs) : null,
              slowdown_reason: job.status === 'completed' ? null : status.slowdownReason,
            },
      next_level:
        definition === undefined || next > definition.max_level
          ? null
          : {
              level: next,
              ...constructionLevel(definition, next, levels),
              effects: buildingLevelEffects(placed.buildingType, placed.level, next, stationRules),
              life_support_gate: gate !== undefined && next > gate ? { allowed_level: gate } : null,
            },
    }
  }

  return {
    id: state.id,
    x: state.position.x,
    y: state.position.y,
    course: null,
    inventory: [...state.inventory]
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([resource_key, amount]) => ({ resource_key, amount })),
    buildings: state.buildings.map(building),
    mining_rig_capacity: builtDocks
      ? miningRigCapacityForLevel(builtDocks.level, docks.slotScaling)
      : 0,
    docks_mining_rate_units_per_min: builtDocks
      ? miningRateUnitsPerMin({
          rigSpeedUnitsPerMin: docks.rig.miningSpeedUnitsPerMin,
          docksRateMultiplier: miningRateMultiplierForLevel(builtDocks.level, docks.rateScaling),
          yieldMultiplier: 1,
        })
      : null,
    mining_rig: builtDocks
      ? {
          cargo_units: rigCargoUnits(state, docks),
          move_speed_units_per_min: docks.rig.moveSpeedUnitsPerMin,
        }
      : null,
    // The harness has no command for a course.
    drift: null,
    freighter_capacity:
      tradeDockLevel === 0 ? 0 : maxActiveFreighters(rules.tradeDock, tradeDockLevel),
    construction_queue: { capacity: 0, jobs: [] },
    mining_queue: { capacity: 0, trips: [] },
    active_mining_operations: state.miningOperations
      .filter((operation) => operation.completedAt === null)
      .map((operation) => ({
        id: operation.id,
        asteroid_id: operation.asteroidId,
        status: operation.phase,
        started_at: isoInstant(operation.startedAt),
        phase_started_at: isoInstant(operation.phaseStartedAt),
        phase_finish_at:
          operation.phaseFinishAt === null ? null : isoInstant(operation.phaseFinishAt),
        return_origin_progress: operation.phase === 'returning' ? 1 : null,
        quantity: operation.quantity,
        quantity_target: operation.quantityTarget,
        cargo_capacity: operation.cargoCapacity,
        estimated_asteroid_remaining_units:
          field.find((asteroid) => asteroid.id === operation.asteroidId)?.scan?.remainingUnits ??
          operation.estimatedAsteroidRemainingUnits,
        asteroid_remaining_units_at_launch: operation.asteroidRemainingUnitsAtLaunch,
        mining_rate_units_per_min: operation.miningRateUnitsPerMin,
        travel_ms: operation.travelMs,
      })),
    buildable_buildings: rules.config.buildings.buildings
      .filter((candidate) => candidate.enabled && !levels.has(candidate.id))
      .map((candidate) => ({
        id: candidate.id,
        name: candidate.name,
        ...constructionLevel(candidate, 1, levels),
      })),
    status: {
      power: {
        generation_w: efficiency.power.generationW,
        demand_w: efficiency.power.demandW,
        factor_permille: efficiency.powerPermille,
      },
      heat: {
        production_mhps: efficiency.heat.productionMhps,
        dissipation_mhps: efficiency.heat.dissipationMhps,
        factor_permille: efficiency.heatPermille,
      },
      storage: {
        used_cm3: status.storage.useCm3,
        capacity_cm3: status.storage.capacityCm3,
        over_capacity: status.storage.overCapacity,
      },
      burned_resources: status.burned.map((resource) => ({
        resource_key: resource.resourceKey,
        rate_millionths_per_ms: resource.millionthsPerMs,
        dry: resource.dry,
        dry_at: resource.dryAt === null ? null : isoInstant(resource.dryAt),
      })),
      life_support_dry: efficiency.lifeSupportDry,
      efficiency_permille: efficiency.stationPermille,
      slowdown_reason: status.slowdownReason,
      allowed_factory_level: status.allowedFactoryLevel,
    },
    next_change_at: null,
    // No bot reads more of it.
    tier: {
      tier,
      name: tiers.find((entry) => entry.tier === tier)?.name ?? `Tier ${tier}`,
      total_levels: 0,
      min_total_levels: 0,
      next: null,
    },
  }
}

/** As `GET /v1/map` shows it: the hubs, the bot's own asteroids and the cycler. */
function mapSnapshot(world: EconomyWorld, botId: string): MapSnapshotResponse {
  const { rules } = world
  const state = world.station(botId)
  const area = stationScanArea(state, rules.scenario.scanner)
  const bounds = rules.contracts.worldBounds
  const week = world.weekAt(state.lastSimulatedAt)
  return {
    world_bounds: {
      min_x: bounds.minX,
      max_x: bounds.maxX,
      min_y: bounds.minY,
      max_y: bounds.maxY,
    },
    stations: [],
    hubs: rules.config.hubs.hubs.map(({ id, name, operator, x, y }) => ({
      id,
      name,
      operator,
      x,
      y,
    })),
    asteroids: world.field(botId).map((asteroid) => {
      const shown = {
        id: asteroid.id,
        x: asteroid.position.x,
        y: asteroid.position.y,
        // The harness's asteroids stand still.
        positioned_at: new Date(state.lastSimulatedAt).toISOString(),
        drift: { x: 0, y: 0 },
        // Each bot has its own asteroids.
        occupied_until: null,
      }
      return asteroid.scan === null
        ? { ...shown, is_scanned: false as const }
        : {
            ...shown,
            is_scanned: true as const,
            yield_multiplier: asteroid.yieldMultiplier,
            composition: Object.fromEntries(asteroid.composition),
            template_id: asteroid.templateId,
            scanned_remaining_units: asteroid.scan.remainingUnits,
            scanned_at: isoInstant(asteroid.scan.at),
          }
    }),
    scan_area:
      area === null ? null : { x: area.center.x, y: area.center.y, range_units: area.rangeUnits },
    cycler:
      week === null
        ? null
        : {
            week_id: week.id,
            opens_at: isoInstant(week.opensAt),
            closes_at: isoInstant(week.closesAt),
            path: { entry: week.path.entry, exit: week.path.exit },
          },
  }
}

function hubs(world: EconomyWorld, botId: string, at: number): HubsResponse {
  const { rules } = world
  const state = world.station(botId)
  const level = stationTradeDockLevel(state, rules.tradeDock)
  return {
    hubs: rules.config.hubs.hubs.map((hub) => ({
      id: hub.id,
      name: hub.name,
      operator: hub.operator,
      x: hub.x,
      y: hub.y,
      distance_units: distanceUnits(state.position, hub),
      leg_duration_ms: tradeTripLegMs(state.position, hub, rules.tradeDock.freighter),
      commodities: hub.commodities.map(({ resource_id }) => {
        const parameters = world.markets.parameters(hub.id, resource_id)
        const stock = world.markets.stock(hub.id, resource_id, at)
        const buys = hubBuysCommodity(parameters)
        const range = priceRange(parameters)
        const tradable = tradableQuantities(parameters, stock)
        const spot = spotPrice(parameters, stock)
        return {
          resource_id,
          hub_buys: buys,
          stock_units: stock,
          target_stock_units: parameters.targetStock,
          max_stock_units: parameters.maxStock,
          base_price_credits: parameters.basePrice,
          elasticity: parameters.elasticity,
          spread: parameters.spread,
          spot_price_credits: spot,
          bid_price_credits: buys ? bidPrice(parameters, stock) : null,
          ask_price_credits: askPrice(parameters, stock),
          price_range: {
            lowest_bid_credits: buys ? range.lowestBid : null,
            highest_ask_credits: range.highestAsk,
          },
          max_sale_units: tradable.maxSale,
          max_purchase_units: tradable.maxPurchase,
          spot_price_24h_ago_credits: spot,
          spot_price_change_24h_credits: 0,
          traded_units_24h: 0,
        }
      }),
    })),
    trade_dock:
      level === 0
        ? null
        : {
            level,
            commission_rate: saleCommissionRate(rules.tradeDock, level),
            cargo_units: rules.tradeDock.freighter.cargoUnits,
            max_active_freighters: maxActiveFreighters(rules.tradeDock, level),
          },
  }
}

/** In the order they left. */
function trips(state: StationState): FreighterTripResponse[] {
  return state.tradeTrips.map((trip): FreighterTripResponse => {
    const shown = {
      id: trip.id,
      phase: trip.phase,
      launched_at: isoInstant(trip.launchedAt),
      arrive_at: isoInstant(trip.arriveAt),
      return_at: isoInstant(trip.returnAt),
      transit_credits: 0,
    }
    if (isDeliveryTrip(trip)) {
      return {
        ...shown,
        destination: 'cycler',
        contract_week_id: trip.contractWeekId,
        meeting_point: trip.meetingPoint,
        lines: trip.lines.map((line) => ({
          side: 'deliver',
          contract_id: line.contractId,
          resource_id: line.resourceId,
          quantity: line.quantity,
          total_credits: line.totalCredits,
        })),
      }
    }
    if (trip.destination === 'station') {
      throw new Error('the harness offers no help requests, so no freighter carries a help crate')
    }
    return {
      ...shown,
      destination: 'hub',
      hub_id: trip.hubId,
      lines: trip.lines.map((line) => ({
        resource_id: line.resourceId,
        side: line.side,
        quantity: line.quantity,
        total_credits: line.totalCredits,
        commission_credits: line.commissionCredits,
      })),
    }
  })
}

/** `null` before the first week. */
function contractWeek(world: EconomyWorld, botId: string, at: number): ContractsResponse | null {
  const week = world.weekAt(at)
  if (week === null) {
    return null
  }
  const { rules } = world
  const state = world.station(botId)
  const speed = rules.tradeDock.freighter.moveSpeedUnitsPerMin
  const last = lastDeliveryInstant(week.path, week, state.position, speed)
  const level = stationTradeDockLevel(state, rules.tradeDock)
  return {
    week: {
      id: week.id,
      opens_at: isoInstant(week.opensAt),
      closes_at: isoInstant(week.closesAt),
      current: true,
      cycler_path: { entry: week.path.entry, exit: week.path.exit },
    },
    station: {
      position: state.position,
      freighter_speed_units_per_min: speed,
      last_delivery_at: last === null ? null : isoInstant(last),
      closest_approach_at: isoInstant(closestApproach(week.path, week, state.position)),
    },
    delivery_gate: {
      min_trade_dock_level: rules.contracts.minTradeDockLevel,
      trade_dock_level: level,
      station_may_deliver: level >= rules.contracts.minTradeDockLevel,
    },
    // No bot reads its reputation.
    reputation: { belt: 0, mars: 0, moon: 0 },
    reputation_bonus_permille: 500,
    contracts: week.contracts.map((contract) => ({
      id: contract.id,
      hub_id: contract.template.hubId,
      resource_id: contract.template.resourceId,
      reward_per_unit_credits: contract.terms.rewardPerUnit,
      demand_units: contract.terms.demandUnits,
      committed_units: contract.committedUnits,
      filled_at: contract.filledAt === null ? null : isoInstant(contract.filledAt),
      budget_credits: contract.terms.budgetCredits,
      contribution: null,
      total_contributors: contract.contributions.size,
      reputation_bonus_places: 1,
      leaderboard_top: [],
    })),
  }
}
