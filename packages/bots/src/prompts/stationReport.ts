import { constructionCost, constructionDurationMs } from '@beltwork/domain'
import type { GameRules } from '../game/rules.js'
import { incomingUnits, inventoryOf, type GameView } from '../game/view.js'
import { miningOptions } from '../game/mining.js'
import { hoursAndMinutes, unitList, utcMinute } from './text.js'

/** The station as a few lines: levels, stock, storage, constraints, rigs, factories, freighters. */
export function stationSummary(view: GameView): string {
  const { station, wallet, trips, hubs } = view
  const { status } = station
  const buildings = station.buildings.map((building) => {
    const state =
      building.status === 'idle' || building.upgrade_finish_at === null
        ? ''
        : ` (${building.status}, done ${utcMinute(Date.parse(building.upgrade_finish_at))})`
    return `${building.building_type} ${String(building.level)}${state}`
  })
  const jobs = station.buildings.flatMap(({ building_type, factory_job: job }) =>
    job === null
      ? []
      : [
          `${building_type}: ${job.blueprint_id} ${job.status}${job.blocked_reason === null ? '' : ` (${job.blocked_reason})`}, ${String(job.cycles_completed)}${job.target_cycles === null ? '' : `/${String(job.target_cycles)}`} cycles`,
        ],
  )
  const away = trips.filter((trip) => trip.phase !== 'completed').length
  const storage =
    status.storage.capacity_cm3 === 0
      ? 'none'
      : `${String(Math.round((100 * status.storage.used_cm3) / status.storage.capacity_cm3))}% full`
  return [
    `Buildings: ${buildings.join(', ')}`,
    `Inventory: ${unitList(inventoryOf(view))}`,
    `On the way home: ${unitList(incomingUnits(view))}`,
    `Credits: ${String(wallet.balance_credits)}, and ${String(wallet.in_transit_credits)} in transit`,
    `Storage: ${storage}`,
    `Factory efficiency: ${String(status.efficiency_permille / 10)}%${status.slowdown_reason === null ? '' : ` (${status.slowdown_reason})`}`,
    `Factory level that life support allows: ${String(status.allowed_factory_level)}`,
    `Rigs out: ${String(station.active_mining_operations.length)} of ${String(station.mining_rig_capacity)}`,
    `Freighters out: ${String(away)} of ${String(hubs.trade_dock?.max_active_freighters ?? 0)}`,
    `Factory jobs: ${jobs.length === 0 ? 'none' : jobs.join('; ')}`,
  ].join('\n')
}

/** What the next level of every building costs, and how long it takes. */
export function nextLevels(view: GameView, rules: GameRules): string {
  return rules.catalog.config.buildings.buildings
    .filter((building) => building.enabled)
    .flatMap((building) => {
      const placed = view.station.buildings.find((entry) => entry.building_type === building.id)
      const level = (placed?.level ?? 0) + 1
      if (level > building.max_level) {
        return []
      }
      const cost = Object.entries(constructionCost(building, level))
      const time = hoursAndMinutes(constructionDurationMs(building, level))
      return [`${building.id} ${String(level)}: ${unitList(cost)}, ${time}`]
    })
    .join('\n')
}

/** The scanned asteroids in range, by kind, with the shortest rig trip to each kind. */
export function asteroidSummary(view: GameView): string {
  const kinds = new Map<string, { count: number; units: number; shortestMs: number }>()
  for (const { asteroid, trip } of miningOptions(view)) {
    const name = asteroid.name ?? asteroid.template_id
    const kind = kinds.get(name) ?? { count: 0, units: 0, shortestMs: Infinity }
    kinds.set(name, {
      count: kind.count + 1,
      units: kind.units + asteroid.scanned_remaining_units,
      shortestMs: Math.min(kind.shortestMs, trip.roundTripMs),
    })
  }
  const lines = [...kinds].map(
    ([name, { count, units, shortestMs }]) =>
      `${name}: ${String(count)}, ${String(units)} units left, shortest trip ${hoursAndMinutes(shortestMs)}`,
  )
  return lines.length === 0 ? 'none scanned yet' : lines.join('\n')
}

/** The hubs with the prices of every good. */
export function marketSummary(view: GameView): string {
  return view.hubs.hubs
    .flatMap((hub) => [
      `${hub.id}, ${hub.leg_duration_ms === null ? 'no route' : `${hoursAndMinutes(2 * hub.leg_duration_ms)} there and back`}:`,
      ...hub.commodities.map((commodity) => {
        const change = Math.round(commodity.spot_price_change_24h_credits)
        const pays =
          commodity.bid_price_credits === null
            ? 'does not buy'
            : `pays ${String(Math.round(commodity.bid_price_credits))} (room ${String(commodity.max_sale_units)})`
        return `  ${commodity.resource_id}: ${pays}, asks ${String(Math.round(commodity.ask_price_credits))} (stock ${String(commodity.stock_units)}), 24h ${change >= 0 ? '+' : ''}${String(change)}`
      }),
    ])
    .join('\n')
}

/** The contract week: the cycler's reach from the station, and every contract's progress. */
export function contractSummary(view: GameView): string {
  const { contracts } = view
  if (contracts === null) {
    return 'no contracts this week'
  }
  const { delivery_gate: gate, station, week } = contracts
  const lastAt = station?.last_delivery_at ?? null
  return [
    gate.station_may_deliver
      ? 'This station may deliver.'
      : `This station may not deliver yet: Trade Dock ${String(gate.trade_dock_level)}, needs ${String(gate.min_trade_dock_level)}.`,
    `Week ends ${utcMinute(Date.parse(week.closes_at))}. Last departure that still meets the cycler: ${lastAt === null ? 'none' : utcMinute(Date.parse(lastAt))}. Cycler nearest: ${station === null ? 'unknown' : utcMinute(Date.parse(station.closest_approach_at))}.`,
    ...contracts.contracts.map(
      (contract) =>
        `${contract.resource_id} for ${contract.hub_id}: ${String(contract.reward_per_unit_credits)} credits each, ${String(contract.committed_units)} of ${String(contract.demand_units)} delivered, by this station ${contract.contribution === null ? '0' : `${String(contract.contribution.units)} (rank ${String(contract.contribution.rank)})`}`,
    ),
  ].join('\n')
}
