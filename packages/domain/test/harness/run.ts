import { runBotSession, type BotSessionInput, type BotState } from '@beltwork/bots'
import type { BotProfileConfig, GameCatalog } from '@beltwork/game-config'
import {
  assertStationState,
  seededRandom01,
  weekOf,
  WEEK_MS,
  type Point,
  type Random01,
  type StationState,
} from '../../src/index.js'
import { newScenarioStation, SCENARIO_START_MS } from '../scenarios/first-hour.js'
import { withBuildingLevels } from '../scenarios/constraints.js'
import { harnessApi } from './api.js'
import type { DailyActivePlayers } from './board.js'
import type { HubStockDrift } from './markets.js'
import { harnessRules, type HarnessConfig } from './rules.js'
import { EconomyWorld } from './world.js'

export const HOUR_MS = 3_600_000
export const DAY_MS = 24 * HOUR_MS

/** The run starts when the first contract week after the scenario's start opens. */
export const RUN_START_MS = weekOf(SCENARIO_START_MS).closesAt

/** What a station of the harness is there to show. Each role is played by a profile of `bots.json`. */
export type BotRole = 'miner' | 'refiner' | 'hauler' | 'dumper' | 'contractor' | 'latecomer'

/** A station of the run and who plays it. */
export interface BotProfile {
  readonly id: string
  readonly role: BotRole
  readonly label: string
  readonly position: Point
  /** The levels its buildings start at, or `null` for a new station. */
  readonly buildingLevels: Readonly<Record<string, number>> | null
  /** The week it joins, 0 for the first. */
  readonly joinsAtWeek: number
}

/** What a run is played with. */
export interface RunOptions {
  readonly weeks: number
  readonly players: DailyActivePlayers
  /** The seed of the cycler paths, the config's by default. */
  readonly cyclerSeed?: string
  /** A hub stock drift, which the game does not have, or `null`. */
  readonly drift?: HubStockDrift | null
  readonly bots?: readonly BotProfile[]
  /** The seed of the session times and of the bots' draws. */
  readonly seed?: string
}

/** The stocks of every hub commodity at an instant, by `<hub id>/<resource id>`. */
export interface HubSample {
  readonly at: number
  readonly stocks: ReadonlyMap<string, number>
}

/** The money supply at an instant. */
export interface MoneySample {
  readonly at: number
  readonly moneySupply: number
  readonly players: number
}

/** A finished run, settled to its end. */
export interface EconomyRun {
  readonly options: RunOptions
  readonly bots: readonly { readonly profile: BotProfile }[]
  readonly world: EconomyWorld
  readonly startAt: number
  readonly endAt: number
  readonly hubSamples: readonly HubSample[]
  readonly moneySamples: readonly MoneySample[]
  /** Everything the bots recorded, in order. */
  readonly actions: readonly BotAction[]
  /** The sessions played, by bot. */
  readonly sessions: ReadonlyMap<string, number>
}

/** The three places of the map at which the contractors stand. */
export const CONTRACTOR_POSITIONS = {
  centre: { x: 5000, y: 5000 },
  edge: { x: 5000, y: 150 },
  corner: { x: 150, y: 150 },
} as const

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
  },
  {
    id: 'contractor-large',
    role: 'contractor',
    label: 'large, centre',
    position: CONTRACTOR_POSITIONS.centre,
    buildingLevels: LARGE_STATION,
    joinsAtWeek: 0,
  },
  {
    id: 'contractor-small',
    role: 'contractor',
    label: 'small, edge',
    position: CONTRACTOR_POSITIONS.edge,
    buildingLevels: SMALL_STATION,
    joinsAtWeek: 0,
  },
  {
    id: 'contractor-medium-centre',
    role: 'contractor',
    label: 'medium, centre',
    position: CONTRACTOR_POSITIONS.centre,
    buildingLevels: MEDIUM_STATION,
    joinsAtWeek: 0,
  },
  {
    id: 'contractor-medium-corner',
    role: 'contractor',
    label: 'medium, corner',
    position: CONTRACTOR_POSITIONS.corner,
    buildingLevels: MEDIUM_STATION,
    joinsAtWeek: 0,
  },
  {
    id: 'latecomer',
    role: 'latecomer',
    label: 'new station in week 3',
    position: { x: 7000, y: 7000 },
    buildingLevels: null,
    joinsAtWeek: 2,
  },
]

