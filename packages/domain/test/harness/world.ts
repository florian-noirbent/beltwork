import {
  buildStationBuilding,
  commitDeliveryTrip,
  commitTradeTrip,
  cyclerPosition,
  deliveryTripStationRefusal,
  evaluateStat,
  factoryCycleDurationMs,
  findBuiltStationBuilding,
  findStationBuilding,
  isDeliveryTrip,
  isStationOverCapacity,
  isTradeTripActive,
  miningRigCapacityForLevel,
  quoteDeliveryTrip,
  quoteTrip,
  runStartPass,
  saleCommissionRate,
  scanRefusal,
  simulateStation,
  startFactoryJob,
  stationScanArea,
  stationRigsAway,
  stationTradeDockLevel,
  tradeTripCommitCredits,
  tradeTripLegMs,
  tradeTripStationRefusal,
  upgradeStationBuilding,
  withMiningOperation,
  type DeliveryCargoLine,
  type LedgerMovement,
  type Point,
  type StationJournalEntry,
  type StationState,
  type TradeLine,
  type TradeTripRules,
  type DeliveryTripRules,
} from '../../src/index.js'
import { launchRig } from '../scenarios/first-hour.js'
import { ContractBoard, type DailyActivePlayers, type HarnessWeek } from './board.js'
import {
  contractAccountId,
  HarnessLedger,
  hubAccountId,
  transitAccountId,
  TREASURY_ACCOUNT_ID,
  walletAccountId,
} from './ledger.js'
import { HubMarkets, type HubStockDrift } from './markets.js'
import { hubOf, templateOf, type HarnessAsteroid, type HarnessRules } from './rules.js'

/**
 * The world of the economy harness (roadmap item `P7-06`): the bots' stations, the hubs, the contract
 * weeks and the ledger, and the commands the bots play. Every command runs the domain function the
 * API runs for it, in the API's order: the station check, the quote, the commit, then the writes of
 * the commit (the hub stocks, the contract progress and the ledger transaction). Every refusal is
 * logged with its code.
 *
 * The world also keeps the books of the goods, so the harness can show that no hub trade creates or
 * removes a unit: the goods of the bots, on their freighters and in the hub stocks change in total
 * only through mining, the stations' own production and consumption, construction, deliveries to
 * contracts and, in a run with drift, the drift.
 */

/** A command the world refused, with the code of the domain. */
export interface RefusalRecord {
  readonly at: number
  readonly botId: string
  readonly action: 'scan' | 'launch' | 'build' | 'upgrade' | 'job' | 'trade' | 'deliver'
  readonly code: string
  /** The hub of a refused trade, the resources it names, or nothing. */
  readonly hubId?: string
  readonly resourceIds?: readonly string[]
}

/** One committed trip to a hub. */
export interface HubTripRecord {
  readonly tripId: string
  readonly botId: string
  readonly hubId: string
  readonly launchedAt: number
  readonly arriveAt: number
  readonly returnAt: number
}

/** One committed delivery trip to the cycler. */
export interface DeliveryTripRecord {
  readonly tripId: string
  readonly botId: string
  readonly weekIndex: number
  readonly launchedAt: number
  readonly arriveAt: number
  readonly returnAt: number
  readonly outboundMs: number
  readonly meetingPoint: Point
  /** The cycler's position at `arriveAt`, from the week's stored path. */
  readonly cyclerAtArrival: Point
  /** The distance a freighter covers from the station to the meeting point by `arriveAt`. */
  readonly reachUnits: number
  readonly lines: readonly {
    readonly contractId: string
    readonly resourceId: string
    readonly quantity: number
    readonly rewardCredits: number
  }[]
}

/** The release of a trip's transit credits to the wallet, at its arrival. */
export interface ReleaseRecord {
  readonly botId: string
  readonly tripId: string
  readonly at: number
  readonly credits: number
  readonly delivery: boolean
}

/** One rig trip that came home with cargo. */
export interface RigTripRecord {
  readonly botId: string
  readonly templateId: string
  readonly launchedAt: number
  readonly returnedAt: number
  readonly units: number
}

/** An asteroid of a bot's field: what the map shows the bot, and what the bot's last scan found. */
export interface FieldAsteroid {
  readonly id: string
  readonly templateId: string
  readonly yieldMultiplier: number
  readonly position: Point
  readonly remainingUnits: number
  readonly composition: ReadonlyMap<string, number>
  /** The bot's scan of it, or `null` before the first one. */
  readonly scan: { readonly remainingUnits: number; readonly at: number } | null
}

