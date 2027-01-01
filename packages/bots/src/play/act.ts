import {
  helpRoutes,
  mapRoutes,
  miningRoutes,
  productionRoutes,
  STATION_SLOT_COUNT,
  stationRoutes,
  tradeRoutes,
  type AsteroidScanResponse,
  type StationSnapshotResponse,
  type ResourceAmount,
} from '@beltwork/contracts'
import type { BotProfileConfig, BotStrategy } from '@beltwork/game-config'
import {
  isStorageHigh,
  missingForStep,
  nextBuildStep,
  wantedLevels,
  type BuildStep,
} from '../game/build.js'
import { nextCourse } from '../game/course.js'
import { nextDelivery } from '../game/delivery.js'
import { discardsFor } from '../game/discard.js'
import { balanceFor } from '../game/demand.js'
import { tripLines, priceTrip } from '../game/market.js'
import { helpToAsk, nextHelp } from '../game/help.js'
import {
  asteroidFor,
  asteroidsToScan,
  isScanOld,
  mayMine,
  type MiningChoice,
} from '../game/mining.js'
import { reservedUnits, stationNeeds } from '../game/needs.js'
import { jobFor } from '../game/production.js'
import type { GameRules, StationLack } from '../game/rules.js'
import {
  bestHaul,
  nextTrip,
  purchaseNeeds,
  salesOffer,
  type TradeInput,
  type TripPlan,
} from '../game/trade.js'
import type { Units } from '../game/units.js'
import {
  freeFreighters,
  freeRigs,
  isQueueFree,
  isSuccess,
  readAfterTrip,
  readGame,
  readMap,
  ReadRefusedError,
  storageShare,
  withStation,
  type GameView,
} from '../game/view.js'
import type { GameApi, Random01, SessionTimer } from '../ports.js'
import type { Actions } from './actions.js'

export interface PlayContext {
  readonly api: GameApi
  readonly rules: GameRules
  readonly profile: BotProfileConfig
  readonly strategy: BotStrategy
  /** The default strategy of the archetype. Its build list follows the strategy's. */
  readonly fallback: BotStrategy
  readonly actions: Actions
  readonly timer: SessionTimer
  readonly random: Random01
  /** What refusals showed that the station lacks. The next building step gives it. */
  readonly lacks: Set<StationLack>
}

/** The refusals that a building level cures. */
const LACK_OF_REFUSAL: Readonly<Record<string, StationLack>> = {
  insufficient_power: 'power',
  storage_full: 'storage',
}

export async function look(context: PlayContext): Promise<GameView | null> {
  const { api, rules, actions, timer } = context
  try {
    return await readGame(api, rules, timer.now())
  } catch (error) {
    await recordReadFailure(actions, error)
    return null
  }
}

async function recordReadFailure(actions: Actions, error: unknown): Promise<void> {
  const note = { kind: 'read', reason: 'looks at the game', detail: {} }
  if (error instanceof ReadRefusedError) {
    await actions.record({ ...note, detail: { error: error.message } }, 'refused', error.code)
    return
  }
  await actions.failed(note, error)
}

/**
 * One look of a bot at its station. A refusal of the API ends that kind of action until the next
 * look and never throws.
 */
export async function act(context: PlayContext): Promise<void> {
  const { actions } = context
  actions.unblock()
  let view = await look(context)
  if (view === null) {
    return
  }
  try {
    view = await scan(context, view)
    view = await build(context, view)
    view = await produce(context, view)
    view = await mine(context, view)
    view = await deliver(context, view)
    view = await sendHelp(context, view)
    view = await trade(context, view)
    await askForHelp(context)
    view = await steer(context, view)
    await makeRoom(context, view)
  } catch (error) {
    await recordReadFailure(actions, error)
  }
}

async function scan(context: PlayContext, view: GameView): Promise<GameView> {
  const { api, rules, actions } = context
  let scanned = 0
  for (const asteroid of asteroidsToScan(view, rules.play.scans_per_act)) {
    if ((await scanAsteroid(context, asteroid.id, 'a new asteroid in range')) === null) {
      break
    }
    scanned += 1
  }
  return scanned === 0 || actions.blocked
    ? view
    : { ...view, map: await readMap(api, rules, view.station, view.at) }
}

