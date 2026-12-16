import {
  bidPrice,
  curveValue,
  isDeliveryTrip,
  netWorthCalculator,
  spotPrice,
  stationBuildingStatus,
  targetFillMs,
  type LedgerEntryKind,
  type NetWorth,
  type Point,
} from '../../src/index.js'
import type { HarnessContract, HarnessWeek } from './board.js'
import { walletAccountId } from './ledger.js'
import { isDeliveringBot, HOUR_MS, type EconomyRun } from './run.js'
import { add, type GoodsFlows, type Units } from './world.js'

/**
 * The report of the economy harness (roadmap item `P7-06`): every figure of a finished run that
 * the roadmap item names, computed from the world's books. `format.ts` gives it its text form, which
 * `README.md` next to this file documents. Nothing here changes the run.
 */

/** A commodity counts as full when a full freighter of it no longer fits below `max_stock`. */
const FULL_ROOM_FREIGHTERS = 1
/** A commodity counts as empty when a full freighter of it can no longer be bought. */
const EMPTY_STOCK_FREIGHTERS = 1

/** One contract of a week in the report. */
export interface ContractLine {
  readonly hubId: string
  readonly resourceId: string
  readonly budgetCredits: number
  readonly rewardPerUnit: number
  readonly demandUnits: number
  readonly deliveredUnits: number
  /** `deliveredUnits / demandUnits`. */
  readonly fillRatio: number
  /** Hours from the week's opening to the commit that filled it, or `null` when not filled. */
  readonly filledAfterHours: number | null
  /** Whether it was filled at or after the target time. */
  readonly filledOnTarget: boolean
  /** The reward against the week before, in thousandths, or `null` in the first week. */
  readonly stepPermille: number | null
  /** The limit of the price range the reward is at, or `null` inside it. */
  readonly atLimit: 'min' | 'max' | null
  /** The bot that delivered most, and its share of the delivered units. */
  readonly topContributor: { readonly botId: string; readonly share: number } | null
  /** Credits the deliveries paid. */
  readonly paidCredits: number
}

/** The delivery trips of one bot in a week. */
export interface TripTimes {
  readonly botId: string
  readonly trips: number
  /** Mean minutes from the commit to the meeting, or `null` without a trip. */
  readonly meanOutboundMinutes: number | null
  /** Mean minutes from the commit to the freighter's return, or `null` without a trip. */
  readonly meanTotalMinutes: number | null
}

/** One week of the run in the report. */
export interface WeekLine {
  readonly index: number
  readonly opensAt: number
  readonly dailyActivePlayers: number
  readonly path: HarnessWeek['path']
  readonly contracts: readonly ContractLine[]
  /** The sum of the week's budgets: what its contracts could issue. */
  readonly budgetsCredits: number
  /** What its contracts issued: the `contract_reward` entries of its deliveries. */
  readonly issuedCredits: number
  /** Ledger entries dated in the week, by kind. */
  readonly entries: ReadonlyMap<LedgerEntryKind, number>
  /** `hub_sale - hub_purchase - commission`: what the hubs paid out net. */
  readonly hubNetCredits: number
  /**
   * Sinks over faucets in thousandths with the hubs counted net: the faucets are the starting
   * grants, the contract rewards and the hubs' net payout when positive, the sinks the hubs' net
   * intake when negative. `null` when the week has no faucet.
   */
  readonly ratioPermille: number | null
  /** The same ratio with every entry counted gross, as the ledger tags them. */
  readonly grossRatioPermille: number | null
  /** Where the ratio stands against `sink_faucet_target`: `null` without a target. */
  readonly targetCheck: 'below' | 'within' | 'above' | null
  /** The money supply at the week's end and per bot that had joined. */
  readonly moneySupply: number
  readonly moneySupplyPerPlayer: number
  /** Units the contracts destroyed, by resource. */
  readonly unitsDestroyed: Units
  readonly tripTimes: readonly TripTimes[]
}

