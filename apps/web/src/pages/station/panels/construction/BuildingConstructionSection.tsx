import type { BuildingPanelData, StationPanelContext } from '../types'
import { assessConstructionOrder } from './constructionOrder'
import { ConstructionProgress } from './ConstructionProgress'
import { ConstructionRequirements } from './ConstructionRequirements'
import { LevelEffectList } from './LevelEffectList'

type BuildingConstructionSectionProps = {
  data: Omit<BuildingPanelData, 'buildingType' | 'buildingName' | 'factoryJob'>
  context: StationPanelContext
}

/**
 * The construction part of a building panel: the running construction or upgrade with its
 * countdown and its cancel action, the maximum level, or the next level with what it changes for
 * the station's constraints, its cost, duration, prerequisites, life support gate and the upgrade
 * action, which is enabled only when nothing blocks the order.
 */
export function BuildingConstructionSection({ data, context }: BuildingConstructionSectionProps) {
  if (data.status !== 'idle') {
    return (
      <ConstructionProgress
        key={`${data.buildingId}-${data.upgradeStartedAt}`}
        building={data}
        targetLevel={data.level + 1}
        isCancelDisabled={context.isActionPending}
        onCancel={() => {
          void context.onCancelConstruction(data.buildingId)
        }}
      />
    )
  }

  if (data.nextLevel === null) {
    return (
      <p className="m-0 rounded-md border border-slate-400/30 bg-slate-900/55 p-3 text-sm text-slate-300">
        Maximum level reached.
      </p>
    )
  }

  const { nextLevel } = data
  const assessment = assessConstructionOrder(nextLevel, context.inventory, context.buildings)

  return (
    <section
      aria-label="Next level"
      className="grid gap-2 rounded-md border border-slate-400/30 bg-slate-900/55 p-3 text-sm text-slate-100"
    >
      <p className="m-0 text-slate-200">
        Next level: {data.level} {'->'} {nextLevel.level}
      </p>
      <LevelEffectList effects={nextLevel.effects} />
      <ConstructionRequirements durationSec={nextLevel.durationSec} assessment={assessment} />
      <button
        type="button"
        disabled={context.isActionPending || !assessment.canOrder}
        className="rounded-md border border-slate-300/20 bg-slate-800/75 px-3 py-2 text-sm text-slate-100 transition hover:bg-slate-700/80 disabled:cursor-not-allowed disabled:opacity-60"
        onClick={() => {
          void context.onUpgradeBuilding(data.buildingId)
        }}
      >
        {context.isActionPending ? 'Upgrading...' : `Upgrade to level ${nextLevel.level}`}
      </button>
    </section>
  )
}
