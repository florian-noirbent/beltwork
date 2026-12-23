import type { ReactNode } from 'react'
import type {
  ActiveMiningOperationRow,
  BuildableBuildingRow,
  BuildingRow,
  FactoryJobRow,
  InventoryRow,
  ProductionOrder,
  StationStatusRow,
} from '../../../types/app'
import type { StationSlotLayout } from '../slotLayout'

export type StationSlotEntity =
  | {
      kind: 'empty_slot'
      slot: StationSlotLayout
    }
  | {
      kind: 'building_slot'
      slot: StationSlotLayout
      building: BuildingRow
      presentation: BuildingPresentation
    }

/** How a building type is shown, from the catalog: its display name and its icon. */
export type BuildingPresentation = {
  name: string
  iconPath: string
  /**
   * How large the icon is drawn on its pad, as a fraction of a full-size building
   * (`buildingIconScale`): early looks stand small in the middle of the pad, so every look keeps
   * one scale. 1 when absent.
   */
  iconScale?: number
}

export type StationSlotEntityRef = {
  slotIndex: number
}

export type StationPanelContext = {
  inventory: InventoryRow[]
  /** Every building of the station, which the construction panels read for the running job. */
  buildings: BuildingRow[]
  buildableBuildings: BuildableBuildingRow[]
  miningRigCapacity: number
  activeMiningOperations: ActiveMiningOperationRow[]
  /** The station's constraint figures of the last snapshot, or `null` before the first one. */
  stationStatus: StationStatusRow | null
  uiNowMs: number
  isActionPending: boolean
  actionError: string | null
  onBuildBuilding: (slotIndex: number, buildingType: string) => Promise<void>
  onUpgradeBuilding: (buildingId: string) => Promise<void>
  /** Cancels the running construction or upgrade of a building, with a full refund. */
  onCancelConstruction: (buildingId: string) => Promise<void>
  /** Throws up to `amount` units of a resource of the inventory away, for nothing. */
  onDiscardGoods: (resourceKey: string, amount: number) => Promise<void>
  onStartProduction: (buildingId: string, order: ProductionOrder) => Promise<void>
  onStopProduction: (buildingId: string) => Promise<void>
  onRecallMiningOperation: (operationId: string) => Promise<void>
  onGoToMap: () => void
}

export type StationPanelProps<TData> = {
  data: TData
  context: StationPanelContext
}

/**
 * Data every building panel receives for the selected building slot.
 */
export type BuildingPanelData = {
  buildingId: string
  buildingType: string
  /** Display name of the building type, from the catalog. */
  buildingName: string
  slotIndex: number
  level: number
  status: BuildingRow['status']
  /** The job of a factory building, or `null` when it has none or is not a factory. */
  factoryJob: FactoryJobRow | null
  upgradeStartedAt: BuildingRow['upgradeStartedAt']
  upgradeFinishAt: BuildingRow['upgradeFinishAt']
  nextLevel: BuildingRow['nextLevel']
}

export type BuildingPanelProps = StationPanelProps<BuildingPanelData>

export type StationEntityRenderer<TData> = {
  kind: StationSlotEntity['kind']
  getLabel: (data: TData) => string
  getTooltip: (data: TData) => ReactNode
  getHitRadius: (data: TData, scale: number) => number
  renderPanel: (props: StationPanelProps<TData>) => ReactNode
}

/**
 * Receives a renderer together with the data it was resolved for. It is generic in `TData`, so
 * the renderer can only ever be called with its own data.
 */
export type StationEntityRendererVisitor<TResult> = <TData>(
  renderer: StationEntityRenderer<TData>,
  data: TData,
) => TResult

/**
 * Resolves the renderer for a station slot and passes it, with the renderer data derived from the
 * slot, to `visit`.
 */
export type WithStationEntityRenderer = <TResult>(
  entity: StationSlotEntity,
  visit: StationEntityRendererVisitor<TResult>,
) => TResult