/** One hub commodity over the run. */
export interface CommodityLine {
  readonly hubId: string
  readonly resourceId: string
  readonly seedStock: number
  readonly maxStock: number
  readonly finalStock: number
  readonly minStock: number
  readonly highestStock: number
  readonly finalSpot: number
  readonly finalBid: number
  /** Hours sampled with less room than a full freighter. */
  readonly hoursFull: number
  /** Hours sampled with less stock than a full freighter. */
  readonly hoursEmpty: number
  /** Hours from the run's start to the first full sample, or `null`. */
  readonly firstFullAfterHours: number | null
  /** What the commodity paid out net: sale proceeds less commissions less purchase costs. */
  readonly netPaidCredits: number
  /** The bound of the design: `(1 - spread / 2) * value(target_stock, max_stock)`. */
  readonly boundCredits: number
  readonly unitsSold: number
  readonly unitsBought: number
  /** Units the drift added, net; zero without drift. */
  readonly driftUnits: number
}

/** One bot over the run. */
export interface BotLine {
  readonly botId: string
  readonly role: string
  readonly label: string
  readonly position: Point
  readonly joinedAt: number
  /** Credits it holds at the end less its starting grant. */
  readonly earnedCredits: number
  readonly creditsPerHour: number
  /** Earned credits per unit sold or delivered, or `null` when it moved none. */
  readonly creditsPerUnit: number | null
  readonly unitsSold: number
  readonly unitsBought: number
  readonly unitsDelivered: number
  readonly rigLoads: number
  /** Mean rig round trip in minutes, by template. */
  readonly rigTripMinutes: ReadonlyMap<string, number>
  /**
   * The time its factories would need at full speed to make what they made, as a share of the time
   * since it joined, by building.
   */
  readonly factoryLoad: ReadonlyMap<string, number>
  /** Launches refused because the storage was full. */
  readonly storageFullRefusals: number
  readonly netWorth: NetWorth
  /** Its share of the total net worth of the bots. */
  readonly wealthShare: number
}

/** The credits and units of the delivering bots over a run. */
export interface ContractorTotals {
  readonly credits: number
  readonly units: number
  readonly creditsPerUnit: number | null
}

/** The trips of the bots that deliver, by station position. */
export interface PositionLine {
  readonly position: string
  readonly trips: number
  readonly meanOutboundMinutes: number | null
  readonly meanTotalMinutes: number | null
}

/** Everything the report states about a run. */
export interface EconomyReport {
  readonly weeks: readonly WeekLine[]
  readonly commodities: readonly CommodityLine[]
  readonly bots: readonly BotLine[]
  readonly positions: readonly PositionLine[]
  /** The money supply at the start of each day and at the end, with the bots that had joined. */
  readonly moneyByDay: readonly { at: number; moneySupply: number; perPlayer: number }[]
  /** Growth of the money supply per daily active player and week, over the whole run. */
  readonly moneyGrowthPerPlayerWeek: number
  /** Weeks each template's reward spent at a limit of its price range, by resource. */
  readonly weeksAtLimit: ReadonlyMap<string, number>
  readonly contractors: ContractorTotals
  /** The goods of the world by cause, by resource. */
  readonly goods: readonly GoodsLine[]
  /** Refusals by bot, action and code. */
  readonly refusals: ReadonlyMap<string, number>
  /** The Gini coefficient of the bots' net worth, from 0 (equal) to 1. */
  readonly wealthGini: number
}

/** The goods of one resource: at the start, by cause and at the end. */
export interface GoodsLine {
  readonly resourceId: string
  readonly start: number
  readonly startingKits: number
  readonly mined: number
  readonly stationProcess: number
  readonly construction: number
  readonly delivered: number
  readonly drift: number
  readonly end: number
}

/**
 * Computes the report of a finished run.
 *
 * @param run The run.
 * @returns The report.
 */