/** Units of each resource, by resource id. */
export type Units = Map<string, number>

/** How the goods of the world changed, by cause, each by resource. */
export interface GoodsFlows {
  /** The starting kits of the stations that joined. */
  readonly startingKits: Units
  /** Rig cargo that came home. */
  readonly mined: Units
  /**
   * What the stations made and burned by themselves (factory cycles and the water burn): the
   * change of their inventories at settles, less the mined cargo and the goods freighters brought
   * home.
   */
  readonly stationProcess: Units
  /** Construction and upgrade costs taken, as negative numbers. */
  readonly construction: Units
  /** Units delivered to contracts, which leave the game, as negative numbers. */
  readonly delivered: Units
}

/** The factory cycles each bot completed, by bot, building type and blueprint. */
export type FactoryCycles = Map<string, Map<string, Map<string, number>>>

/** What the world is created with. */
export interface WorldOptions {
  readonly rules: HarnessRules
  /** The seed of the cycler paths. */
  readonly cyclerSeed: string
  readonly players: DailyActivePlayers
  readonly drift: HubStockDrift | null
  readonly startAt: number
}

/** The result of a command: done, or refused with the domain's code. */
export type CommandResult = { readonly ok: true } | { readonly ok: false; readonly code: string }

const DONE: CommandResult = { ok: true }

/** The world of one run. */
export class EconomyWorld {
  readonly rules: HarnessRules
  readonly ledger: HarnessLedger
  readonly markets: HubMarkets
  readonly board: ContractBoard
  readonly refusals: RefusalRecord[] = []
  readonly hubTrips: HubTripRecord[] = []
  readonly deliveryTrips: DeliveryTripRecord[] = []
  readonly releases: ReleaseRecord[] = []
  readonly rigTrips: RigTripRecord[] = []
  readonly flows: GoodsFlows = {
    startingKits: new Map(),
    mined: new Map(),
    stationProcess: new Map(),
    construction: new Map(),
    delivered: new Map(),
  }
  readonly factoryCycles: FactoryCycles = new Map()
  /** Rig launches of each bot, by asteroid template. */
  readonly launches = new Map<string, Map<string, number>>()
  private readonly stations = new Map<string, StationState>()
  private readonly fields = new Map<string, FieldAsteroid[]>()
  private readonly initialGoods: Units
  private sequence = 0

  constructor(options: WorldOptions) {
    this.rules = options.rules
    this.markets = new HubMarkets(options.rules, options.drift, options.startAt)
    this.board = new ContractBoard(options.rules, options.cyclerSeed, options.players)
    this.ledger = new HarnessLedger(
      options.rules.hubs.map((hub) => hub.id),
      [...new Set(options.rules.contracts.templates.map((template) => template.hubId))],
    )
    this.initialGoods = this.goods(options.startAt)
  }

  /**
   * Adds a bot's station to the world and pays its starting grant, as the creation of a station
   * does: the station's `walletCredits` are posted as a `starting_grant` from the treasury.
   *
   * @param station A new station, settled to the instant it joins, with no trip in flight.
   * @throws Error when a station of the same bot exists.
   */
  join(station: StationState): void {
    if (this.stations.has(station.playerId)) {
      throw new Error(`bot ${station.playerId} has a station already`)
    }
    this.ledger.openPlayer(station.playerId)
    if (station.walletCredits > 0) {
      this.ledger.post(station.lastSimulatedAt, [
        {
          kind: 'starting_grant',
          fromAccountId: TREASURY_ACCOUNT_ID,
          toAccountId: walletAccountId(station.playerId),
          amount: station.walletCredits,
        },
      ])
    }
    for (const [resourceId, units] of station.inventory) {
      add(this.flows.startingKits, resourceId, units)
    }
    this.stations.set(station.playerId, station)
  }

  /** The bots that joined, in the order they joined. */
  botIds(): string[] {
    return [...this.stations.keys()]
  }

  /**
   * The station of a bot.
   *
   * @throws Error for a bot that has not joined.
   */
  station(botId: string): StationState {
    const station = this.stations.get(botId)
    if (station === undefined) {
      throw new Error(`bot ${botId} has no station`)
    }
    return station
  }

