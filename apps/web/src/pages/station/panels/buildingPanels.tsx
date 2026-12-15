import type { ComponentType } from 'react'
import { FactoryPanel } from './factory/FactoryPanel'
import { FusionReactorPanel } from './FusionReactorPanel'
import { LifeSupportPanel } from './LifeSupportPanel'
import { MiningDocksPanel } from './MiningDocksPanel'
import { RadiatorsPanel } from './RadiatorsPanel'
import { ScannerSurveyPanel } from './ScannerSurveyPanel'
import { StoragePanel } from './StoragePanel'
import { TradeDockPanel } from './TradeDockPanel'
import type { BuildingPanelProps } from './types'
import { UnknownBuildingPanel } from './UnknownBuildingPanel'

type BuildingPanelComponent = ComponentType<BuildingPanelProps>

const buildingPanelByType: Partial<Record<string, BuildingPanelComponent>> = {
  fusion_reactor: FusionReactorPanel,
  life_support: LifeSupportPanel,
  radiators: RadiatorsPanel,
  mining_docks: MiningDocksPanel,
  scanner_survey: ScannerSurveyPanel,
  refinery: FactoryPanel,
  assembler: FactoryPanel,
  storage: StoragePanel,
  trade_dock: TradeDockPanel,
}

export function renderBuildingPanel(props: BuildingPanelProps) {
  const PanelComponent = buildingPanelByType[props.data.buildingType] ?? UnknownBuildingPanel
  return <PanelComponent {...props} />
}