export function economyReport(run: EconomyRun): EconomyReport {
  const weeks = run.world.board.weeks().map((week) => weekLine(run, week))
  const bots = botLines(run)
  return {
    weeks,
    commodities: commodityLines(run),
    bots,
    positions: positionLines(run),
    moneyByDay: run.moneySamples.map((sample) => ({
      at: sample.at,
      moneySupply: sample.moneySupply,
      perPlayer: sample.players === 0 ? 0 : sample.moneySupply / sample.players,
    })),
    moneyGrowthPerPlayerWeek: moneyGrowth(run),
    weeksAtLimit: weeksAtLimit(weeks),
    contractors: contractorTotals(run),
    goods: goodsLines(run),
    refusals: refusalCounts(run),
    wealthGini: gini(bots.map((bot) => bot.netWorth.totalCredits)),
  }
}

function weekLine(run: EconomyRun, week: HarnessWeek): WeekLine {
  const { world } = run
  const previous = world.board.weeks()[week.index - 1]
  const entries = world.ledger.totalsByKind(week.opensAt, week.closesAt)
  const get = (kind: LedgerEntryKind) => entries.get(kind) ?? 0
  const hubNetCredits = get('hub_sale') - get('hub_purchase') - get('commission')
  const faucets = get('starting_grant') + get('contract_reward') + Math.max(0, hubNetCredits)
  const sinks = Math.max(0, -hubNetCredits)
  const grossFaucets = get('starting_grant') + get('contract_reward') + get('hub_sale')
  const grossSinks = get('hub_purchase') + get('commission')
  const ratioPermille = faucets === 0 ? null : Math.round((1000 * sinks) / faucets)
  const target = world.rules.contracts.sinkFaucetTarget
  const money = run.moneySamples.filter((sample) => sample.at <= week.closesAt).at(-1)
  const unitsDestroyed = new Map<string, number>()
  for (const contract of week.contracts) {
    add(unitsDestroyed, contract.template.resourceId, contract.committedUnits)
  }
  return {
    index: week.index,
    opensAt: week.opensAt,
    dailyActivePlayers: week.countedPlayerDays / 7,
    path: week.path,
    contracts: week.contracts.map((contract) => contractLine(week, contract, previous)),
    budgetsCredits: week.contracts.reduce((sum, contract) => sum + contract.terms.budgetCredits, 0),
    issuedCredits: week.contracts.reduce((sum, contract) => sum + contract.paidCredits, 0),
    entries,
    hubNetCredits,
    ratioPermille,
    grossRatioPermille: grossFaucets === 0 ? null : Math.round((1000 * grossSinks) / grossFaucets),
    targetCheck:
      target === null || ratioPermille === null
        ? null
        : ratioPermille < target.minPermille
          ? 'below'
          : ratioPermille > target.maxPermille
            ? 'above'
            : 'within',
    moneySupply: money?.moneySupply ?? 0,
    moneySupplyPerPlayer:
      money === undefined || money.players === 0 ? 0 : money.moneySupply / money.players,
    unitsDestroyed,
    tripTimes: tripTimes(run, (trip) => trip.weekIndex === week.index),
  }
}

function contractLine(
  week: HarnessWeek,
  contract: HarnessContract,
  previous: HarnessWeek | undefined,
): ContractLine {
  const { terms, template } = contract
  const before = previous?.contracts.find(
    (candidate) => candidate.template.resourceId === template.resourceId,
  )
  const filledAfterMs = contract.filledAt === null ? null : contract.filledAt - week.opensAt
  let top: ContractLine['topContributor'] = null
  for (const [botId, units] of contract.contributions) {
    const share = units / Math.max(1, contract.committedUnits)
    if (top === null || share > top.share) {
      top = { botId, share }
    }
  }
  return {
    hubId: template.hubId,
    resourceId: template.resourceId,
    budgetCredits: terms.budgetCredits,
    rewardPerUnit: terms.rewardPerUnit,
    demandUnits: terms.demandUnits,
    deliveredUnits: contract.committedUnits,
    fillRatio: contract.committedUnits / terms.demandUnits,
    filledAfterHours: filledAfterMs === null ? null : filledAfterMs / HOUR_MS,
    filledOnTarget: filledAfterMs !== null && filledAfterMs >= targetFillMs(template.controller),
    stepPermille:
      before === undefined
        ? null
        : Math.round((1000 * terms.rewardPerUnit) / before.terms.rewardPerUnit),
    atLimit:
      terms.rewardPerUnit === template.priceRange.minCredits
        ? 'min'
        : terms.rewardPerUnit === template.priceRange.maxCredits
          ? 'max'
          : null,
    topContributor: top,
    paidCredits: contract.paidCredits,
  }
}