function scanAsteroid(
  { api, actions }: PlayContext,
  asteroidId: string,
  reason: string,
): Promise<AsteroidScanResponse | null> {
  return actions.command(
    { kind: 'scan', reason, detail: { asteroid_id: asteroidId } },
    () => api.request(mapRoutes.scanAsteroid, { params: { id: asteroidId } }),
    { forgettable: false },
  )
}

function stepOf(context: PlayContext, view: GameView): BuildStep | null {
  const { rules, profile, strategy, fallback, lacks } = context
  return nextBuildStep(view, rules, profile, wantedLevels(view, rules, strategy, fallback, lacks))
}

async function build(context: PlayContext, view: GameView): Promise<GameView> {
  const { api, rules, actions, lacks, random } = context
  const step = stepOf(context, view)
  if (step === null || !isQueueFree(view)) {
    return view
  }
  const { building, level, buildingId, reason } = step
  const kind = buildingId === null ? 'build' : 'upgrade'
  const detail = { building, level, cost: Object.fromEntries(step.cost) }
  const missing = missingForStep(view, step)
  if (missing.size > 0) {
    await actions.skipped(`${building}:${String(level)}`, 'insufficient_resources', {
      kind,
      reason: `${reason}, waits for its cost`,
      detail: { ...detail, missing: Object.fromEntries(missing) },
    })
    return view
  }
  const note = { kind, reason, detail }
  let station: StationSnapshotResponse | null
  if (buildingId === null) {
    const taken = new Set(view.station.buildings.map((placed) => placed.slot_index))
    const free = Array.from({ length: STATION_SLOT_COUNT }, (_, index) => index + 1).filter(
      (slot) => !taken.has(slot),
    )
    const slot = free[Math.floor(random() * free.length)]
    if (slot === undefined) {
      return view
    }
    station = await actions.command(note, () =>
      api.request(stationRoutes.createBuilding, {
        body: { building_type: building, slot_index: slot },
      }),
    )
  } else {
    station = await actions.command(note, () =>
      api.request(stationRoutes.updateBuilding, {
        params: { buildingId },
        body: { action: 'upgrade' },
      }),
    )
  }
  if (station === null) {
    return view
  }
  for (const lack of lacks) {
    if (rules.remedies[lack] === building) {
      lacks.delete(lack)
    }
  }
  return withStation(view, station)
}

function demandOf(context: PlayContext, view: GameView, step: BuildStep | null): Units {
  const { rules, profile, strategy } = context
  return balanceFor(view, rules, stationNeeds(view, rules, profile, strategy, step)).demand
}

async function produce(context: PlayContext, view: GameView): Promise<GameView> {
  const { api, rules, profile, actions } = context
  let current = view
  for (const buildingType of rules.factoryTypes) {
    const step = stepOf(context, current)
    const order = jobFor(
      current,
      rules,
      buildingType,
      demandOf(context, current, step),
      reservedUnits(profile, step),
    )
    if (order === null) {
      continue
    }
    const { blueprint, cycles, buildingId, stopsJob, reason } = order
    if (stopsJob) {
      const stopped = await actions.command(
        { kind: 'stop_job', reason, detail: { building: buildingType } },
        () => api.request(productionRoutes.stopProduction, { params: { buildingId } }),
      )
      if (stopped === null) {
        continue
      }
      current = withStation(current, stopped)
    }
    const station = await actions.command(
      {
        kind: 'start_job',
        reason,
        detail: { building: buildingType, blueprint: blueprint.id, cycles },
      },
      () =>
        api.request(productionRoutes.startProduction, {
          params: { buildingId },
          body: { blueprint_id: blueprint.id, mode: 'batch', batch_count: cycles },
        }),
      // The factory would stand idle until the next look.
      { forgettable: !stopsJob },
    )
    if (station !== null) {
      current = withStation(current, station)
    }
  }
  return current
}