/** The bots that deliver to contracts. */
export function isDeliveringBot(profile: BotProfile): boolean {
  return profile.role === 'contractor' || profile.role === 'latecomer'
}

/**
 * A run of the economy harness played by the bots of the live game (`runBotSession`, with no
 * language model, so every bot plays the default strategy of its profile's archetype). Each bot
 * acts through `harnessApi`, at session times drawn from its profile in `bots.json`.
 *
 * The run is a discrete event simulation on one clock: a session runs until it waits
 * (`SessionTimer.sleepUntil`), then the earliest waiting event goes on. It uses no timer, and the
 * same config, options and seed always give the same run.
 */

/** The profile of `bots.json` that plays each role of the harness's stations. */
export const LIVE_PROFILE_OF: Readonly<Record<BotRole, string>> = {
  miner: 'casual_miner',
  refiner: 'workshop_refiner',
  hauler: 'market_hauler',
  dumper: 'station_builder',
  contractor: 'cycler_contractor',
  latecomer: 'cycler_contractor',
}

/** One action a bot recorded, as `BotSessionRecorder.action` receives it, with its bot. */
export type BotAction = Parameters<BotSessionInput['recorder']['action']>[0] & {
  readonly botId: string
}

interface Waiter {
  readonly at: number
  readonly order: number
  readonly resume: () => Promise<void>
}

/**
 * Plays the economy with the live bots.
 *
 * @param config The game config.
 * @param options The weeks, the players counted for the contracts and the stations.
 * @returns The run, settled to its end.
 * @throws Error when a profile is missing from `bots.json`, or the world refuses its books.
 */
