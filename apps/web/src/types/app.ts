import type {
  AuthType,
  BuildingLevelEffectKind,
  HubOperator,
  JournalDateRange,
  JournalEventType,
  JournalImportance,
  MiningOperationStatus,
  StationBuildingStatus,
  StationFactoryBlockedReason,
  StationFactoryJobStatus,
  StationFactorySlowdownReason,
} from '@beltwork/contracts'
import type { CyclerPath, ParkingDistances, StationCourse } from '@beltwork/domain'
import type { MarketFeed } from '../features/market/useMarketFeed'

/**
 * View models of the web app. The API bodies are typed by `@beltwork/contracts`, and the `api.ts`
 * of each feature maps them to these. A field whose values are part of the wire format takes its
 * type from the contracts, so a new value reaches the views at compile time.
 */

export type InventoryRow = {
  resourceKey: string
  amount: number
}

/** See ADR-0006. */
export type FactoryJobRow = {
  blueprintId: string
  status: StationFactoryJobStatus
  /** Set only while `blocked`. */
  blockedReason: StationFactoryBlockedReason | null
  /** `null` for a continuous job. */
  targetCycles: number | null
  cyclesCompleted: number
  /** Set only while `running`. */
  cycleStartedAt: string | null
  /** When the outputs of the cycle arrive; set only while `running`. */
  cycleFinishAt: string | null
  /**
   * The reason of the factor the job's next cycle starts at. `null` at full speed and for a
   * completed job.
   */
  slowdownReason: StationFactorySlowdownReason | null
}

/** Run continuously, or for a number of cycles from 1 to the catalog's `maxBatchCycles`. */
export type ProductionOrder =
  | { blueprintId: string; mode: 'continuous' }
  | { blueprintId: string; mode: 'batch'; batchCount: number }

export type ResourceAmountRow = {
  resourceKey: string
  amount: number
}

export type UnmetPrerequisiteRow = {
  buildingType: string
  level: number
  /** 0 without the building or while it is under construction. */
  currentLevel: number
}

/** What reaching one level of a building takes. */
export type ConstructionLevelRow = {
  cost: ResourceAmountRow[]
  durationSec: number
  /** The order is refused while any is listed. */
  unmetPrerequisites: UnmetPrerequisiteRow[]
}

/**
 * A constraint stat that a building gives (ADR-0007), in the unit its kind names: whole watts,
 * thousandths of a heat unit per second, whole cubic centimetres or a factory level.
 */
export type BuildingLevelEffectRow = {
  kind: BuildingLevelEffectKind
  /** 0 while the building is under construction. */
  current: number
  next: number
}

type BuildingNextLevelRow = ConstructionLevelRow & {
  level: number
  /** Empty for most buildings. */
  effects: BuildingLevelEffectRow[]
  /**
   * For a factory whose next level is above what life support allows, the allowed level. `null`
   * otherwise.
   */
  lifeSupportGateLevel: number | null
}

/** A resource the station burns continuously (ADR-0007, section 6). */
export type BurnedResourceRow = {
  resourceKey: string
  /** In millionths of a unit per millisecond. */
  rateMillionthsPerMs: number
  /** The station holds none of it. */
  dry: boolean
  /**
   * If nothing else takes or adds the resource. `null` while dry, and for an instant after the year
   * 9999.
   */
  dryAt: string | null
}

/** At the instant of the snapshot, as the API computed them (ADR-0007). */
export type StationStatusRow = {
  power: { generationW: number; demandW: number; factorPermille: number }
  heat: { productionMhps: number; dissipationMhps: number; factorPermille: number }
  storage: { usedCm3: number; capacityCm3: number; overCapacity: boolean }
  burnedResources: BurnedResourceRow[]
  lifeSupportDry: boolean
  efficiencyPermille: number
  /** `null` at full speed. */
  slowdownReason: StationFactorySlowdownReason | null
  /** The highest level that life support allows a factory, 0 without built life support. */
  allowedFactoryLevel: number
}

export type BuildingRow = {
  id: string
  type: string
  level: number
  status: StationBuildingStatus
  /** `null` while the building is idle. */
  upgradeStartedAt: string | null
  /** `null` while the building is idle. */
  upgradeFinishAt: string | null
  slotIndex: number
  factoryJob: FactoryJobRow | null
  /**
   * The level a running construction or upgrade is reaching, otherwise the one an upgrade would
   * start. `null` at the maximum level and for a building type the game config no longer has.
   */
  nextLevel: BuildingNextLevelRow | null
}

