/**
 * Inventory row shown in the station resource panel.
 */
export type InventoryRow = {
  resourceKey: string
  amount: number
}

/**
 * Building status row for station operations.
 */
export type BuildingRow = {
  id: string
  type: string
  level: number
  status: 'idle' | 'upgrading'
  upgradeFinishAt: string | null
  slotIndex: number
}

export type BuildableBuildingRow = {
  id: string
  name: string
}

export type JournalImportance = 'info' | 'important' | 'warning'
export type JournalDateRange = 'all' | '24h' | '7d' | '30d'
export type JournalEventType =
  | 'station.building.upgrade.finalize.v1'
  | 'station.mining.rig.arrived.v1'
  | 'station.mining.rig.returned.v1'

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

export type MiningOperationStatus = 'flying_to_destination' | 'mining' | 'returning'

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
  asteroidRemainingUnitsAtMiningStart: number | null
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

export type MapSnapshot = {
  worldBounds: MapWorldBounds
  stations: MapStation[]
  asteroids: MapAsteroid[]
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
 * Supported account session modes.
 */
export type SessionType = 'guest' | 'local' | 'google'

/**
 * Persisted player profile and auth payload.
 */
export type Profile = {
  id: string
  authType: SessionType
  displayName: string
  email: string
  googleLinked: boolean
  googleLinkedEmail: string
  selectedProfileImageId: string
}

/**
 * Editable account settings bound to station forms.
 */
export type SettingsForm = {
  displayName: string
  email: string
  password: string
  selectedProfileImageId: string
}
