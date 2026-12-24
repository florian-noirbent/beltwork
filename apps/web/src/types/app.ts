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
import type { CyclerPath } from '@beltwork/domain'
import type { MarketFeed } from '../features/market/useMarketFeed'

/**
 * View models of the web app: camelCase shapes that hooks and components use.
 *
 * API bodies are not declared here. Their types are inferred from the schemas of
 * `@beltwork/contracts`, and the `api.ts` of each feature maps the parsed bodies to these view
 * models. Fields whose values are part of the wire format (statuses, importances, event types, auth
 * types) take their type from the contracts, so a new value reaches the views at compile time.
 */

/**
 * Inventory row shown in the station resource panel.
 */
export type InventoryRow = {
  resourceKey: string
  /** Whole units held. */
  amount: number
}

/**
 * The job of a factory building (ADR-0006), as the station snapshot gives it.
 */
export type FactoryJobRow = {
  blueprintId: string
  status: StationFactoryJobStatus
  /** Why the next cycle cannot start, set only while `blocked`. */
  blockedReason: StationFactoryBlockedReason | null
  /** Number of cycles of a batch job, or `null` for a continuous job. */
  targetCycles: number | null
  cyclesCompleted: number
  /** Start of the cycle in progress, set only while `running`. */
  cycleStartedAt: string | null
  /** Finish of the cycle in progress, when its outputs arrive; set only while `running`. */
  cycleFinishAt: string | null
  /**
   * Why the station runs below full speed, the reason of the factor the job's next cycle starts
   * at, or `null` at full speed and for a completed job.
   */
  slowdownReason: StationFactorySlowdownReason | null
}

/**
 * What a player orders when starting a factory job: a blueprint, run continuously or for a number
 * of cycles from 1 to the catalog's `maxBatchCycles`.
 */
export type ProductionOrder =
  | { blueprintId: string; mode: 'continuous' }
  | { blueprintId: string; mode: 'batch'; batchCount: number }

/**
 * Whole units of one resource, such as one line of a construction cost.
 */
export type ResourceAmountRow = {
  resourceKey: string
  /** Whole units. */
  amount: number
}

/**
 * A prerequisite of a construction level that the station does not meet yet.
 */
export type UnmetPrerequisiteRow = {
  /** The building type the prerequisite requires. */
  buildingType: string
  /** The level it requires. */
  level: number
  /** The level the station has: 0 without the building or while it is under construction. */
  currentLevel: number
}

/**
 * What reaching one level of a building takes: a buildable entry (level 1) or the next level of a
 * placed building, as the station snapshot gives it.
 */
export type ConstructionLevelRow = {
  /** The resources it takes, in config order. */
  cost: ResourceAmountRow[]
  /** Whole seconds from the order to the level. */
  durationSec: number
  /** The prerequisites the station does not meet for it; the order is refused while any is listed. */
  unmetPrerequisites: UnmetPrerequisiteRow[]
}

/**
 * A station constraint stat that a building gives (ADR-0007), at its current level and at its next
 * one, in the unit its kind names: whole watts, thousandths of a heat unit per second, whole cubic
 * centimetres or a factory level.
 */
export type BuildingLevelEffectRow = {
  kind: BuildingLevelEffectKind
  /** The value at the current level, 0 while the building is under construction. */
  current: number
  /** The value at the next level. */
  next: number
}

/**
 * The level after a placed building's current one, with what reaching it takes.
 */
export type BuildingNextLevelRow = ConstructionLevelRow & {
  level: number
  /** The constraint stats the building gives, now and at `level`; empty for most buildings. */
  effects: BuildingLevelEffectRow[]
  /**
   * For a factory whose `level` is above the level that life support allows, that allowed level:
   * the upgrade is refused with `life_support_level_too_low`. `null` otherwise.
   */
  lifeSupportGateLevel: number | null
}

/**
 * A resource the station burns continuously (ADR-0007, section 6).
 */
