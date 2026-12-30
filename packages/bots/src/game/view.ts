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
  type MapAsteroid,
  type MapSnapshotResponse,
  type StationBuilding,
  type StationSnapshotResponse,
  type WalletResponse,
} from '@beltwork/contracts'
import {
  driftAt,
  isConstructionQueueFull,
  isInScanArea,
  scanRangeUnits,
  stationPositionAt,
} from '@beltwork/domain'
import type { GameApi } from '../ports.js'
import type { GameRules } from './rules.js'
import { addUnits, unitsOf, type Units } from './units.js'

/** At the instant of the read: `x` and `y` are where it was then. */
export type PlacedAsteroid = MapAsteroid & { readonly in_scan_range: boolean }

export type PlacedMap = Omit<MapSnapshotResponse, 'asteroids'> & {
  readonly asteroids: PlacedAsteroid[]
}

/** The answers of the API, read together. */
export interface GameView {
  readonly at: number
  /** `x` and `y` are where it was at `at`. */
  readonly station: StationSnapshotResponse
  readonly map: PlacedMap
  readonly hubs: HubsResponse
  readonly wallet: WalletResponse
  readonly trips: readonly FreighterTripResponse[]
  /** `null` when the week has no contracts yet. */
  readonly contracts: ContractsResponse | null
}

export class ReadRefusedError extends Error {
  readonly code: string

  constructor(what: string, code: string) {
    super(`cannot read ${what}: ${code}`)
    this.name = 'ReadRefusedError'
    this.code = code
  }
}

/** `unknown` when the body carries no error code. */
export function errorCodeOf(body: unknown): string {
  return typeof body === 'object' &&
    body !== null &&
    'error' in body &&
    typeof body.error === 'string'
    ? body.error
    : 'unknown'
}

export interface AnyReply {
  readonly status: number
  readonly body: unknown
}

export type SuccessBody<Reply extends AnyReply> = Extract<Reply, { readonly status: 200 }>['body']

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

export async function readGame(api: GameApi, rules: GameRules, at: number): Promise<GameView> {
  const station = placeStation(
    bodyOf('the station', await api.request(stationRoutes.getStation, {})),
    at,
  )
  return {
    at,
    station,
    map: await readMap(api, rules, station, at),
    ...(await readTrade(api)),
    contracts: await readContracts(api),
  }
}

/** After a command, whose answer gives the start of the station's course and not where it is. */
export function withStation(view: GameView, station: StationSnapshotResponse): GameView {
  return { ...view, station: placeStation(station, view.at) }
}

function placeStation(station: StationSnapshotResponse, at: number): StationSnapshotResponse {
  const { x, y, course } = station
  const position = stationPositionAt(
    {
      position: { x, y },
      course: course && {
        to: { x: course.to_x, y: course.to_y },
        speedUnitsPerHour: course.speed_units_per_hour,
        startedAt: course.started_at === null ? null : Date.parse(course.started_at),
      },
    },
    at,
  )
  return { ...station, ...position }
}

/** Only the stations and hubs that the station can scan. The asteroids always come whole. */
export async function readMap(
  api: GameApi,
  rules: GameRules,
  station: StationSnapshotResponse,
  at: number,
): Promise<PlacedMap> {
  const range = Math.ceil(
    scanRangeUnits(
      station.buildings.map(({ building_type, level }) => ({ buildingType: building_type, level })),
      rules.scanner,
    ) ?? 0,
  )
  const bbox = [
    Math.floor(station.x - range),
    Math.floor(station.y - range),
    Math.ceil(station.x + range),
    Math.ceil(station.y + range),
  ]
  return placeAsteroids(
    bodyOf('the map', await api.request(mapRoutes.getMap, { query: { bbox: bbox.join(',') } })),
    at,
  )
}

function placeAsteroids(map: MapSnapshotResponse, at: number): PlacedMap {
  const { min_x, max_x, min_y, max_y } = map.world_bounds
  const bounds = { minX: min_x, maxX: max_x, minY: min_y, maxY: max_y }
  const area = map.scan_area && { center: map.scan_area, rangeUnits: map.scan_area.range_units }
  return {
    ...map,
    asteroids: map.asteroids.map((asteroid) => {
      const position = driftAt(
        asteroid,
        asteroid.drift,
        at - Date.parse(asteroid.positioned_at),
        bounds,
      )
      return {
        ...asteroid,
        x: position.x,
        y: position.y,
        in_scan_range: area !== null && isInScanArea(area, position),
      }
    }),
  }
}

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

export async function readAfterTrip(api: GameApi, view: GameView): Promise<GameView> {
  return {
    ...withStation(view, bodyOf('the station', await api.request(stationRoutes.getStation, {}))),
    ...(await readTrade(api)),
    contracts: await readContracts(api),
  }
}

export function inventoryOf(view: GameView): Units {
  return new Map(view.station.inventory.map((item) => [item.resource_key, item.amount]))
}

export function buildingOf(view: GameView, buildingType: string): StationBuilding | undefined {
  return view.station.buildings.find((building) => building.building_type === buildingType)
}

/** Zero without the building or while it is under construction. */
export function builtLevel(view: GameView, buildingType: string): number {
  return buildingOf(view, buildingType)?.level ?? 0
}

/** Once the running construction or upgrade is finished. */
export function plannedLevels(view: GameView): Map<string, number> {
  return new Map(
    view.station.buildings.map((building) => [
      building.building_type,
      building.status === 'idle' ? building.level : building.level + 1,
    ]),
  )
}

export function isQueueFree(view: GameView): boolean {
  return !isConstructionQueueFull(view.station.buildings.map((building) => building.status))
}

export function freeRigs(view: GameView): number {
  return Math.max(
    0,
    view.station.mining_rig_capacity - view.station.active_mining_operations.length,
  )
}

export function freeFreighters(view: GameView): number {
  const away = view.trips.filter((trip) => trip.phase !== 'completed').length
  return Math.max(0, (view.hubs.trade_dock?.max_active_freighters ?? 0) - away)
}

/** 1 without storage. */
export function storageShare(view: GameView): number {
  const { used_cm3, capacity_cm3 } = view.station.status.storage
  return capacity_cm3 === 0 ? 1 : used_cm3 / capacity_cm3
}

/** An estimate, since the split of a haul rounds. */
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

export function availableUnits(view: GameView): Units {
  const available = new Map(inventoryOf(view))
  for (const [resource, units] of incomingUnits(view)) {
    addUnits(available, resource, units)
  }
  return available
}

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