/** A building type the station can order in an empty slot. */
export type BuildableBuildingRow = ConstructionLevelRow & {
  id: string
  name: string
}

/** A job that is paid for and starts after those before it. `position` counts from 1. */
export type WaitingBuildRow = {
  id: string
  position: number
  buildingId: string
  buildingType: string
  slotIndex: number
  /** 1 for the construction of a new building. */
  level: number
}

/** `position` counts from 1. */
export type WaitingTripRow = {
  id: string
  position: number
  asteroidId: string
}

export type JournalEventRow = {
  id: string
  eventType: string
  importance: JournalImportance
  /** In the language of the page. */
  description: string
  metadata: Readonly<Record<string, unknown>>
  occurredAt: string
}

export type JournalFilters = {
  dateRange: JournalDateRange
  importance: JournalImportance[]
  eventTypes: JournalEventType[]
}

export type JournalEventsPage = {
  events: JournalEventRow[]
  nextCursor: string | null
}

export type JournalBannerNotification = JournalEventRow & {
  expiresAt: number
}

export type ActiveMiningOperationRow = {
  id: string
  asteroidId: string
  status: MiningOperationStatus
  startedAt: string
  phaseStartedAt: string
  phaseFinishAt: string | null
  returnOriginProgress: number | null
  quantity: number
  quantityTarget: number
  cargoCapacity: number
  estimatedAsteroidRemainingUnits: number | null
  /** Just after this launch's reservation (ADR-0010). */
  asteroidRemainingUnitsAtLaunch: number | null
  /** Fixed at launch. */
  miningRateUnitsPerMin: number
  /** One way, fixed at launch. */
  travelMs: number
}

export type MiningRigRow = {
  cargoUnits: number
  /** In map units per minute. */
  moveSpeedUnitsPerMin: number
}

/** A crate that one player sends whole to another (ADR-0023). */
export type HelpCrate = {
  id: string
  resources: ResourceAmountRow[]
  /** What its sender gets, in points of belt reputation. */
  reputation: number
}

/** The crate that a player asked for, until someone sends it. */
export type HelpRequest = HelpCrate & {
  /** Nobody can send the crate from then on. */
  expiresAtMs: number
}

export type MapStation = {
  id: string
  name: string
  x: number
  y: number
  course: StationCourse | null
  /** When it parks. `null` while it is parked, or waits for supplies. */
  arrivesAtMs: number | null
  /** Cosmetic (`station_tiers` of `gameconfig/buildings.json`). */
  tier: number
  /** `null` while the player waits for no help. */
  helpRequest: HelpRequest | null
}

/** As the API gives it: `x` and `y` are where its course started. */
export type MapStationCourse = Omit<MapStation, 'arrivesAtMs'>

export type MapStationPlace = Pick<MapStationCourse, 'id' | 'x' | 'y' | 'course'>

/** What the poll of the map brings of a station. */
export type MapStationUpdate = MapStationPlace & Pick<MapStationCourse, 'helpRequest'>

/** Its stocks and prices come from the market feed, not from the map. */
export type MapHub = {
  id: string
  name: string
  operator: HubOperator
  x: number
  y: number
}

/** Placed at the clock of the map page (`driftAsteroids`). */
export type MapAsteroid = {
  id: string
  x: number
  y: number
  /** Map units per hour. */
  drift: { x: number; y: number }
  /** When the rig that mined there at the last refresh leaves, or missing without one. */
  occupiedUntilMs?: number
  isScanned: boolean
  /** Whether the asteroid lies within `MapSnapshot.scanArea`. */
  inScanRange: boolean
  name?: string
  yieldMultiplier?: number
  composition?: Record<string, number>
  templateId?: string
  scannedRemainingUnits?: number
  scannedAt?: string
}

/** As the API gives it: `x` and `y` are where it was at `positionedAtMs`. */
export type MapAsteroidCourse = Omit<MapAsteroid, 'inScanRange'> & { positionedAtMs: number }

export type MapWorldBounds = {
  minX: number
  maxX: number
  minY: number
  maxY: number
}

/** In integer map units, bounds included. */
export type MapArea = MapWorldBounds

/** The disk around the player's station, its edge included. */
export type MapScanArea = {
  x: number
  y: number
  rangeUnits: number
}

