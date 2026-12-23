import { assertStationState, weekOf, WEEK_MS, type StationState } from '../../src/index.js'
import { newScenarioStation, SCENARIO_START_MS } from '../scenarios/first-hour.js'
import { withBuildingLevels } from '../scenarios/constraints.js'
import type { DailyActivePlayers } from './board.js'
import { botOf, type Bot, type BotProfile, type DeliveryPolicy } from './bots.js'
import type { HubStockDrift } from './markets.js'
import { harnessRules, type HarnessConfig } from './rules.js'
import { EconomyWorld } from './world.js'

/**
 * The run loop of the economy harness (roadmap item `P7-06`): it opens the contract weeks one after
 * the other, lets every bot act at its instants in time order, settling its station before each
 * act, and samples the hubs every hour and the money supply every day. Nothing in it reads a clock
 * or a random source: the same config and options always give the same run.
 */

export const HOUR_MS = 3_600_000
export const DAY_MS = 24 * HOUR_MS

/** The first instant of every run: the Monday 00:00 UTC after `SCENARIO_START_MS`. */
export const RUN_START_MS = weekOf(SCENARIO_START_MS).closesAt

/** The hours of the day (UTC) at which every bot's sessions start, before its own offset. */
export const SESSION_HOURS: readonly number[] = [7, 13, 20]

/** How long a session lasts. A bot acts at its start and at its end. */
export const SESSION_MS = 15 * 60_000

/** What a run plays. */
export interface RunOptions {
  /** Contract weeks to run, at least 1. */
  readonly weeks: number
  /** The daily active players the contract budgets count. */
  readonly players: DailyActivePlayers
  /** The seed of the cycler paths; `cycler.seed` of the config when absent. */
  readonly cyclerSeed?: string
  /** A drift of the hub stocks, which the game does not have, for owner question Q1; none when absent. */
  readonly drift?: HubStockDrift | null
  /** How the delivering bots fill the contracts. */
  readonly policy: DeliveryPolicy
  /** The bots; {@link DEFAULT_BOTS} when absent. */
  readonly bots?: readonly BotProfile[]
}

/** The hub stocks of one hourly sample, by `hub/resource`. */
export interface HubSample {
  readonly at: number
  readonly stocks: ReadonlyMap<string, number>
}

/** The money supply at the start of a day. */
export interface MoneySample {
  readonly at: number
  readonly moneySupply: number
  /** Bots that had joined by then. */
  readonly players: number
}

/** A finished run. */
export interface EconomyRun {
  readonly options: RunOptions
  readonly bots: readonly Bot[]
  readonly world: EconomyWorld
  readonly startAt: number
  readonly endAt: number
  readonly hubSamples: readonly HubSample[]
  readonly moneySamples: readonly MoneySample[]
}

/** The three places of the map at which the contractors stand. */
export const CONTRACTOR_POSITIONS = {
  centre: { x: 5000, y: 5000 },
  edge: { x: 5000, y: 150 },
  corner: { x: 150, y: 150 },
} as const

const CONTRACT_RESOURCES = ['station_parts', 'rig_kits'] as const

/** The developed station of a large contractor: every building at its highest level. */
const LARGE_STATION = {
  fusion_reactor: 10,
  storage: 12,
  scanner_survey: 8,
  mining_docks: 10,
  life_support: 10,
  radiators: 10,
  refinery: 10,
  assembler: 10,
  trade_dock: 10,
}

/** The developed station of a medium contractor. */
const MEDIUM_STATION = {
  fusion_reactor: 4,
  storage: 6,
  scanner_survey: 3,
  mining_docks: 5,
  life_support: 5,
  radiators: 5,
  refinery: 5,
  assembler: 5,
  trade_dock: 6,
}

/** The developed station of a small contractor. */
const SMALL_STATION = {
  fusion_reactor: 3,
  storage: 5,
  scanner_survey: 2,
  mining_docks: 3,
  life_support: 3,
  radiators: 3,
  refinery: 3,
  assembler: 3,
  trade_dock: 5,
}

/**
 * The bots of a default run: the miner, the refiner, the hauler, the dumper, four contractors and
 * the latecomer of the roadmap item. The contractors stand at the centre, at the middle of an edge
 * and in a corner; the two medium ones differ only in position and wait for the cycler's closest
 * approach; the large one and the small one deliver as soon as they have a full freighter. The large
 * one has every building at its last level: it delivers the most units over a run and leads most
 * boards, though not every one, since a medium contractor delivers a whole week of its production
 * at once at the closest approach. The latecomer joins in the third week with a new station and
 * builds up to the Trade Dock level of the gate before it delivers.
 */