function tripTimes(
  run: EconomyRun,
  include: (trip: EconomyRun['world']['deliveryTrips'][number]) => boolean,
): TripTimes[] {
  return run.bots
    .filter((bot) => isDeliveringBot(bot.profile))
    .map((bot) => {
      const trips = run.world.deliveryTrips.filter(
        (trip) => trip.botId === bot.profile.id && include(trip),
      )
      return {
        botId: bot.profile.id,
        trips: trips.length,
        meanOutboundMinutes: mean(trips.map((trip) => trip.outboundMs / 60_000)),
        meanTotalMinutes: mean(trips.map((trip) => (trip.returnAt - trip.launchedAt) / 60_000)),
      }
    })
}

function commodityLines(run: EconomyRun): CommodityLine[] {
  const { world } = run
  const cargo = world.freighter().cargoUnits
  const lines: CommodityLine[] = []
  for (const hub of world.rules.hubs) {
    for (const [resourceId, parameters] of hub.commodities) {
      const key = `${hub.id}/${resourceId}`
      const stocks = run.hubSamples.map((sample) => ({
        at: sample.at,
        stock: sample.stocks.get(key) ?? 0,
      }))
      const hourly = stocks.slice(0, -1)
      const isFull = (stock: number) => parameters.maxStock - stock < FULL_ROOM_FREIGHTERS * cargo
      const isEmpty = (stock: number) => stock < EMPTY_STOCK_FREIGHTERS * cargo
      const firstFull = hourly.find((sample) => isFull(sample.stock))
      const trades = world.markets
        .trades()
        .filter((trade) => trade.hubId === hub.id && trade.resourceId === resourceId)
      let netPaidCredits = 0
      let unitsSold = 0
      let unitsBought = 0
      for (const trade of trades) {
        if (trade.side === 'sale') {
          netPaidCredits += trade.totalCredits - trade.commissionCredits
          unitsSold += trade.quantity
        } else {
          netPaidCredits -= trade.totalCredits
          unitsBought += trade.quantity
        }
      }
      const finalStock = world.markets.stock(hub.id, resourceId, run.endAt)
      const all = stocks.map((sample) => sample.stock)
      lines.push({
        hubId: hub.id,
        resourceId,
        seedStock: world.markets.seed(hub.id, resourceId),
        maxStock: parameters.maxStock,
        finalStock,
        minStock: Math.min(...all),
        highestStock: Math.max(...all),
        finalSpot: spotPrice(parameters, finalStock),
        finalBid: bidPrice(parameters, finalStock),
        hoursFull: hourly.filter((sample) => isFull(sample.stock)).length,
        hoursEmpty: hourly.filter((sample) => isEmpty(sample.stock)).length,
        firstFullAfterHours:
          firstFull === undefined ? null : (firstFull.at - run.startAt) / HOUR_MS,
        netPaidCredits,
        boundCredits:
          (1 - parameters.spread / 2) *
          curveValue(parameters, parameters.targetStock, parameters.maxStock),
        unitsSold,
        unitsBought,
        driftUnits: world.markets.driftedUnits(hub.id, resourceId, run.endAt),
      })
    }
  }
  return lines
}

