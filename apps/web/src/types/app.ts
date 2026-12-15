import type {
  AuthType,
  JournalDateRange,
  JournalEventType,
  JournalImportance,
  MiningOperationStatus,
  StationBuildingStatus,
} from '@beltwork/contracts'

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
}

export type BuildableBuildingRow = {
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
}

export type MapAsteroid = {
  id: string
  x: number
  y: number
  isScanned: boolean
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

export type MapSnapshot = {
  worldBounds: MapWorldBounds
  stations: MapStation[]
  asteroids: MapAsteroid[]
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
  activeMiningOperations: ActiveMiningOperationRow[]
}

export type MapElementType = 'station' | 'asteroid'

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
      type: 'asteroid'
      data: MapAsteroid
    }

export type MapSelection = MapElementRef

export type MapCoordinates = {
  x: number
  y: number
}

export type MapPanelContext = {
  onClose: () => void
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
}

/**
 * Editable account settings bound to station forms.
 */
export type SettingsForm = {
  displayName: string
  email: string
  password: string
}