export type BurnedResourceRow = {
  resourceKey: string
  /** Total burn rate, in millionths of a unit per millisecond. */
  rateMillionthsPerMs: number
  /** The station holds none of it, so its consumers are dry. */
  dry: boolean
  /**
   * When it runs dry at this rate if nothing else takes or adds it. `null` while dry, and for an
   * instant too far for a timestamp (after the year 9999).
   */
  dryAt: string | null
}

/**
 * The station's constraint figures at the instant of the snapshot (ADR-0007), as the API computed
 * them.
 */
export type StationStatusRow = {
  power: { generationW: number; demandW: number; factorPermille: number }
  heat: { productionMhps: number; dissipationMhps: number; factorPermille: number }
  storage: { usedCm3: number; capacityCm3: number; overCapacity: boolean }
  burnedResources: BurnedResourceRow[]
  lifeSupportDry: boolean
  /** The station efficiency factor in thousandths: a cycle starting now runs at this share. */
  efficiencyPermille: number
  /** Why `efficiencyPermille` is below 1000, or `null` at full speed. */
  slowdownReason: StationFactorySlowdownReason | null
  /** The highest level that life support allows a factory, 0 without built life support. */
  allowedFactoryLevel: number
}

/**
 * Building status row for station operations.
 */
export type BuildingRow = {
  id: string
  type: string
  level: number
  status: StationBuildingStatus
  /** Start of the running construction or upgrade, or `null` while the building is idle. */
  upgradeStartedAt: string | null
  /** Finish of the running construction or upgrade, or `null` while the building is idle. */
  upgradeFinishAt: string | null
  slotIndex: number
  /** The job of a factory building, or `null` when it has none. */
  factoryJob: FactoryJobRow | null
  /**
   * The level after `level`: while the building is constructing or upgrading, the level it is
   * reaching (its cost was taken at the order), otherwise the level an upgrade would start. `null`
   * at the building's maximum level and for a building type the game config no longer has.
   */
  nextLevel: BuildingNextLevelRow | null
}

/**
 * A building type the station can order in an empty slot, with what its construction (level 1)
 * takes.
 */
export type BuildableBuildingRow = ConstructionLevelRow & {
  id: string
  name: string
}

export type JournalEventRow = {
  id: string
  eventType: string
  importance: JournalImportance
  description: string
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
  phaseStartedAt: string
  phaseFinishAt: string | null
  returnOriginProgress: number | null
  quantity: number
  quantityTarget: number
  cargoCapacity: number
  estimatedAsteroidRemainingUnits: number | null
  /** Units the asteroid had left just after this launch's reservation (ADR-0010). */
  asteroidRemainingUnitsAtLaunch: number | null
  /** Units the rig mines in one minute, fixed at launch (roadmap item `P5-02`). */
  miningRateUnitsPerMin: number
  /** One-way flight time between the station and the asteroid, fixed at launch, in milliseconds. */
  travelMs: number
}

/** The rig of the station's mining docks: what it carries and how fast it flies. */
export type MiningRigRow = {
  /** Units the rig carries at most. */
  cargoUnits: number
  /** Flight speed in map units per minute. */
  moveSpeedUnitsPerMin: number
}

/**
 * Asteroid entry available for mining selection.
 */
export type AsteroidRow = {
  id: string
  templateId: string
  distanceFromStation: number
  remainingUnits: number
  isDepleted: boolean
}

export type MapStation = {
  id: string
  name: string
  x: number
  y: number
  /** The station's visual tier (`station_tiers` of `gameconfig/buildings.json`), cosmetic. */
  tier: number
}

/**
 * A trading hub on the map (decision D10): who runs it and where it stands. Its stocks and prices
 * come from the market feed (`GET /v1/hubs`), not from the map.
 */
export type MapHub = {
  id: string
  name: string
  operator: HubOperator
  x: number
  y: number
}