  /**
   * Settles a bot's station to an instant with `simulateStation`, as a settle of the API does, and
   * posts the `transit_release` of every trip that arrived, dated at its arrival.
   *
   * @param botId The bot.
   * @param at The instant, not before the station's last one.
   * @throws Error when a trip brings home other goods than its purchase lines, or the balances of
   *   the station leave those of the ledger.
   */
  settle(botId: string, at: number): StationState {
    const before = this.station(botId)
    if (at < before.lastSimulatedAt) {
      throw new Error(`cannot settle ${botId} back to ${at}`)
    }
    if (at === before.lastSimulatedAt) {
      return before
    }
    const { state, journal } = simulateStation(
      before,
      before.lastSimulatedAt,
      at,
      this.rules.scenario.station,
    )
    this.applyJournal(botId, before, state, journal)
    this.countCycles(botId, before, state)
    this.stations.set(botId, state)
    this.checkBalances(botId)
    return state
  }

  /**
   * The asteroids of a bot: one of each template, at the nearest distance the template is found
   * from a station, in the direction of the map's centre. An emptied asteroid is replaced by a
   * fresh one, unscanned. The harness does not share asteroids between stations.
   */
  field(botId: string): readonly FieldAsteroid[] {
    const station = this.station(botId)
    const field = this.fields.get(botId) ?? []
    const next = this.rules.asteroids.map((asteroid): FieldAsteroid => {
      const held = field.find((candidate) => candidate.templateId === asteroid.templateId)
      if (held !== undefined && held.remainingUnits > 0) {
        return held
      }
      const position = asteroidPosition(station.position, asteroid.distance, this.rules)
      return {
        id: `${botId}/${asteroid.templateId}/${this.nextId()}`,
        templateId: asteroid.templateId,
        yieldMultiplier: asteroid.yieldMultiplier,
        position: { x: Math.round(position.x), y: Math.round(position.y) },
        remainingUnits: asteroid.units,
        composition: asteroid.composition,
        scan: null,
      }
    })
    this.fields.set(botId, next)
    return next
  }

  /**
   * Scans an asteroid of the bot's field, as `POST /v1/asteroids/:id/scan` does.
   *
   * @returns Done, or `asteroid_not_found`, `scanner_required` or `out_of_range`.
   */
  scan(botId: string, at: number, asteroidId: string): CommandResult {
    const station = this.settled(botId, at)
    const asteroid = this.field(botId).find((candidate) => candidate.id === asteroidId)
    if (asteroid === undefined) {
      return this.refuse({ at, botId, action: 'scan', code: 'asteroid_not_found' })
    }
    const refusal = scanRefusal(
      stationScanArea(station, this.rules.scenario.scanner),
      asteroid.position,
    )
    if (refusal !== null) {
      return this.refuse({ at, botId, action: 'scan', code: refusal.code })
    }
    this.replaceAsteroid(botId, {
      ...asteroid,
      scan: { remainingUnits: asteroid.remainingUnits, at },
    })
    return DONE
  }

  /**
   * Sends a free rig of the bot to an asteroid of its field that it has scanned, as
   * `POST /v1/mining/operations` does.
   *
   * @returns Done, or the refusal of the launch.
   */
  launchTo(botId: string, at: number, asteroidId: string): CommandResult {
    const station = this.settled(botId, at)
    const asteroid = this.field(botId).find((candidate) => candidate.id === asteroidId)
    if (asteroid === undefined) {
      // The field forgets an emptied asteroid, which the API keeps and refuses.
      return this.refuse({ at, botId, action: 'launch', code: 'asteroid_exhausted' })
    }
    if (asteroid.scan === null) {
      return this.refuse({ at, botId, action: 'launch', code: 'scan_required' })
    }
    const launch = launchRig(
      this.rules.scenario,
      station,
      { ...asteroid, isDepleted: false },
      at,
      `${botId}/rig/${this.nextId()}`,
    )
    if (!launch.ok) {
      return this.refuse({ at, botId, action: 'launch', code: launch.refusal.code })
    }
    // A launch refreshes the bot's scan, as the API does.
    const remainingUnits = launch.transition.asteroidChange?.remainingUnits ?? 0
    this.replaceAsteroid(botId, { ...asteroid, remainingUnits, scan: { remainingUnits, at } })
    const counts = this.launches.get(botId) ?? new Map<string, number>()
    counts.set(asteroid.templateId, (counts.get(asteroid.templateId) ?? 0) + 1)
    this.launches.set(botId, counts)
    this.stations.set(botId, withMiningOperation(station, launch.transition.operation))
    return DONE
  }

