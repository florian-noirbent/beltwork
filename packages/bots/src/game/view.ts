import {
  contractRoutes,
  hubRoutes,
  mapRoutes,
  stationRoutes,
  tradeRoutes,
  walletRoutes,
  type ContractsResponse,
  type FreighterTripResponse,
  type HubsResponse,
  type MapSnapshotResponse,
  type StationBuilding,
  type StationSnapshotResponse,
  type WalletResponse,
} from '@beltwork/contracts'
import { isConstructionQueueFull, scanRangeUnits } from '@beltwork/domain'
import type { GameApi } from '../ports.js'
import type { GameRules } from './rules.js'
import { addUnits, unitsOf, type Units } from './units.js'

/** What a bot sees of the game at one instant: the answers of the API, read together. */
export interface GameView {
  readonly at: number
  readonly station: StationSnapshotResponse
  readonly map: MapSnapshotResponse
  readonly hubs: HubsResponse
  readonly wallet: WalletResponse
  readonly trips: readonly FreighterTripResponse[]
  /** `null` when the week has no contracts yet. */
  readonly contracts: ContractsResponse | null
}

/** A read of the game that the API refused, with its error code. */
export class ReadRefusedError extends Error {
  readonly code: string

  constructor(what: string, code: string) {
    super(`cannot read ${what}: ${code}`)
    this.name = 'ReadRefusedError'
    this.code = code
  }
}

/** The error code of an answer that is not a success. */
export function errorCodeOf(body: unknown): string {
  return typeof body === 'object' &&
    body !== null &&
    'error' in body &&
    typeof body.error === 'string'
    ? body.error
    : 'unknown'
}

/** An answer of the API, whatever its route. */
export interface AnyReply {
  readonly status: number
  readonly body: unknown
}

/** The body of the success of a reply. */
export type SuccessBody<Reply extends AnyReply> = Extract<Reply, { readonly status: 200 }>['body']

/** Whether a reply is a success, which narrows its body. */
export function isSuccess<Reply extends AnyReply>(
  reply: Reply,
): reply is Extract<Reply, { readonly status: 200 }> {
  return reply.status === 200
}

function bodyOf<Reply extends AnyReply>(what: string, reply: Reply): SuccessBody<Reply> {
  if (!isSuccess(reply)) {
    throw new ReadRefusedError(what, errorCodeOf(reply.body))
  }
  return reply.body
}

/**
 * Reads everything a bot decides on: its station, the map in its scan range, the hubs, its
 * wallet and trips, and the contract week.
 *
 * @throws ReadRefusedError when the API refuses a read that every player may make.
 */
export async function readGame(api: GameApi, rules: GameRules, at: number): Promise<GameView> {
  const station = bodyOf('the station', await api.request(stationRoutes.getStation, {}))
  return {
    at,
    station,
    map: await readMap(api, rules, station),
    ...(await readTrade(api)),
    contracts: await readContracts(api),
  }
}

/** Reads the part of the map a station can scan. The whole map is far larger than a bot needs. */
export async function readMap(
  api: GameApi,
  rules: GameRules,
  station: StationSnapshotResponse,
): Promise<MapSnapshotResponse> {
  const range = Math.ceil(
    scanRangeUnits(
      station.buildings.map(({ building_type, level }) => ({ buildingType: building_type, level })),
      rules.scanner,
    ) ?? 0,
  )
  const bbox = [station.x - range, station.y - range, station.x + range, station.y + range]
  return bodyOf('the map', await api.request(mapRoutes.getMap, { query: { bbox: bbox.join(',') } }))
}

/** Reads what a trade changes: the hubs, the wallet and the trips. */
async function readTrade(api: GameApi): Promise<Pick<GameView, 'hubs' | 'wallet' | 'trips'>> {
  return {
    hubs: bodyOf('the hubs', await api.request(hubRoutes.listHubs, {})),
    wallet: bodyOf('the wallet', await api.request(walletRoutes.getWallet, {})),
    trips: bodyOf('the trips', await api.request(tradeRoutes.listTrips, {})).trips,
  }
}

