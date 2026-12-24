import type { Hub } from '@beltwork/contracts'
import { unitVolumeCm3 } from './volume.js'
import type { TradeLine } from '@beltwork/domain'
import type { BotProfileConfig, BotStrategy } from '@beltwork/game-config'
import { isStorageHigh, type BuildStep } from './build.js'
import { absenceCycles, canRun, cycleMs, outputOf, producerOf } from './demand.js'
import { bestAsk, bestBid, commodityOf, priceTrip, purchaseCost } from './market.js'
import { miningMs } from './mining.js'
import { openContracts, reservedUnits, WATER } from './needs.js'
import type { GameRules } from './rules.js'
import { permille, unitsOf, type Units } from './units.js'
import { availableUnits, inventoryOf, lackingUnits, storageShare, type GameView } from './view.js'

/** Everything a decision about a trade reads. */
export interface TradeInput {
  readonly view: GameView
  readonly rules: GameRules
  readonly profile: BotProfileConfig
  readonly strategy: BotStrategy
  readonly step: BuildStep | null
  /** What the station lacks (`demandFor`). */
  readonly demand: Units
}

/** A trip to one hub that a bot wants to make. */
export interface TripPlan {
  readonly hub: Hub
  readonly lines: readonly TradeLine[]
  readonly reason: string
}

/** A resource to buy, and the rule that wants it. */
export interface PurchaseNeed {
  readonly resource: string
  readonly units: number
  readonly reason: string
  /** Whether a part of the units is of no use before the rest is there. */
  readonly whole: boolean
}

/**
 * The units a bot is ready to sell: what the strategy sells above the units it keeps, everything
 * when it hauls, and any surplus when its storage runs full. Never what the next building step or
 * the water reserve needs, never the stock that the strategy buys, and never what an open contract
 * of the strategy takes.
 */
export function salesOffer(input: TradeInput): Units {
  const { view, rules, profile, strategy, step, demand } = input
  const reserved = reservedUnits(profile, step)
  const delivered = new Set(openContracts(view, strategy).map((contract) => contract.resource_id))
  const keeps = new Map(strategy.sell.map(({ resource, keep }) => [resource, keep]))
  const stocks = new Map(strategy.buy.map(({ resource, units }) => [resource, units]))
  const full = isStorageHigh(storageShare(view), profile.storage_high_permille)
  const offer = new Map<string, number>()
  for (const [resource, held] of inventoryOf(view)) {
    if (delivered.has(resource)) {
      continue
    }
    const surplus =
      full && unitsOf(demand, resource) === 0 ? rules.play.surplus_keep_units : Infinity
    const wished = keeps.get(resource) ?? (strategy.haul ? 0 : Infinity)
    const units =
      held -
      Math.max(Math.min(surplus, wished), unitsOf(stocks, resource), unitsOf(reserved, resource))
    if (units >= 1) {
      offer.set(resource, Math.floor(units))
    }
  }
  return offer
}

/**
 * The materials worth buying, the most important first:
 *
 * - what the next building step and the water reserve lack, when a freighter brings it sooner than
 *   the rigs or the factories, or they cannot make it at all;
 * - the inputs of an idle factory, when its products sell for more than the inputs cost;
 * - the stocks that the strategy buys, at its price or below.
 */
export function purchaseNeeds(input: TradeInput): PurchaseNeed[] {
  const { view, rules, profile, strategy, step } = input
  const needs: PurchaseNeed[] = []
  for (const [resource, units] of lackingUnits(view, step?.cost ?? new Map<string, number>())) {
    if (buyingIsFaster(view, rules, resource, units)) {
      needs.push({
        resource,
        units,
        whole: true,
        reason: `buys ${resource} for ${step?.building ?? 'a building'}: sooner than making it`,
      })
    }
  }
  const reserve = new Map([[WATER, profile.water_reserve_units]])
  for (const [resource, units] of lackingUnits(view, reserve)) {
    if (buyingIsFaster(view, rules, resource, units)) {
      needs.push({ resource, units, whole: false, reason: `buys ${resource} for the reserve` })
    }
  }
  needs.push(...factoryInputNeeds(input))
  for (const { resource, units, max_price } of strategy.buy) {
    const lack = unitsOf(lackingUnits(view, new Map([[resource, units]])), resource)
    const ask = bestAsk(view, resource)?.ask ?? Infinity
    if (lack > 0 && (max_price === 0 || ask <= max_price)) {
      needs.push({ resource, units: lack, whole: false, reason: 'strategy buy list' })
    }
  }
  const seen = new Set<string>()
  return needs.filter(({ resource }) => !seen.has(resource) && seen.add(resource))
}