/**
 * The Aldrin Cycler of the current contract week (ADR-0011, section 2). It holds no position: the
 * map computes it from the path and the clock with `cyclerPosition`.
 */
export type MapCycler = {
  /** The id of the contract week. */
  id: string
  opensAtMs: number
  closesAtMs: number
  path: CyclerPath
}

export type PlacedMapCycler = MapCycler & MapCoordinates

export type MapSnapshot = {
  worldBounds: MapWorldBounds
  stations: MapStationCourse[]
  /** In the order of `gameconfig/hubs.json`. */
  hubs: MapHub[]
  asteroids: MapAsteroidCourse[]
  /** `null` without a station or a built scanner. */
  scanArea: MapScanArea | null
  /** `null` when the API has none. */
  cycler: MapCycler | null
}

/**
 * A mining rig or a freighter of another player. Each `Ms` duration is that of the whole way, and it
 * is home at `homeAtMs` unless it is recalled.
 */
export type MapShip = {
  id: string
  stationId: string
  destination:
    | { kind: 'asteroid'; asteroidId: string }
    | { kind: 'hub'; hubId: string }
    | { kind: 'meeting_point'; point: MapCoordinates }
  launchedAtMs: number
  homeAtMs: number
  outboundMs: number
  returnMs: number
}

/** Of a course that is set now. */
export type StationDrift = {
  speedUnitsPerHour: number
  /** The longest course. */
  reachUnits: number
  /** Burned on the way. */
  consumes: { resourceKey: string; rateMillionthsPerMs: number }[]
  parking: ParkingDistances
}

export type StationTier = {
  tier: number
  name: string
  /** Of every building. */
  totalLevels: number
  /** Where the tier starts. */
  minTotalLevels: number
  /** `null` at the highest. */
  next: { name: string; minTotalLevels: number } | null
}

export type StationSnapshot = {
  id: string
  /** Where its course started: see `placeStation` for where it is. */
  x: number
  y: number
  course: StationCourse | null
  inventory: InventoryRow[]
  buildings: BuildingRow[]
  buildableBuildings: BuildableBuildingRow[]
  miningRigCapacity: number
  /**
   * For a rig launched now, before the asteroid's yield multiplier. `null` without built mining
   * docks.
   */
  docksMiningRateUnitsPerMin: number | null
  /** `null` without built mining docks. */
  miningRig: MiningRigRow | null
  /** 0 without a built Trade Dock. */
  freighterCapacity: number
  /** `null` without built Station Thrusters. */
  drift: StationDrift | null
  activeMiningOperations: ActiveMiningOperationRow[]
  /** `capacity` is how many jobs may wait at once: 0 without VIP. */
  constructionQueue: { capacity: number; jobs: WaitingBuildRow[] }
  /** `capacity` is how many trips may wait at once: 0 without VIP. */
  miningQueue: { capacity: number; trips: WaitingTripRow[] }
  status: StationStatusRow
  /**
   * When the station next changes without a command (ISO 8601) and this snapshot goes stale. `null`
   * when nothing will change.
   */
  nextChangeAt: string | null
  /** Picks the station's image and the value of its help crates (ADR-0005, ADR-0023). */
  tier: StationTier
}

export type MapElementType = 'station' | 'hub' | 'asteroid' | 'cycler'

export type MapElementRef = {
  type: MapElementType
  id: string
}

export type MapElement =
  | {
      type: 'station'
      data: MapStation
    }
  | {
      type: 'hub'
      data: MapHub
    }
  | {
      type: 'asteroid'
      data: MapAsteroid
    }
  | {
      type: 'cycler'
      data: PlacedMapCycler
    }

export type MapCoordinates = {
  x: number
  y: number
}

export type MapPanelContext = {
  onClose: () => void
  /** The hub panel reads the market feed of the page, so the page loads the market once. */
  market: MarketFeed
  /** After the player sent a help crate, or was refused. */
  onHelpSent: () => void
}

export type Profile = {
  id: string
  authType: AuthType
  displayName: string
  email: string
  hasPassword: boolean
  googleLinked: boolean
  googleLinkedEmail: string
  appleLinked: boolean
  /** Empty when Apple gives none. */
  appleLinkedEmail: string
  /** Commander portrait, from 1 to `COMMANDER_PORTRAIT_COUNT`. */
  portrait: number
}