export async function runEconomy(config: HarnessConfig, options: RunOptions): Promise<EconomyRun> {
  const rules = harnessRules(config)
  const catalog = catalogOf(config)
  if (!Number.isSafeInteger(options.weeks) || options.weeks < 1) {
    throw new Error(`a run needs at least one week, got ${String(options.weeks)}`)
  }
  const profiles = options.bots ?? DEFAULT_BOTS
  const seed = options.seed ?? 'live'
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
  const actions: BotAction[] = []
  const sessions = new Map<string, number>()
  const states = new Map<string, BotState>()
  const busy = new Set<string>()

  let now = RUN_START_MS
  let order = 0
  const queue: Waiter[] = []
  const schedule = (at: number, resume: Waiter['resume']) => {
    order += 1
    queue.push({ at: Math.max(at, now), order, resume })
  }

  /** Runs a session until it waits or ends. Its waits put it back in the queue. */
  const play = (profile: BotProfile, live: BotProfileConfig, endsAt: number): Promise<void> => {
    const botId = profile.id
    const random = seededRandom01(`${seed}/${botId}/${String(now)}`)
    let parked: () => void = () => undefined
    const untilParked = () =>
      new Promise<void>((resolve) => {
        parked = resolve
      })
    const firstPark = untilParked()
    const done = runBotSession({
      profile: live,
      displayName: botId,
      catalog,
      state: states.get(botId) ?? EMPTY_STATE,
      chats: false,
      endsAt,
      api: harnessApi(world, botId, () => now),
      model: null,
      takeAiCall: () => Promise.resolve(false),
      recorder: {
        action: (record) => {
          actions.push({ ...record, botId })
          return Promise.resolve()
        },
        aiCall: () => Promise.resolve(),
      },
      timer: {
        now: () => now,
        sleepUntil: (at) =>
          new Promise<boolean>((wake) => {
            schedule(at, () => {
              const next = untilParked()
              wake(at <= endAt)
              return Promise.race([next, done])
            })
            parked()
          }),
      },
      random,
      saveState: (state) => {
        states.set(botId, state)
        return Promise.resolve()
      },
    }).then(({ state }) => {
      states.set(botId, state)
      busy.delete(botId)
    })
    busy.add(botId)
    sessions.set(botId, (sessions.get(botId) ?? 0) + 1)
    return Promise.race([firstPark, done])
  }

  for (let index = 0; index < options.weeks; index += 1) {
    const opensAt = RUN_START_MS + index * WEEK_MS
    schedule(opensAt, () => {
      world.board.open(weekOf(opensAt))
      return Promise.resolve()
    })
    for (let at = opensAt; at < opensAt + WEEK_MS; at += HOUR_MS) {
      schedule(at, () => {
        hubSamples.push(sampleHubs(world, at))
        if ((at - RUN_START_MS) % DAY_MS === 0) {
          moneySamples.push({
            at,
            moneySupply: world.ledger.moneySupply(),
            players: world.botIds().length,
          })
        }
        return Promise.resolve()
      })
    }
  }
  for (const profile of profiles) {
    const live = liveProfileOf(config, profile)
    const random = seededRandom01(`${seed}/${profile.id}/sessions`)
    const joinsAt = RUN_START_MS + profile.joinsAtWeek * WEEK_MS
    for (const session of sessionTimes(live, joinsAt, endAt, random)) {
      schedule(session.startsAt, () => {
        if (busy.has(profile.id)) {
          return Promise.resolve()
        }
        if (!world.botIds().includes(profile.id)) {
          world.join(stationOf(config, profile, now))
        }
        return play(profile, live, Math.min(session.endsAt, endAt))
      })
    }
  }

  for (;;) {
    queue.sort((left, right) => left.at - right.at || left.order - right.order)
    const next = queue.shift()
    if (next === undefined || next.at > endAt) {
      break
    }
    now = next.at
    await next.resume()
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
  return {
    options,
    bots: profiles.map((profile) => ({ profile })),
    world,
    startAt: RUN_START_MS,
    endAt,
    hubSamples,
    moneySamples,
    actions,
    sessions,
  }
}

const EMPTY_STATE: BotState = {
  character: null,
  memory: '',
  strategy: null,
  lastChatMessageId: null,
}

function liveProfileOf(config: HarnessConfig, profile: BotProfile): BotProfileConfig {
  const id = LIVE_PROFILE_OF[profile.role]
  const live = config.bots.profiles.find((candidate) => candidate.id === id)
  if (live === undefined) {
    throw new Error(`bots.json has no profile ${id}`)
  }
  return live as BotProfileConfig
}

/**
 * The sessions of a bot from an instant to the end of the run, drawn from its profile: on each day
 * it does not skip, a number of sessions in different active hours, each of a drawn length. The
 * live game plans them one after the other (`planNextSession` of the API) with the same numbers.
 */
function sessionTimes(
  live: BotProfileConfig,
  from: number,
  endAt: number,
  random: Random01,
): { readonly startsAt: number; readonly endsAt: number }[] {
  const between = ({ min, max }: { readonly min: number; readonly max: number }) =>
    min + Math.floor(random() * (max - min + 1))
  const times: { startsAt: number; endsAt: number }[] = []
  for (let day = from; day < endAt; day += DAY_MS) {
    // A bot plays on the day it joins, so that its station exists from then on.
    if (day > from && random() * 1000 < live.skip_day_permille) {
      continue
    }
    const hours = [...live.active_hours_utc]
    const count = Math.min(between(live.sessions_per_day), hours.length)
    for (let session = 0; session < count; session += 1) {
      const [hour = 0] = hours.splice(Math.floor(random() * hours.length), 1)
      const startsAt = day + hour * HOUR_MS + Math.floor(random() * HOUR_MS)
      times.push({ startsAt, endsAt: startsAt + between(live.session_minutes) * 60_000 })
    }
  }
  return times.sort((left, right) => left.startsAt - right.startsAt)
}

function catalogOf(config: HarnessConfig): GameCatalog {
  const byId = <Item extends { readonly id: string }>(items: readonly Item[]) =>
    new Map(items.map((item) => [item.id, item]))
  return {
    config,
    resourcesById: byId(config.resources.resources),
    buildingsById: byId(config.buildings.buildings),
    blueprintsById: byId(config.blueprints.blueprints),
    asteroidTemplatesById: byId(config.asteroids.asteroid_templates),
    hubsById: byId(config.hubs.hubs),
  }
}

/** A station of the run at the instant it joins. */
export function stationOf(config: HarnessConfig, profile: BotProfile, at: number): StationState {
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
export function sampleHubs(world: EconomyWorld, at: number): HubSample {
  const stocks = new Map<string, number>()
  for (const hub of world.rules.hubs) {
    for (const resourceId of hub.commodities.keys()) {
      stocks.set(`${hub.id}/${resourceId}`, world.markets.stock(hub.id, resourceId, at))
    }
  }
  return { at, stocks }
}