async function mine(context: PlayContext, view: GameView): Promise<GameView> {
  const { api, rules, profile, strategy, actions, lacks, random } = context
  if (freeRigs(view) === 0) {
    return view
  }
  if (!mayMine(view, profile)) {
    await actions.skipped('storage_high', 'storage_high', {
      kind: 'launch_rig',
      reason: 'storage above the share of the profile',
      detail: { storage_share: storageShare(view) },
    })
    return view
  }
  let current = view
  // Every pass sends a rig, drops an asteroid or renews a scan, which bounds the loop.
  const maxPasses = freeRigs(view) + 2 * view.map.asteroids.length
  for (let pass = 0; pass < maxPasses && freeRigs(current) > 0; pass += 1) {
    const demand = demandOf(context, current, stepOf(context, current))
    const choice = asteroidFor(current, rules, profile, strategy, demand, random)
    if (choice === null) {
      await actions.skipped('no_asteroid', 'no_asteroid', {
        kind: 'launch_rig',
        reason: 'no asteroid in range is worth a trip',
        detail: {},
      })
      return current
    }
    if (isScanOld(choice.asteroid, current, rules)) {
      const refreshed = await scanAsteroid(context, choice.asteroid.id, 'its last scan is old')
      if (refreshed === null) {
        if (actions.blocked) {
          return current
        }
        // The asteroid is gone or out of reach: another one will do.
        current = withoutAsteroid(current, choice)
        continue
      }
      current = withScan(current, refreshed)
      if (refreshed.remaining_units < choice.trip.haulUnits) {
        continue
      }
    }
    const { asteroid, trip, reason } = choice
    const station = await actions.command(
      {
        kind: 'launch_rig',
        reason,
        detail: {
          asteroid_id: asteroid.id,
          asteroid: asteroid.name ?? asteroid.template_id,
          cargo: Object.fromEntries(trip.cargo),
          round_trip_ms: trip.roundTripMs,
        },
      },
      () => api.request(miningRoutes.startOperation, { body: { asteroid_id: asteroid.id } }),
    )
    if (station === null) {
      const lack = LACK_OF_REFUSAL[actions.lastCode ?? '']
      if (lack !== undefined) {
        lacks.add(lack)
      }
      if (actions.lastCode !== 'asteroid_exhausted' && actions.lastCode !== 'asteroid_has_rig') {
        return current
      }
      current = withoutAsteroid(current, choice)
      continue
    }
    current = withScan(withStation(current, station), {
      asteroid_id: asteroid.id,
      remaining_units: Math.max(0, asteroid.scanned_remaining_units - trip.haulUnits),
      scanned_at: asteroid.scanned_at,
    })
  }
  return current
}

function withoutAsteroid(view: GameView, { asteroid }: MiningChoice): GameView {
  const asteroids = view.map.asteroids.filter((candidate) => candidate.id !== asteroid.id)
  return { ...view, map: { ...view.map, asteroids } }
}

function withScan(view: GameView, scan: Omit<AsteroidScanResponse, 'scanned'>): GameView {
  const asteroids = view.map.asteroids.map((asteroid) =>
    asteroid.id === scan.asteroid_id && asteroid.is_scanned
      ? {
          ...asteroid,
          scanned_remaining_units: scan.remaining_units,
          scanned_at: scan.scanned_at,
        }
      : asteroid,
  )
  return { ...view, map: { ...view.map, asteroids } }
}

function tradeInput(context: PlayContext, view: GameView): TradeInput {
  const { rules, profile, strategy } = context
  const step = stepOf(context, view)
  return { view, rules, profile, strategy, step, demand: demandOf(context, view, step) }
}

async function deliver(context: PlayContext, view: GameView): Promise<GameView> {
  const { api, actions } = context
  let current = view
  while (freeFreighters(current) > 0) {
    const plan = nextDelivery(tradeInput(context, current))
    if (plan === null) {
      return current
    }
    const committed = await actions.command(
      {
        kind: 'deliver',
        reason: plan.reason,
        detail: {
          goods: Object.fromEntries(plan.lines.map((line) => [line.resource, line.quantity])),
          reward_credits: plan.rewardCredits,
        },
      },
      () =>
        api.request(tradeRoutes.commitTrip, {
          body: {
            destination: 'cycler',
            lines: plan.lines.map((line) => ({
              side: 'deliver' as const,
              contract_id: line.contractId,
              quantity: line.quantity,
            })),
          },
        }),
    )
    if (committed === null) {
      return current
    }
    current = await readAfterTrip(api, current)
  }
  return current
}