async function readContracts(api: GameApi): Promise<ContractsResponse | null> {
  const reply = await api.request(contractRoutes.listContracts, { query: {} })
  return reply.status === 404 ? null : bodyOf('the contracts', reply)
}

/** Reads again what a freighter that left has changed. */
export async function readAfterTrip(api: GameApi, view: GameView): Promise<GameView> {
  return {
    ...view,
    station: bodyOf('the station', await api.request(stationRoutes.getStation, {})),
    ...(await readTrade(api)),
    contracts: await readContracts(api),
  }
}

/** What the station holds, by resource. */
export function inventoryOf(view: GameView): Units {
  return new Map(view.station.inventory.map((item) => [item.resource_key, item.amount]))
}

/** The placed building of a type, or `undefined`. */
export function buildingOf(view: GameView, buildingType: string): StationBuilding | undefined {
  return view.station.buildings.find((building) => building.building_type === buildingType)
}

/** The level at which a building works now: zero without it or while it is under construction. */
export function builtLevel(view: GameView, buildingType: string): number {
  return buildingOf(view, buildingType)?.level ?? 0
}

/** The level of every building once the running construction or upgrade is finished. */
export function plannedLevels(view: GameView): Map<string, number> {
  return new Map(
    view.station.buildings.map((building) => [
      building.building_type,
      building.status === 'idle' ? building.level : building.level + 1,
    ]),
  )
}

/** Whether a construction or an upgrade can start. */
export function isQueueFree(view: GameView): boolean {
  return !isConstructionQueueFull(view.station.buildings.map((building) => building.status))
}

/** The rigs in their dock. */
export function freeRigs(view: GameView): number {
  return Math.max(
    0,
    view.station.mining_rig_capacity - view.station.active_mining_operations.length,
  )
}

/** The freighters in their dock. */
export function freeFreighters(view: GameView): number {
  const away = view.trips.filter((trip) => trip.phase !== 'completed').length
  return Math.max(0, (view.hubs.trade_dock?.max_active_freighters ?? 0) - away)
}

/** The share of the storage capacity in use, 1 without storage. */
export function storageShare(view: GameView): number {
  const { used_cm3, capacity_cm3 } = view.station.status.storage
  return capacity_cm3 === 0 ? 1 : used_cm3 / capacity_cm3
}

/**
 * The goods on their way home: the haul of every rig, split by the composition of its asteroid,
 * and what the freighters bought. An estimate, as the split rounds.
 */
export function incomingUnits(view: GameView): Units {
  const incoming = new Map<string, number>()
  for (const operation of view.station.active_mining_operations) {
    const asteroid = view.map.asteroids.find((candidate) => candidate.id === operation.asteroid_id)
    if (asteroid?.is_scanned !== true) {
      continue
    }
    for (const [resource, share] of Object.entries(asteroid.composition ?? {})) {
      addUnits(incoming, resource, Math.floor(share * operation.quantity_target))
    }
  }
  for (const trip of view.trips) {
    if (trip.destination !== 'hub' || trip.phase === 'completed') {
      continue
    }
    for (const line of trip.lines) {
      if (line.side === 'purchase') {
        addUnits(incoming, line.resource_id, line.quantity)
      }
    }
  }
  return incoming
}

/** What the station holds and what is on its way to it. */
export function availableUnits(view: GameView): Units {
  const available = new Map(inventoryOf(view))
  for (const [resource, units] of incomingUnits(view)) {
    addUnits(available, resource, units)
  }
  return available
}

/** The units of `wanted` that the station neither holds nor awaits. */
export function lackingUnits(view: GameView, wanted: Units): Units {
  const available = availableUnits(view)
  return new Map(
    [...wanted]
      .map(([resource, units]): [string, number] => [
        resource,
        units - unitsOf(available, resource),
      ])
      .filter(([, units]) => units > 0),
  )
}