function botLines(run: EconomyRun): BotLine[] {
  const { world } = run
  const rules = world.rules
  const netWorth = netWorthCalculator({
    resourceValues: rules.referenceValues,
    buildingCurves: rules.buildings,
  })
  const grant = rules.config.newStation.starting_credits
  const lines = run.bots
    .filter((bot) => world.botIds().includes(bot.profile.id))
    .map((bot) => {
      const botId = bot.profile.id
      const station = world.station(botId)
      const joinedAt = joinInstant(run, botId)
      const hours = (run.endAt - joinedAt) / HOUR_MS
      const earnedCredits = station.walletCredits + station.transitCredits - grant
      const trades = world.markets.trades().filter((trade) => trade.botId === botId)
      const unitsSold = trades
        .filter((trade) => trade.side === 'sale')
        .reduce((sum, trade) => sum + trade.quantity, 0)
      const unitsBought = trades
        .filter((trade) => trade.side === 'purchase')
        .reduce((sum, trade) => sum + trade.quantity, 0)
      const unitsDelivered = world.deliveryTrips
        .filter((trip) => trip.botId === botId)
        .reduce(
          (sum, trip) => sum + trip.lines.reduce((lines, line) => lines + line.quantity, 0),
          0,
        )
      const rigTrips = world.rigTrips.filter((trip) => trip.botId === botId)
      const rigTripMinutes = new Map<string, number>()
      for (const templateId of new Set(rigTrips.map((trip) => trip.templateId))) {
        const durations = rigTrips
          .filter((trip) => trip.templateId === templateId)
          .map((trip) => (trip.returnedAt - trip.launchedAt) / 60_000)
        rigTripMinutes.set(templateId, mean(durations) ?? 0)
      }
      const factoryLoad = new Map<string, number>()
      for (const [buildingType, byBlueprint] of world.factoryCycles.get(botId) ?? []) {
        const level =
          station.buildings.find((building) => building.buildingType === buildingType)?.level ?? 1
        let busyMs = 0
        for (const [blueprintId, cycles] of byBlueprint) {
          busyMs += cycles * world.fullSpeedCycleMs(blueprintId, level)
        }
        factoryLoad.set(buildingType, busyMs / (run.endAt - joinedAt))
      }
      const freighterCargo: Record<string, number> = {}
      for (const trip of station.tradeTrips) {
        if (!isDeliveryTrip(trip) && trip.phase !== 'completed') {
          for (const line of trip.lines) {
            if (line.side === 'purchase') {
              freighterCargo[line.resourceId] =
                (freighterCargo[line.resourceId] ?? 0) + line.quantity
            }
          }
        }
      }
      return {
        botId,
        role: bot.profile.role,
        label: bot.profile.label,
        position: bot.profile.position,
        joinedAt,
        earnedCredits,
        creditsPerHour: earnedCredits / hours,
        creditsPerUnit:
          unitsSold + unitsDelivered === 0 ? null : earnedCredits / (unitsSold + unitsDelivered),
        unitsSold,
        unitsBought,
        unitsDelivered,
        rigLoads: rigTrips.length,
        rigTripMinutes,
        factoryLoad,
        storageFullRefusals: world.refusals.filter(
          (refusal) =>
            refusal.botId === botId &&
            refusal.action === 'launch' &&
            refusal.code === 'storage_full',
        ).length,
        netWorth: netWorth({
          walletCredits: station.walletCredits,
          transitCredits: station.transitCredits,
          inventory: Object.fromEntries(station.inventory),
          freighterCargo,
          buildings: station.buildings.map((building) => ({
            buildingType: building.buildingType,
            level: building.level,
            status: stationBuildingStatus(building),
          })),
        }),
        wealthShare: 0,
      }
    })
  const total = lines.reduce((sum, line) => sum + line.netWorth.totalCredits, 0)
  return lines.map((line) => ({
    ...line,
    wealthShare: total === 0 ? 0 : line.netWorth.totalCredits / total,
  }))
}

/** The instant the bot joined: its starting grant, or the run's start. */
function joinInstant(run: EconomyRun, botId: string): number {
  const grant = run.world.ledger
    .postings()
    .find(
      (posting) =>
        posting.kind === 'starting_grant' && posting.accountId === walletAccountId(botId),
    )
  return grant?.at ?? run.startAt
}