/** Whether a freighter brings units of a resource sooner than the station can get them itself. */
function buyingIsFaster(
  view: GameView,
  rules: GameRules,
  resource: string,
  units: number,
): boolean {
  const leg = bestAsk(view, resource)?.hub.leg_duration_ms ?? null
  if (leg === null) {
    return false
  }
  const producer = producerOf(view, rules, resource)
  const ownMs =
    producer === null
      ? miningMs(view, resource, units)
      : Math.ceil(units / outputOf(producer, resource)) * cycleMs(view, rules, producer)
  return 2 * leg < ownMs
}

/**
 * The inputs to buy for factories that have none for any blueprint in demand: those of the
 * blueprint with the best margin of its products, sold at the best bid, over its inputs, bought at
 * the best ask, when that margin is large enough.
 */
function factoryInputNeeds({ view, rules, profile, step, demand }: TradeInput): PurchaseNeed[] {
  const available = availableUnits(view)
  const reserved = reservedUnits(profile, step)
  const free = (resource: string) => unitsOf(available, resource) - unitsOf(reserved, resource)
  const commission = view.hubs.trade_dock?.commission_rate ?? 0
  return rules.factoryTypes.flatMap((buildingType) => {
    const wanted = [...rules.station.blueprints.values()].filter(
      (blueprint) =>
        blueprint.buildingType === buildingType &&
        canRun(view, blueprint) &&
        blueprint.outputs.some((line) => unitsOf(demand, line.resourceKey) > 0),
    )
    const hasInputs = wanted.some((blueprint) =>
      blueprint.inputs.every((line) => free(line.resourceKey) >= line.amount),
    )
    if (hasInputs) {
      return []
    }
    const best = wanted
      .map((blueprint) => {
        const cost = blueprint.inputs.reduce(
          (sum, line) => sum + line.amount * (bestAsk(view, line.resourceKey)?.ask ?? Infinity),
          0,
        )
        const income = blueprint.outputs.reduce(
          (sum, line) => sum + line.amount * (bestBid(view, line.resourceKey, 1)?.bid ?? 0),
          0,
        )
        return { blueprint, margin: (income * (1 - commission)) / cost - 1 }
      })
      .filter(({ margin }) => margin >= permille(rules.play.processing_min_margin_permille))
      .sort((left, right) => right.margin - left.margin)[0]
    if (best === undefined) {
      return []
    }
    const { blueprint } = best
    const cycles = Math.min(
      absenceCycles(view, rules, blueprint),
      ...blueprint.outputs.map((line) =>
        Math.ceil(unitsOf(demand, line.resourceKey) / line.amount),
      ),
    )
    return blueprint.inputs.flatMap((line): PurchaseNeed[] => {
      const units = cycles * line.amount - Math.max(0, free(line.resourceKey))
      return units > 0
        ? [
            {
              resource: line.resourceKey,
              units,
              whole: false,
              reason: `buys inputs of ${blueprint.id}: the products sell for more`,
            },
          ]
        : []
    })
  })
}

/**
 * The next trip a free freighter should make: the hub that has a material of the next building
 * step, and otherwise the one where the sales and the purchases are worth the most. Each good goes
 * to the hub that pays the most for it and each material comes from the cheapest one, so one trip
 * often does both. A good that the bot wants to buy is not sold: the game refuses a trip that
 * names a good twice. A trip with sales only must be worth the freighter's time.
 *
 * @returns The plan, or `null` when no trip is worth it.
 */
export function nextTrip(
  input: TradeInput,
  offer: Units,
  needs: readonly PurchaseNeed[],
): TripPlan | null {
  const { view, rules } = input
  const needed = new Set(needs.map(({ resource }) => resource))
  const spare = new Map([...offer].filter(([resource]) => !needed.has(resource)))
  let best: { readonly plan: TripPlan; readonly urgent: boolean; readonly value: number } | null =
    null
  for (const hub of view.hubs.hubs) {
    const sales = saleLines(view, hub, spare)
    const net = priceTrip(view, hub, sales)?.netProceedsCredits ?? 0
    const budget =
      (view.wallet.balance_credits + net) * permille(rules.play.purchase_wallet_permille)
    const bought = purchaseLines(input, hub, needs, budget)
    const lines = [...sales, ...bought.lines]
    const quote = priceTrip(view, hub, lines)
    if (quote === null) {
      continue
    }
    if (bought.lines.length === 0 && net < rules.play.min_trip_value_credits) {
      continue
    }
    const urgent = bought.whole
    const value = quote.netProceedsCredits + quote.purchaseCostCredits
    if (
      best === null ||
      (urgent && !best.urgent) ||
      (urgent === best.urgent && value > best.value)
    ) {
      const reasons = [...(sales.length > 0 ? ['sells at the best bid'] : []), ...bought.reasons]
      best = { plan: { hub, lines, reason: reasons.join('; ') }, urgent, value }
    }
  }
  return best?.plan ?? null
}