  /**
   * Sends a free rig of the bot to its asteroid of a template, scanned or not.
   *
   * @returns Done, or the refusal of the launch.
   */
  launch(botId: string, at: number, asteroid: HarnessAsteroid): CommandResult {
    const target = this.field(botId).find(
      (candidate) => candidate.templateId === asteroid.templateId,
    )
    if (target === undefined) {
      throw new Error(`the config has no asteroid template ${asteroid.templateId}`)
    }
    this.replaceAsteroid(botId, {
      ...target,
      scan: target.scan ?? { remainingUnits: target.remainingUnits, at },
    })
    return this.launchTo(botId, at, target.id)
  }

  /**
   * Gives a factory building of the bot a continuous job of a blueprint, replacing the job it has,
   * and runs the start pass.
   */
  setJob(botId: string, at: number, buildingType: string, blueprintId: string): CommandResult {
    const building = findBuiltStationBuilding(this.settled(botId, at), buildingType)
    if (building === undefined) {
      return this.refuse({ at, botId, action: 'job', code: 'building_not_found' })
    }
    return this.startJob(botId, at, building.id, blueprintId, null)
  }

  /**
   * Gives a building of the bot a job of a blueprint, as
   * `PUT /v1/station/buildings/:buildingId/production` does, and runs the start pass.
   *
   * @param targetCycles The cycles of a batch, or `null` for a continuous job.
   */
  startJob(
    botId: string,
    at: number,
    buildingId: string,
    blueprintId: string,
    targetCycles: number | null,
  ): CommandResult {
    const station = this.settled(botId, at)
    const started = startFactoryJob(
      station,
      buildingId,
      { blueprintId, targetCycles },
      this.rules.scenario.station,
    )
    if (!started.ok) {
      return this.refuse({ at, botId, action: 'job', code: started.refusal.code })
    }
    // A replaced job gives back the inputs of the cycle it had started: the station's own process.
    this.recordProcess(station, started.state)
    this.store(botId, started.state)
    this.startPass(botId)
    return DONE
  }

  /**
   * Builds a building the station lacks in its first free slot, or upgrades the one it has to the
   * next level, and runs the start pass.
   */
  construct(botId: string, at: number, buildingType: string): CommandResult {
    const station = this.settled(botId, at)
    const existing = findStationBuilding(station, buildingType)
    if (existing !== undefined) {
      return this.upgrade(botId, at, existing.id)
    }
    const used = new Set(station.buildings.map((building) => building.slotIndex))
    let slotIndex = 1
    while (used.has(slotIndex)) {
      slotIndex += 1
    }
    return this.build(botId, at, buildingType, slotIndex)
  }

  /** Builds a building in a slot, as `POST /v1/station/buildings` does, and runs the start pass. */
  build(botId: string, at: number, buildingType: string, slotIndex: number): CommandResult {
    const station = this.settled(botId, at)
    const definition = this.rules.buildings.get(buildingType)
    if (definition === undefined) {
      return this.refuse({ at, botId, action: 'build', code: 'building_type_not_found' })
    }
    const result = buildStationBuilding(station, at, {
      id: `${botId}-${buildingType}`,
      buildingType,
      slotIndex,
      definition,
    })
    if (!result.ok) {
      return this.refuse({ at, botId, action: 'build', code: result.refusal.code })
    }
    this.takeConstructionCost(station, result.state)
    this.store(botId, result.state)
    this.startPass(botId)
    return DONE
  }

  /**
   * Upgrades a building to its next level, as `PATCH /v1/station/buildings/:buildingId` does, and
   * runs the start pass.
   */
  upgrade(botId: string, at: number, buildingId: string): CommandResult {
    const station = this.settled(botId, at)
    const result = upgradeStationBuilding(
      station,
      at,
      buildingId,
      this.rules.buildings,
      this.rules.scenario.station,
    )
    if (!result.ok) {
      return this.refuse({ at, botId, action: 'upgrade', code: result.refusal.code })
    }
    for (const [resourceId, units] of Object.entries(result.cost)) {
      add(this.flows.construction, resourceId, -units)
    }
    this.store(botId, result.state)
    this.startPass(botId)
    return DONE
  }