export const DEFAULT_BOTS: readonly BotProfile[] = [
  {
    id: 'miner',
    role: 'miner',
    label: 'mines and sells raw resources',
    position: { x: 2500, y: 6500 },
    buildingLevels: {
      fusion_reactor: 3,
      storage: 5,
      scanner_survey: 3,
      mining_docks: 5,
      trade_dock: 3,
    },
    joinsAtWeek: 0,
    sessionOffsetMinutes: 0,
  },
  {
    id: 'refiner',
    role: 'refiner',
    label: 'refines and sells components',
    position: { x: 3000, y: 3000 },
    buildingLevels: {
      fusion_reactor: 4,
      storage: 5,
      scanner_survey: 2,
      mining_docks: 3,
      life_support: 4,
      radiators: 4,
      refinery: 4,
      trade_dock: 3,
    },
    joinsAtWeek: 0,
    sessionOffsetMinutes: 5,
  },
  {
    id: 'hauler',
    role: 'hauler',
    label: 'buys at one hub and sells at another',
    position: { x: 5000, y: 5000 },
    buildingLevels: {
      fusion_reactor: 2,
      storage: 6,
      scanner_survey: 1,
      mining_docks: 1,
      trade_dock: 5,
    },
    joinsAtWeek: 0,
    sessionOffsetMinutes: 10,
  },
  {
    id: 'dumper',
    role: 'dumper',
    label: 'sells everything at the nearest hub',
    position: { x: 7500, y: 2600 },
    buildingLevels: {
      fusion_reactor: 3,
      storage: 4,
      scanner_survey: 1,
      mining_docks: 5,
      trade_dock: 7,
    },
    joinsAtWeek: 0,
    sessionOffsetMinutes: 15,
  },
  {
    id: 'contractor-large',
    role: 'contractor',
    label: 'large, centre, full freighters',
    position: CONTRACTOR_POSITIONS.centre,
    buildingLevels: LARGE_STATION,
    joinsAtWeek: 0,
    sessionOffsetMinutes: 20,
    timing: 'full_freighter',
    products: CONTRACT_RESOURCES,
  },
  {
    id: 'contractor-small',
    role: 'contractor',
    label: 'small, edge, full freighters',
    position: CONTRACTOR_POSITIONS.edge,
    buildingLevels: SMALL_STATION,
    joinsAtWeek: 0,
    sessionOffsetMinutes: 25,
    timing: 'full_freighter',
    products: CONTRACT_RESOURCES,
  },
  {
    id: 'contractor-medium-centre',
    role: 'contractor',
    label: 'medium, centre, closest approach',
    position: CONTRACTOR_POSITIONS.centre,
    buildingLevels: MEDIUM_STATION,
    joinsAtWeek: 0,
    sessionOffsetMinutes: 30,
    timing: 'closest_approach',
    products: CONTRACT_RESOURCES,
  },
  {
    id: 'contractor-medium-corner',
    role: 'contractor',
    label: 'medium, corner, closest approach',
    position: CONTRACTOR_POSITIONS.corner,
    buildingLevels: MEDIUM_STATION,
    joinsAtWeek: 0,
    sessionOffsetMinutes: 30,
    timing: 'closest_approach',
    products: CONTRACT_RESOURCES,
  },
  {
    id: 'latecomer',
    role: 'latecomer',
    label: 'new station in week 3, upgrades first',
    position: { x: 7000, y: 7000 },
    buildingLevels: null,
    joinsAtWeek: 2,
    sessionOffsetMinutes: 35,
    timing: 'full_freighter',
    products: ['rig_kits', 'station_parts'],
    plan: [
      ['life_support', 1],
      ['radiators', 1],
      ['refinery', 1],
      ['trade_dock', 1],
      ['mining_docks', 2],
      ['life_support', 2],
      ['refinery', 2],
      ['assembler', 1],
      ['assembler', 2],
      ['trade_dock', 2],
      ['trade_dock', 3],
      ['trade_dock', 4],
      ['trade_dock', 5],
    ],
  },
]

/** The bots that deliver to contracts. */
export function isDeliveringBot(profile: BotProfile): boolean {
  return profile.role === 'contractor' || profile.role === 'latecomer'
}

/**
 * Plays a run.
 *
 * @param config The game config.
 * @param options What to play.
 * @returns The finished run, with its world.
 * @throws Error when a check of the world fails: a trade that changes the goods of the world, a
 *   station whose balances leave the ledger's, or a rule of the domain refusing a value.
 */