/** The sales of one trip to a hub: the goods it pays the most for, the dearest first. */
function saleLines(view: GameView, hub: Hub, offer: Units): TradeLine[] {
  let cargo = view.hubs.trade_dock?.cargo_units ?? 0
  const lines: TradeLine[] = []
  const goods = [...offer]
    .map(([resource, units]) => ({ resource, units, best: bestBid(view, resource, 1) }))
    .filter(({ best }) => best?.hub.id === hub.id)
    .sort((left, right) => (right.best?.bid ?? 0) - (left.best?.bid ?? 0))
  for (const { resource, units } of goods) {
    const room = commodityOf(hub, resource)?.max_sale_units ?? 0
    const quantity = Math.floor(Math.min(units, room, cargo))
    const line: TradeLine = { resourceId: resource, side: 'sale', quantity }
    // A line that would pay nothing after the commission refuses the whole trip.
    if (quantity > 0 && priceTrip(view, hub, [line]) !== null) {
      lines.push(line)
      cargo -= quantity
    }
  }
  return lines
}

/** The purchases of one trip to a hub, within the cargo, the storage and the budget. */
function purchaseLines(
  { view, rules }: TradeInput,
  hub: Hub,
  needs: readonly PurchaseNeed[],
  budgetCredits: number,
): { readonly lines: TradeLine[]; readonly reasons: string[]; readonly whole: boolean } {
  let cargo = view.hubs.trade_dock?.cargo_units ?? 0
  let budget = budgetCredits
  const { used_cm3, capacity_cm3 } = view.station.status.storage
  let roomCm3 = capacity_cm3 - used_cm3
  let whole = false
  const lines: TradeLine[] = []
  const reasons = new Set<string>()
  for (const need of needs) {
    const commodity = commodityOf(hub, need.resource)
    if (commodity === undefined || bestAsk(view, need.resource)?.hub.id !== hub.id) {
      continue
    }
    const volume = unitVolumeCm3(rules, need.resource)
    const wanted = Math.floor(
      Math.min(
        need.units,
        commodity.max_purchase_units,
        cargo,
        volume > 0 ? roomCm3 / volume : cargo,
      ),
    )
    if (wanted < 1) {
      continue
    }
    const cost = purchaseCost(commodity, wanted)
    const quantity = cost <= budget ? wanted : need.whole ? 0 : Math.floor((wanted * budget) / cost)
    if (quantity < 1) {
      continue
    }
    lines.push({ resourceId: need.resource, side: 'purchase', quantity })
    reasons.add(need.reason)
    whole ||= need.whole
    cargo -= quantity
    roomCm3 -= quantity * volume
    budget -= purchaseCost(commodity, quantity)
  }
  return { lines, reasons: [...reasons], whole }
}

/**
 * The haul with the largest margin now: for every commodity that two hubs trade, the ask at one
 * against the bid at the other less the commission, for as many units as the freighter, the stock,
 * the room at the other hub and the wallet allow.
 *
 * @returns The purchase that starts the haul, or `null` when no gap leaves enough margin.
 */
export function bestHaul({ view, rules }: TradeInput): TripPlan | null {
  const { play } = rules
  const commission = view.hubs.trade_dock?.commission_rate ?? 0
  const cargo = view.hubs.trade_dock?.cargo_units ?? 0
  const budget = view.wallet.balance_credits * permille(play.haul_wallet_permille)
  let best: { readonly plan: TripPlan; readonly margin: number } | null = null
  for (const from of view.hubs.hubs) {
    for (const buying of from.commodities) {
      const target = bestBid(view, buying.resource_id, play.haul_min_units)
      const selling = target === null ? undefined : commodityOf(target.hub, buying.resource_id)
      if (target === null || selling === undefined || target.hub.id === from.id) {
        continue
      }
      const ask = buying.ask_price_credits
      const margin = target.bid * (1 - commission) - ask
      if (margin < permille(play.haul_min_margin_permille) * ask) {
        continue
      }
      const quantity = Math.floor(
        Math.min(cargo, buying.max_purchase_units, selling.max_sale_units, budget / ask),
      )
      if (
        quantity < play.haul_min_units ||
        purchaseCost(buying, quantity) > view.wallet.balance_credits
      ) {
        continue
      }
      if (margin * quantity > (best?.margin ?? 0)) {
        const lines: TradeLine[] = [{ resourceId: buying.resource_id, side: 'purchase', quantity }]
        const reason = `hauls ${buying.resource_id} from ${from.id} to ${target.hub.id}`
        best = { plan: { hub: from, lines, reason }, margin: margin * quantity }
      }
    }
  }
  return best?.plan ?? null
}