  /**
   * Sends a trip to a hub, as `POST /v1/trade/trips` does (ADR-0009, section 8): the station
   * check, the quote, the commit, the new stocks and the ledger transaction of the commit.
   *
   * @throws Error when the trip changes the goods of the world.
   */
  trade(botId: string, at: number, hubId: string, lines: readonly TradeLine[]): CommandResult {
    const station = this.settled(botId, at)
    const tradeRules = this.tradeTripRules()
    const stationRefusal = tradeTripStationRefusal(station, lines, tradeRules)
    if (stationRefusal !== null) {
      return this.refuse({ at, botId, action: 'trade', code: stationRefusal.code, hubId })
    }
    const level = stationTradeDockLevel(station, this.rules.tradeDock)
    const quoted = quoteTrip(
      this.markets.hubState(hubId, at),
      lines,
      saleCommissionRate(this.rules.tradeDock, level),
    )
    if (!quoted.ok) {
      const { refusal } = quoted
      const resourceIds =
        'resourceIds' in refusal
          ? refusal.resourceIds
          : 'lines' in refusal
            ? refusal.lines.map((line) => line.resourceId)
            : []
      return this.refuse({ at, botId, action: 'trade', code: refusal.code, hubId, resourceIds })
    }
    const tripId = `${botId}-trip-${this.nextId()}`
    const committed = commitTradeTrip(
      station,
      at,
      {
        id: tripId,
        hubId,
        legMs: tradeTripLegMs(
          station.position,
          hubOf(this.rules, hubId).position,
          this.freighter(),
        ),
        quote: quoted.quote,
      },
      tradeRules,
    )
    if (!committed.ok) {
      return this.refuse({ at, botId, action: 'trade', code: committed.refusal.code, hubId })
    }
    const goodsBefore = this.goods(at)
    this.markets.commit(hubId, at, botId, tripId, quoted.quote)
    this.postTradeCommit(botId, hubId, at, committed.trip.lines)
    this.store(botId, committed.state)
    assertSameUnits(goodsBefore, this.goods(at), `trip ${tripId} of ${botId} to ${hubId}`)
    this.startPass(botId)
    this.hubTrips.push({
      tripId,
      botId,
      hubId,
      launchedAt: at,
      arriveAt: committed.trip.arriveAt,
      returnAt: committed.trip.returnAt,
    })
    return DONE
  }

  /**
   * Sends a delivery trip to the week's cycler, as `POST /v1/trade/trips` with the destination
   * `cycler` does (ADR-0011, section 11): the station check, the quote against the week's contracts,
   * the commit, the progress of the contracts and one `contract_reward` per line.
   *
   * @throws Error when the delivery removes other units than it delivers.
   */
  deliver(botId: string, at: number, cargo: readonly DeliveryCargoLine[]): CommandResult {
    const station = this.settled(botId, at)
    const week = this.board.weekAt(at)
    if (week === null) {
      throw new Error(`no contract week holds ${at}`)
    }
    const stationRefusal = deliveryTripStationRefusal(station, cargo, this.deliveryTripRules())
    if (stationRefusal !== null) {
      return this.refuse({ at, botId, action: 'deliver', code: stationRefusal.code })
    }
    const contracts = this.board.contractStates(week)
    const quoted = quoteDeliveryTrip(
      this.board.deliveryWeek(week),
      contracts,
      cargo.map((line) => ({
        side: 'deliver' as const,
        contractId: contractOf(week, line.resourceId),
        quantity: line.quantity,
      })),
      station.position,
      { speedUnitsPerMin: this.freighter().moveSpeedUnitsPerMin },
      at,
    )
    if (!quoted.ok) {
      return this.refuse({ at, botId, action: 'deliver', code: quoted.refusal.code })
    }
    const tripId = `${botId}-delivery-${this.nextId()}`
    const committed = commitDeliveryTrip(
      station,
      at,
      { id: tripId, contractWeekId: week.id, quote: quoted.quote },
      this.deliveryTripRules(),
    )
    if (!committed.ok) {
      return this.refuse({ at, botId, action: 'deliver', code: committed.refusal.code })
    }
    const goodsBefore = this.goods(at)
    this.board.applyDelivery(week, quoted.quote, botId, at)
    this.ledger.post(
      at,
      quoted.quote.lines.map((line) => ({
        kind: 'contract_reward',
        fromAccountId: contractAccountId(templateOf(this.rules, line.resourceId).hubId),
        toAccountId: transitAccountId(botId),
        amount: line.rewardCredits,
      })),
    )
    this.store(botId, committed.state)
    const delivered = new Map<string, number>()
    for (const line of quoted.quote.lines) {
      add(delivered, line.resourceId, -line.quantity)
      add(this.flows.delivered, line.resourceId, -line.quantity)
    }
    assertSameUnits(addUnits(goodsBefore, delivered), this.goods(at), `delivery ${tripId}`)
    this.startPass(botId)
    const { meeting } = quoted.quote
    this.deliveryTrips.push({
      tripId,
      botId,
      weekIndex: week.index,
      launchedAt: at,
      arriveAt: meeting.arriveAt,
      returnAt: meeting.returnAt,
      outboundMs: meeting.outboundMs,
      meetingPoint: meeting.meetingPoint,
      cyclerAtArrival: cyclerPosition(week.path, week, meeting.arriveAt),
      reachUnits: (meeting.outboundMs / 60_000) * this.freighter().moveSpeedUnitsPerMin,
      lines: quoted.quote.lines.map((line) => ({
        contractId: line.contractId,
        resourceId: line.resourceId,
        quantity: line.quantity,
        rewardCredits: line.rewardCredits,
      })),
    })
    return DONE
  }