function positionLines(run: EconomyRun): PositionLine[] {
  const byPosition = new Map<string, EconomyRun['world']['deliveryTrips'][number][]>()
  for (const trip of run.world.deliveryTrips) {
    const profile = run.bots.find((bot) => bot.profile.id === trip.botId)?.profile
    if (profile === undefined) {
      continue
    }
    const key = `${String(profile.position.x)},${String(profile.position.y)}`
    byPosition.set(key, [...(byPosition.get(key) ?? []), trip])
  }
  return [...byPosition].map(([position, trips]) => ({
    position,
    trips: trips.length,
    meanOutboundMinutes: mean(trips.map((trip) => trip.outboundMs / 60_000)),
    meanTotalMinutes: mean(trips.map((trip) => (trip.returnAt - trip.launchedAt) / 60_000)),
  }))
}

/**
 * The growth of the money supply per daily active player and week: its change over the run,
 * divided by the weeks and by the mean daily active players the budgets counted.
 */
function moneyGrowth(run: EconomyRun): number {
  const weeks = run.world.board.weeks()
  const first = run.moneySamples[0]
  const last = run.moneySamples.at(-1)
  const players = mean(weeks.map((week) => week.countedPlayerDays / 7)) ?? 0
  if (first === undefined || last === undefined || players === 0) {
    return 0
  }
  return (last.moneySupply - first.moneySupply) / weeks.length / players
}

function weeksAtLimit(weeks: readonly WeekLine[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const week of weeks) {
    for (const contract of week.contracts) {
      counts.set(
        contract.resourceId,
        (counts.get(contract.resourceId) ?? 0) + (contract.atLimit ? 1 : 0),
      )
    }
  }
  return counts
}

function contractorTotals(run: EconomyRun): ContractorTotals {
  let credits = 0
  let units = 0
  for (const trip of run.world.deliveryTrips) {
    for (const line of trip.lines) {
      credits += line.rewardCredits
      units += line.quantity
    }
  }
  return { credits, units, creditsPerUnit: units === 0 ? null : credits / units }
}

function goodsLines(run: EconomyRun): GoodsLine[] {
  const { world } = run
  const flows: GoodsFlows = world.flows
  const start = world.startingGoods()
  const drift = world.driftedGoods(run.endAt)
  const end = world.goods(run.endAt)
  const resources = [...world.rules.referenceValues.keys()]
  return resources.map((resourceId) => ({
    resourceId,
    start: start.get(resourceId) ?? 0,
    startingKits: flows.startingKits.get(resourceId) ?? 0,
    mined: flows.mined.get(resourceId) ?? 0,
    stationProcess: flows.stationProcess.get(resourceId) ?? 0,
    construction: flows.construction.get(resourceId) ?? 0,
    delivered: flows.delivered.get(resourceId) ?? 0,
    drift: drift.get(resourceId) ?? 0,
    end: end.get(resourceId) ?? 0,
  }))
}

function refusalCounts(run: EconomyRun): Map<string, number> {
  const counts = new Map<string, number>()
  for (const refusal of run.world.refusals) {
    const key = `${refusal.botId} ${refusal.action} ${refusal.code}`
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return counts
}

/** The mean of numbers, or `null` for none. */
function mean(values: readonly number[]): number | null {
  return values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length
}

/** The Gini coefficient of values of at least zero: 0 when all are equal, near 1 when one holds all. */
export function gini(values: readonly number[]): number {
  const sorted = [...values].sort((left, right) => left - right)
  const total = sorted.reduce((sum, value) => sum + value, 0)
  if (sorted.length === 0 || total === 0) {
    return 0
  }
  const weighted = sorted.reduce((sum, value, index) => sum + (index + 1) * value, 0)
  return (2 * weighted) / (sorted.length * total) - (sorted.length + 1) / sorted.length
}
