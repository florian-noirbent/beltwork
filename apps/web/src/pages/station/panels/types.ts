import type { ReactNode } from 'react'
import type {
  ActiveMiningOperationRow,
  BuildableBuildingRow,
  BuildingRow,
  FactoryJobRow,
  InventoryRow,
  ProductionOrder,
  StationSnapshot,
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

type BuildingPresentation = {
  name: string
  iconPath: string
  /** As a fraction of a full-size building (`buildingIconScale`). 1 when absent. */
  iconScale?: number
}

export type StationPanelContext = {
  inventory: InventoryRow[]
  /** The construction panels look for the running job in it. */
  buildings: BuildingRow[]
  buildableBuildings: BuildableBuildingRow[]
  /** The type a link to the station page asked for, which the station does not have yet. */
  missingBuildingType: string | null
  miningRigCapacity: number
  activeMiningOperations: ActiveMiningOperationRow[]
  constructionQueue: StationSnapshot['constructionQueue']
  miningQueue: StationSnapshot['miningQueue']
  /** `null` before the first snapshot. */
  stationStatus: StationStatusRow | null
  isActionPending: boolean
  actionError: string | null
  /** With `queue`, the job waits behind the running one. */
  onBuildBuilding: (slotIndex: number, buildingType: string, queue: boolean) => Promise<void>
  onUpgradeBuilding: (buildingId: string, queue: boolean) => Promise<void>
  /** With a full refund. */
  onCancelConstruction: (buildingId: string) => Promise<void>
  /** With a full refund. */
  onCancelWaitingBuild: (jobId: string) => Promise<void>
  onCancelWaitingTrip: (tripId: string) => Promise<void>
  /** Throws up to `amount` units away, for nothing. */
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

export type BuildingPanelData = {
  buildingId: string
  buildingType: string
  buildingName: string
  slotIndex: number
  level: number
  status: BuildingRow['status']
  /** `null` when the building has none or is not a factory. */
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
  renderPanel: (props: StationPanelProps<TData>) => ReactNode
}

/** Generic in `TData`, so the renderer can only ever be called with its own data. */
type StationEntityRendererVisitor<TResult> = <TData>(
  renderer: StationEntityRenderer<TData>,
  data: TData,
) => TResult

export type WithStationEntityRenderer = <TResult>(
  entity: StationSlotEntity,
  visit: StationEntityRendererVisitor<TResult>,
) => TResult