  /**
   * Every unit in the world at an instant, by resource: the bots' inventories, the goods their
   * freighters bring home from hubs and the hub stocks.
   */
  goods(at: number): Units {
    const units = new Map<string, number>()
    for (const station of this.stations.values()) {
      for (const [resourceId, held] of station.inventory) {
        add(units, resourceId, held)
      }
      for (const trip of station.tradeTrips) {
        if (!isDeliveryTrip(trip) && trip.phase !== 'completed') {
          for (const line of trip.lines) {
            if (line.side === 'purchase') {
              add(units, line.resourceId, line.quantity)
            }
          }
        }
      }
    }
    for (const hub of this.rules.hubs) {
      for (const resourceId of hub.commodities.keys()) {
        add(units, resourceId, this.markets.stock(hub.id, resourceId, at))
      }
    }
    return units
  }

  /** The goods of the world when it was created: the seed stocks of the hubs. */
  startingGoods(): Units {
    return this.initialGoods
  }

  /** The units the hub drift added to each resource up to an instant, net. */
  driftedGoods(at: number): Units {
    const units = new Map<string, number>()
    for (const hub of this.rules.hubs) {
      for (const resourceId of hub.commodities.keys()) {
        add(units, resourceId, this.markets.driftedUnits(hub.id, resourceId, at))
      }
    }
    return units
  }

  /** The week open at an instant. */
  weekAt(at: number): HarnessWeek | null {
    return this.board.weekAt(at)
  }

  /** The Trade Dock's freighter. */
  freighter(): { readonly cargoUnits: number; readonly moveSpeedUnitsPerMin: number } {
    return this.rules.tradeDock.freighter
  }

  /** Whether the bot's station takes more room than its storage holds. */
  overCapacity(botId: string): boolean {
    return isStationOverCapacity(this.station(botId), this.rules.scenario.station)
  }

  /** The number of the bot's rigs not away: its rig slots at its docks' level, less the rigs away. */
  freeRigs(botId: string): number {
    const station = this.station(botId)
    const { docks } = this.rules.scenario
    const built = findBuiltStationBuilding(station, docks.buildingType)
    const slots = built ? miningRigCapacityForLevel(built.level, docks.slotScaling) : 0
    return slots - stationRigsAway(station)
  }

  /** The number of the bot's freighters not on a trip. */
  freeFreighters(botId: string): number {
    const station = this.station(botId)
    const level = stationTradeDockLevel(station, this.rules.tradeDock)
    if (level === 0) {
      return 0
    }
    const slots = evaluateStat(this.rules.tradeDock.freighterSlots, level)
    return slots - station.tradeTrips.filter(isTradeTripActive).length
  }

  private tradeTripRules(): TradeTripRules {
    return { tradeDock: this.rules.tradeDock, storage: this.rules.scenario.station.storage }
  }

  private deliveryTripRules(): DeliveryTripRules {
    return {
      tradeDock: this.rules.tradeDock,
      minTradeDockLevel: this.rules.contracts.minTradeDockLevel,
    }
  }

  /**
   * The ledger transaction of a trip commit (ADR-0009, section 6), in the order of
   * `TradeTripCommitCredits`.
   */
  private postTradeCommit(
    botId: string,
    hubId: string,
    at: number,
    lines: Parameters<typeof tradeTripCommitCredits>[0],
  ): void {
    const credits = tradeTripCommitCredits(lines)
    const hub = hubAccountId(hubId)
    const transit = transitAccountId(botId)
    const movements: LedgerMovement[] = [
      {
        kind: 'hub_sale',
        fromAccountId: hub,
        toAccountId: transit,
        amount: credits.grossProceedsCredits,
      },
      {
        kind: 'commission',
        fromAccountId: transit,
        toAccountId: hub,
        amount: credits.commissionCredits,
      },
      {
        kind: 'hub_purchase',
        fromAccountId: transit,
        toAccountId: hub,
        amount: credits.purchaseFromTransitCredits,
      },
      {
        kind: 'hub_purchase',
        fromAccountId: walletAccountId(botId),
        toAccountId: hub,
        amount: credits.purchaseFromWalletCredits,
      },
    ]
    this.ledger.post(
      at,
      movements.filter((movement) => movement.amount > 0),
    )
  }

