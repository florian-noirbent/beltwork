import { useCatalog } from '../../../../features/catalog/useCatalog'
import { BuildingPanelShell } from '../BuildingPanelShell'
import type { BuildingPanelProps } from '../types'
import { FactoryJobCard } from './FactoryJobCard'
import { FactorySpeedNotice } from './FactorySpeedNotice'
import { blueprintOptions, defaultBlueprintId, factorySpeedIssues } from './factoryPanelModel'
import { ProductionOrderForm } from './ProductionOrderForm'

/**
 * Panel of every factory building (refinery, assembler; `buildingPanels.tsx`): the current job with its cycle progress and
 * stop button, why the factory is not at full speed, and the order of a new job. One blueprint
 * runs at a time (roadmap section 2.2), so starting a new job replaces the current one.
 */
export function FactoryPanel({ data, context }: BuildingPanelProps) {
  const catalog = useCatalog()
  const job = data.factoryJob
  const options = blueprintOptions(catalog.blueprints.all, data.buildingType, data.level)
  const issues = job
    ? factorySpeedIssues(job, catalog.blueprints.get(job.blueprintId), context.inventory)
    : []

  return (
    <BuildingPanelShell data={data} context={context}>
      <FactoryJobCard
        job={job}
        nowMs={context.uiNowMs}
        isActionPending={context.isActionPending}
        onStop={() => {
          void context.onStopProduction(data.buildingId)
        }}
      />
      <FactorySpeedNotice issues={issues} isCycleRunning={job?.status === 'running'} />
      <ProductionOrderForm
        key={data.buildingId}
        options={options}
        initialBlueprintId={defaultBlueprintId(options, job)}
        maxBatchCycles={catalog.maxBatchCycles}
        inventory={context.inventory}
        replacesJob={job !== null && job.status !== 'completed'}
        isActionPending={context.isActionPending}
        onStart={(order) => {
          void context.onStartProduction(data.buildingId, order)
        }}
      />
    </BuildingPanelShell>
  )
}