export type MapAsteroid = {
  id: string
  x: number
  y: number
  isScanned: boolean
  /** Whether the asteroid lies within the player's scan area (`MapSnapshot.scanArea`). */
  inScanRange: boolean
  name?: string
  yieldMultiplier?: number
  composition?: Record<string, number>
  templateId?: string
  scannedRemainingUnits?: number
  scannedAt?: string
}

export type MapWorldBounds = {
  minX: number
  maxX: number
  minY: number
  maxY: number
}

/**
 * A rectangle of the map to load, in integer map units, bounds included. It has the shape of
 * `MapWorldBounds`; `fetchMapSnapshot` sends it as the `bbox` query parameter of `GET /v1/map`.
 */
export type MapArea = MapWorldBounds

/**
 * Where the player's station can scan (decision D18): the disk of radius `rangeUnits` around the
 * station at (`x`, `y`), its edge included.
 */
export type MapScanArea = {
  x: number
  y: number
  rangeUnits: number
}

/**
 * The Aldrin Cycler of the current contract week (ADR-0011, section 2): the id of its week, the
 * week's times in epoch milliseconds and the stored path. It holds no position: the cycler is at
 * `path.entry` at `opensAtMs`, at `path.exit` at `closesAtMs`, and moves at constant speed in
 * between, so the map computes where it is with `cyclerPosition` of `@beltwork/domain`.
 */
export type MapCycler = {
  /** The id of the contract week, which identifies the cycler on the map. */
  id: string
  opensAtMs: number
  closesAtMs: number
  path: CyclerPath
}

/** The cycler placed at an instant of its week, as the map draws and selects it. */
export type PlacedMapCycler = MapCycler & MapCoordinates

export type MapSnapshot = {
  worldBounds: MapWorldBounds
  stations: MapStation[]
  /** The trading hubs, in the order of `gameconfig/hubs.json`. */
  hubs: MapHub[]
  asteroids: MapAsteroid[]
  /** The player's scan area, or `null` without a station or a built scanner. */
  scanArea: MapScanArea | null
  /** The cycler of the current week, or `null` when the API has none (`mapCyclerSchema`). */
  cycler: MapCycler | null
}

/**
 * The player's station, as returned by `GET /v1/station` and by every station command.
 */
export type StationSnapshot = {
  id: string
  x: number
  y: number
  inventory: InventoryRow[]
  buildings: BuildingRow[]
  buildableBuildings: BuildableBuildingRow[]
  miningRigCapacity: number
  /**
   * Units a rig launched now mines in one minute before the asteroid's yield multiplier, or `null`
   * without built mining docks (`launchMiningRateUnitsPerMin` adds the yield multiplier).
   */
  docksMiningRateUnitsPerMin: number | null
  /** The rig the docks send out, or `null` without built mining docks. */
  miningRig: MiningRigRow | null
  activeMiningOperations: ActiveMiningOperationRow[]
  /** The station's constraint figures. */
  status: StationStatusRow
  /**
   * The instant at which the station next changes without a command (ISO 8601), when what the
   * snapshot shows goes stale, or `null` when nothing will change without a command.
   */
  nextChangeAt: string | null
  /** The station's visual tier and its name, which pick its image (cosmetic, ADR-0005). */
  tier: { tier: number; name: string }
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

export type MapSelection = MapElementRef

export type MapCoordinates = {
  x: number
  y: number
}

export type MapPanelContext = {
  onClose: () => void
  /**
   * The market feed of the map page (`useMarketFeed`): the hubs with their price estimates, the
   * player's Trade Dock and trips. The hub panel reads it, so the page loads the market once.
   */
  market: MarketFeed
}

/**
 * Persisted player profile and auth payload.
 */
export type Profile = {
  id: string
  authType: AuthType
  displayName: string
  email: string
  googleLinked: boolean
  googleLinkedEmail: string
  /** Commander portrait, from 1 to `COMMANDER_PORTRAIT_COUNT`. */
  portrait: number
}

/**
 * Editable account settings bound to station forms.
 */
export type SettingsForm = {
  displayName: string
  email: string
  password: string
  /** The commander portrait picked on the account page. */
  portrait: number
}