  private applyJournal(
    botId: string,
    before: StationState,
    after: StationState,
    journal: readonly StationJournalEntry[],
  ): void {
    const mined = new Map<string, number>()
    const broughtHome = new Map<string, number>()
    const trips = new Map(before.tradeTrips.map((trip) => [trip.id, trip]))
    for (const entry of journal) {
      switch (entry.kind) {
        case 'mining_rig_returned': {
          let units = 0
          for (const [resourceId, held] of entry.cargo) {
            add(mined, resourceId, held)
            units += held
          }
          const operation = before.miningOperations.find(
            (candidate) => candidate.id === entry.operationId,
          )
          if (operation !== undefined) {
            this.rigTrips.push({
              botId,
              templateId: operation.asteroidTemplateId,
              launchedAt: operation.startedAt,
              returnedAt: entry.occurredAt,
              units,
            })
          }
          break
        }
        case 'trade_trip_returned': {
          const trip = trips.get(entry.tripId)
          const bought = new Map<string, number>()
          for (const line of trip?.lines ?? []) {
            if (line.side === 'purchase') {
              add(bought, line.resourceId, line.quantity)
            }
          }
          assertSameUnits(bought, new Map(entry.cargo), `the return of trip ${entry.tripId}`)
          for (const [resourceId, units] of entry.cargo) {
            add(broughtHome, resourceId, units)
          }
          break
        }
        case 'trade_trip_arrived':
        case 'delivery_trip_arrived': {
          const credits =
            entry.kind === 'trade_trip_arrived' ? entry.releasedCredits : entry.rewardCredits
          if (credits > 0) {
            this.ledger.post(entry.occurredAt, [
              {
                kind: 'transit_release',
                fromAccountId: transitAccountId(botId),
                toAccountId: walletAccountId(botId),
                amount: credits,
              },
            ])
          }
          this.releases.push({
            botId,
            tripId: entry.tripId,
            at: entry.occurredAt,
            credits,
            delivery: entry.kind === 'delivery_trip_arrived',
          })
          break
        }
        default:
          break
      }
    }
    for (const [resourceId, units] of mined) {
      add(this.flows.mined, resourceId, units)
    }
    const resources = new Set([...before.inventory.keys(), ...after.inventory.keys()])
    for (const resourceId of resources) {
      const change =
        (after.inventory.get(resourceId) ?? 0) -
        (before.inventory.get(resourceId) ?? 0) -
        (mined.get(resourceId) ?? 0) -
        (broughtHome.get(resourceId) ?? 0)
      if (change !== 0) {
        add(this.flows.stationProcess, resourceId, change)
      }
    }
  }

  /** Adds the cycles each factory completed between two states of the bot's station. */
  private countCycles(botId: string, before: StationState, after: StationState): void {
    for (const building of before.buildings) {
      const job = building.job
      if (job === null) {
        continue
      }
      const later = after.buildings.find((candidate) => candidate.id === building.id)?.job
      const until =
        later?.blueprintId === job.blueprintId ? later.cyclesCompleted : job.cyclesCompleted
      const done = until - job.cyclesCompleted
      if (done <= 0) {
        continue
      }
      const byBuilding = this.factoryCycles.get(botId) ?? new Map<string, Map<string, number>>()
      const byBlueprint = byBuilding.get(building.buildingType) ?? new Map<string, number>()
      byBlueprint.set(job.blueprintId, (byBlueprint.get(job.blueprintId) ?? 0) + done)
      byBuilding.set(building.buildingType, byBlueprint)
      this.factoryCycles.set(botId, byBuilding)
    }
  }

  /**
   * The cycle time of a blueprint at full speed in a factory at a level, in milliseconds.
   *
   * @throws Error when the blueprint or its building is unknown.
   */
  fullSpeedCycleMs(blueprintId: string, level: number): number {
    const blueprint = this.rules.scenario.station.blueprints.get(blueprintId)
    const building = blueprint
      ? this.rules.scenario.station.factoryBuildings.get(blueprint.buildingType)
      : undefined
    if (blueprint === undefined || building === undefined) {
      throw new Error(`unknown blueprint ${blueprintId}`)
    }
    return factoryCycleDurationMs(
      blueprint.baseDurationSec,
      evaluateStat(building.speed, level),
      1000,
    )
  }