/** One crate per look. */
async function sendHelp(context: PlayContext, view: GameView): Promise<GameView> {
  const { api, rules, profile, actions, random } = context
  const plan = nextHelp(view, rules, profile, stepOf(context, view), random)
  if (plan === null) {
    return view
  }
  const { request, name } = plan
  const sent = await actions.command(
    {
      kind: 'send_help',
      reason: `helps ${name}`,
      detail: { goods: goodsOf(request.resources), reputation: request.reputation },
    },
    () => api.request(helpRoutes.sendHelp, { params: { id: request.id } }),
  )
  return sent === null ? view : readAfterTrip(api, view)
}

async function askForHelp(context: PlayContext): Promise<void> {
  const { api, rules, actions, random } = context
  if (actions.blocked) {
    return
  }
  const help = await api.request(helpRoutes.getHelp, {})
  const option = isSuccess(help) ? helpToAsk(help.body.options, rules, random) : null
  if (option !== null) {
    await actions.command(
      {
        kind: 'ask_help',
        reason: 'a help crate is offered',
        detail: { goods: goodsOf(option.resources) },
      },
      () => api.request(helpRoutes.createRequest, { body: { option_id: option.id } }),
    )
  }
}

function goodsOf(resources: readonly ResourceAmount[]): Record<string, number> {
  return Object.fromEntries(resources.map(({ resource_key, amount }) => [resource_key, amount]))
}

async function trade(context: PlayContext, view: GameView): Promise<GameView> {
  const { api, strategy, profile, lacks } = context
  let current = view
  while (freeFreighters(current) > 0) {
    const input = tradeInput(context, current)
    const offer = salesOffer(input)
    const plan =
      nextTrip(input, offer, purchaseNeeds(input)) ?? (strategy.haul ? bestHaul(input) : null)
    if (plan === null) {
      if (isStorageHigh(storageShare(current), profile.storage_high_permille)) {
        // Nothing sells and the storage stays full: more room is the way out.
        lacks.add('storage')
      }
      return current
    }
    if (!(await commitTrip(context, current, plan))) {
      return current
    }
    current = await readAfterTrip(api, current)
  }
  return current
}

async function steer(context: PlayContext, view: GameView): Promise<GameView> {
  const { api, rules, profile, actions, random } = context
  const plan = nextCourse(view, rules, profile, random)
  if (plan === null) {
    return view
  }
  const { target, reason } = plan
  const station = await actions.command({ kind: 'set_course', reason, detail: { ...target } }, () =>
    api.request(stationRoutes.setCourse, { body: target }),
  )
  return station === null ? view : withStation(view, station)
}

/**
 * Throws goods away while the storage is high, so that the rigs do not stand still for good. A
 * station that is not over its capacity first waits for its freighters, which may sell the goods.
 */
async function makeRoom(context: PlayContext, view: GameView): Promise<void> {
  const { api, rules, profile, strategy, actions } = context
  const waits =
    !view.station.status.storage.over_capacity &&
    view.hubs.trade_dock !== null &&
    freeFreighters(view) === 0
  if (waits || !isStorageHigh(storageShare(view), profile.storage_high_permille)) {
    return
  }
  const step = stepOf(context, view)
  const needs = stationNeeds(view, rules, profile, strategy, step)
  for (const [resource, units] of discardsFor(view, rules, profile, needs, step)) {
    await actions.command(
      {
        kind: 'discard',
        reason: 'nothing sells and the storage is full',
        detail: { resource, units },
      },
      () =>
        api.request(stationRoutes.discardGoods, {
          body: { resource_key: resource, amount: units },
        }),
    )
  }
}

async function commitTrip(
  { api, rules, actions }: PlayContext,
  now: GameView,
  { hub, lines, reason }: TripPlan,
): Promise<boolean> {
  const quote = priceTrip(now, hub, lines)
  if (quote === null) {
    return false
  }
  const goods = (side: 'sale' | 'purchase') =>
    Object.fromEntries(
      lines.filter((line) => line.side === side).map((line) => [line.resourceId, line.quantity]),
    )
  const committed = await actions.command(
    {
      kind: 'trade',
      reason,
      detail: {
        hub: hub.id,
        sells: goods('sale'),
        buys: goods('purchase'),
        proceeds_credits: quote.netProceedsCredits,
        cost_credits: quote.purchaseCostCredits,
      },
    },
    () =>
      api.request(tradeRoutes.commitTrip, {
        body: { hub_id: hub.id, lines: tripLines(rules, quote) },
      }),
  )
  return committed !== null
}