export function runEconomy(config: HarnessConfig, options: RunOptions): EconomyRun {
  if (!Number.isSafeInteger(options.weeks) || options.weeks < 1) {
    throw new Error(`a run needs at least one week, got ${String(options.weeks)}`)
  }
  const rules = harnessRules(config)
  const bots = (options.bots ?? DEFAULT_BOTS).map(botOf)
  const world = new EconomyWorld({
    rules,
    cyclerSeed: options.cyclerSeed ?? rules.contracts.cyclerSeed,
    players: options.players,
    drift: options.drift ?? null,
    startAt: RUN_START_MS,
  })
  const endAt = RUN_START_MS + options.weeks * WEEK_MS
  const hubSamples: HubSample[] = []
  const moneySamples: MoneySample[] = []

  for (let index = 0; index < options.weeks; index += 1) {
    const week = world.board.open(weekOf(RUN_START_MS + index * WEEK_MS))
    for (const wake of weekWakes(bots, week.opensAt, index, world, options)) {
      if (wake.kind === 'sample') {
        hubSamples.push(sampleHubs(world, wake.at))
        if ((wake.at - RUN_START_MS) % DAY_MS === 0) {
          moneySamples.push({
            at: wake.at,
            moneySupply: world.ledger.moneySupply(),
            players: world.botIds().length,
          })
        }
        continue
      }
      const { bot } = wake
      if (wake.kind === 'join') {
        world.join(stationOf(config, bot.profile, wake.at))
      }
      world.settle(bot.profile.id, wake.at)
      bot.act({
        world,
        botId: bot.profile.id,
        at: wake.at,
        week,
        policy: options.policy,
        extra: wake.kind === 'extra',
      })
    }
  }
  for (const botId of world.botIds()) {
    world.settle(botId, endAt)
  }
  hubSamples.push(sampleHubs(world, endAt))
  moneySamples.push({
    at: endAt,
    moneySupply: world.ledger.moneySupply(),
    players: world.botIds().length,
  })
  return { options, bots, world, startAt: RUN_START_MS, endAt, hubSamples, moneySamples }
}

/** An instant at which something happens in a week of the run. */
type Wake =
  | { readonly kind: 'sample'; readonly at: number }
  | { readonly kind: 'join' | 'session' | 'extra'; readonly at: number; readonly bot: Bot }

/** The order of wakes at one instant: samples first, then joins, sessions and extra acts. */
const WAKE_ORDER: Record<Wake['kind'], number> = { sample: 0, join: 1, session: 2, extra: 3 }

/**
 * Every wake of a week, in time order: the hourly samples, the joins, the two acts of every session
 * of every bot that has joined and the extra acts of the bots, each within the week.
 */
function weekWakes(
  bots: readonly Bot[],
  opensAt: number,
  index: number,
  world: EconomyWorld,
  options: RunOptions,
): Wake[] {
  const week = world.board.weeks()[index]
  if (week === undefined) {
    throw new Error(`week ${String(index)} is not open`)
  }
  const wakes: Wake[] = []
  for (let at = opensAt; at < week.closesAt; at += HOUR_MS) {
    wakes.push({ kind: 'sample', at })
  }
  for (const bot of bots) {
    if (bot.profile.joinsAtWeek > index) {
      continue
    }
    const sessions: number[] = []
    for (let day = 0; day < 7; day += 1) {
      for (const hour of SESSION_HOURS) {
        sessions.push(
          opensAt + day * DAY_MS + hour * HOUR_MS + bot.profile.sessionOffsetMinutes * 60_000,
        )
      }
    }
    const joining = bot.profile.joinsAtWeek === index
    const [joinAt = opensAt] = sessions
    sessions.forEach((start, session) => {
      wakes.push({ kind: joining && session === 0 ? 'join' : 'session', at: start, bot })
      wakes.push({ kind: 'session', at: start + SESSION_MS, bot })
    })
    for (const at of bot.extraActs(week, world, options.policy)) {
      if (!joining || at > joinAt) {
        wakes.push({ kind: 'extra', at, bot })
      }
    }
  }
  return wakes
    .filter((wake) => wake.at >= opensAt && wake.at < week.closesAt)
    .sort((left, right) => left.at - right.at || WAKE_ORDER[left.kind] - WAKE_ORDER[right.kind])
}

/** The station of a bot when it joins: a new station at its place, with its buildings' levels. */
function stationOf(config: HarnessConfig, profile: BotProfile, at: number): StationState {
  const fresh = newScenarioStation(config)
  const placed: StationState = {
    ...fresh,
    id: `station-${profile.id}`,
    playerId: profile.id,
    position: profile.position,
    lastSimulatedAt: at,
  }
  const station =
    profile.buildingLevels === null ? placed : withBuildingLevels(placed, profile.buildingLevels)
  assertStationState(station)
  return station
}

/** The stock of every hub commodity at an instant. */
function sampleHubs(world: EconomyWorld, at: number): HubSample {
  const stocks = new Map<string, number>()
  for (const hub of world.rules.hubs) {
    for (const resourceId of hub.commodities.keys()) {
      stocks.set(`${hub.id}/${resourceId}`, world.markets.stock(hub.id, resourceId, at))
    }
  }
  return { at, stocks }
}