  private takeConstructionCost(before: StationState, after: StationState): void {
    for (const [resourceId, held] of before.inventory) {
      const taken = held - (after.inventory.get(resourceId) ?? 0)
      if (taken !== 0) {
        add(this.flows.construction, resourceId, -taken)
      }
    }
  }

  /** The bot's station, which must be settled to `at`. */
  private settled(botId: string, at: number): StationState {
    const station = this.station(botId)
    if (station.lastSimulatedAt !== at) {
      throw new Error(`bot ${botId} is settled to ${station.lastSimulatedAt}, not to ${at}`)
    }
    return station
  }

  /** Stores a station changed by a command. */
  private store(botId: string, station: StationState): void {
    this.stations.set(botId, station)
    this.checkBalances(botId)
  }

  /**
   * Runs the start pass that follows every command, as the API does: a cycle that the command's
   * goods let start takes its inputs, which count as the station's own process.
   */
  private startPass(botId: string): void {
    const before = this.station(botId)
    const after = runStartPass(before, this.rules.scenario.station).state
    this.recordProcess(before, after)
    this.store(botId, after)
  }

  /** Counts the change of a station's inventory between two states as its own process. */
  private recordProcess(before: StationState, after: StationState): void {
    for (const resourceId of new Set([...before.inventory.keys(), ...after.inventory.keys()])) {
      const change =
        (after.inventory.get(resourceId) ?? 0) - (before.inventory.get(resourceId) ?? 0)
      if (change !== 0) {
        add(this.flows.stationProcess, resourceId, change)
      }
    }
  }

  /** Throws when the balances of the station differ from those of the ledger. */
  private checkBalances(botId: string): void {
    const station = this.station(botId)
    const wallet = this.ledger.balance(walletAccountId(botId))
    const transit = this.ledger.balance(transitAccountId(botId))
    if (station.walletCredits !== wallet || station.transitCredits !== transit) {
      throw new Error(
        `bot ${botId}: station holds ${station.walletCredits} and ${station.transitCredits} in transit, the ledger ${wallet} and ${transit}`,
      )
    }
  }

  private replaceAsteroid(botId: string, asteroid: FieldAsteroid): void {
    this.fields.set(
      botId,
      this.field(botId).map((held) => (held.id === asteroid.id ? asteroid : held)),
    )
  }

  private refuse(record: RefusalRecord): CommandResult {
    this.refusals.push(record)
    return { ok: false, code: record.code }
  }

  private nextId(): string {
    this.sequence += 1
    return String(this.sequence)
  }
}

/** The id of the week's contract for a resource. */
function contractOf(week: HarnessWeek, resourceId: string): string {
  const contract = week.contracts.find((candidate) => candidate.template.resourceId === resourceId)
  if (contract === undefined) {
    throw new Error(`week ${week.id} has no contract for ${resourceId}`)
  }
  return contract.id
}

/**
 * Where a bot's asteroid lies: at its distance from the station, towards the centre of the map, or
 * east of a station at the centre.
 */
function asteroidPosition(station: Point, distance: number, rules: HarnessRules): Point {
  const bounds = rules.contracts.worldBounds
  const centre = { x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2 }
  const dx = centre.x - station.x
  const dy = centre.y - station.y
  const length = Math.hypot(dx, dy)
  if (length === 0) {
    return { x: station.x + distance, y: station.y }
  }
  return { x: station.x + (dx / length) * distance, y: station.y + (dy / length) * distance }
}

/** Adds units of a resource to a map. */
export function add(units: Units, resourceId: string, amount: number): void {
  units.set(resourceId, (units.get(resourceId) ?? 0) + amount)
}

/** The sum of two maps of units. */
export function addUnits(
  left: ReadonlyMap<string, number>,
  right: ReadonlyMap<string, number>,
): Units {
  const sum = new Map(left)
  for (const [resourceId, units] of right) {
    add(sum, resourceId, units)
  }
  return sum
}

/**
 * Throws when two maps of units differ for any resource, a missing resource counting zero.
 *
 * @param expected The units expected.
 * @param actual The units found.
 * @param what What is checked, for the message.
 */
export function assertSameUnits(
  expected: ReadonlyMap<string, number>,
  actual: ReadonlyMap<string, number>,
  what: string,
): void {
  for (const resourceId of new Set([...expected.keys(), ...actual.keys()])) {
    const want = expected.get(resourceId) ?? 0
    const got = actual.get(resourceId) ?? 0
    if (want !== got) {
      throw new Error(`${what} changes the units of ${resourceId}: ${want} expected, ${got} found`)
    }
  }
}
