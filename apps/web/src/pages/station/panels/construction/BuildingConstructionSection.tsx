import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useId } from 'react'
import type { BuildingPanelData, StationPanelContext } from '../types'
import { BlockerNotice } from './BlockerNotice'
import { assessConstructionOrder, formatConstructionDuration } from './constructionOrder'
import { ConstructionProgress } from './ConstructionProgress'
import { CostList } from './CostList'
import { LevelEffectList } from './LevelEffectList'
import { WaitingBuildList } from './WaitingBuildList'

type BuildingConstructionSectionProps = {
  data: Omit<BuildingPanelData, 'buildingName' | 'factoryJob'>
  context: StationPanelContext
}

export function BuildingConstructionSection({ data, context }: BuildingConstructionSectionProps) {
  const isRunning = data.status !== 'idle'
  const { capacity, jobs } = context.constructionQueue
  return (
    <>
      {isRunning ? (
        <ConstructionProgress
          key={`${data.buildingId}-${data.upgradeStartedAt}`}
          building={data}
          targetLevel={data.level + 1}
          isCancelDisabled={context.isActionPending}
          onCancel={() => {
            void context.onCancelConstruction(data.buildingId)
          }}
        />
      ) : null}
      <WaitingBuildList context={context} />
      {!isRunning || capacity > 0 ? (
        <NextLevel
          data={data}
          context={context}
          hasJob={isRunning || jobs.some((job) => job.buildingId === data.buildingId)}
        />
      ) : null}
    </>
  )
}

/** `hasJob` when an upgrade of this building runs or waits. */
function NextLevel({
  data,
  context,
  hasJob,
}: BuildingConstructionSectionProps & { hasJob: boolean }) {
  if (data.nextLevel === null) {
    return hasJob ? null : (
      <p className="m-0 rounded-md border border-slate-400/30 bg-slate-900/55 p-3 text-sm text-slate-300">
        <Trans>Maximum level reached.</Trans>
      </p>
    )
  }

  return (
    <NextLevelCard
      buildingId={data.buildingId}
      buildingType={data.buildingType}
      nextLevel={data.nextLevel}
      context={context}
    />
  )
}

/**
 * A click anywhere on the card starts the upgrade, as on a `BuildableBuildingItem`. The button lies
 * under the content and not around it, since a button may not hold a list.
 */
function NextLevelCard({
  buildingId,
  buildingType,
  nextLevel,
  context,
}: {
  buildingId: string
  buildingType: string
  nextLevel: NonNullable<BuildingPanelData['nextLevel']>
  context: StationPanelContext
}) {
  const detailsId = useId()
  const { blockers, canOrder, costLines, joinsQueue } = assessConstructionOrder(
    nextLevel,
    context.inventory,
    context,
  )
  const hasUnmetRequirement = blockers.some(
    ({ kind }) => kind === 'prerequisites_not_met' || kind === 'life_support_gate',
  )
  const title = joinsQueue
    ? t`Add upgrade to level ${nextLevel.level} to the queue`
    : context.isActionPending
      ? t`Upgrading...`
      : t`Upgrade to level ${nextLevel.level}`
  const isDisabled = context.isActionPending || !canOrder

  return (
    <section aria-label={t`Next level`} className="bw-press-card relative text-sm">
      <button
        type="button"
        aria-label={title}
        aria-describedby={detailsId}
        data-guide={`upgrade upgrade:${buildingType}`}
        disabled={isDisabled}
        className="absolute inset-0 cursor-pointer rounded-md border border-sky-300/40 bg-sky-400/10 transition hover:bg-sky-400/20 active:bg-sky-400/30 disabled:cursor-not-allowed disabled:border-slate-400/30 disabled:bg-slate-900/55"
        onClick={() => {
          void context.onUpgradeBuilding(buildingId, joinsQueue)
        }}
      />
      <div id={detailsId} className="pointer-events-none relative grid gap-2 p-3">
        <div className="flex items-center gap-2">
          <span
            className={`min-w-0 flex-1 leading-tight font-medium ${isDisabled ? 'text-slate-300' : 'text-sky-50'}`}
          >
            {title}
          </span>
          <span className="shrink-0 text-xs text-slate-300">
            <span className="sr-only">
              <Trans>Duration:</Trans>{' '}
            </span>
            {formatConstructionDuration(nextLevel.durationSec)}
          </span>
        </div>
        <LevelEffectList effects={nextLevel.effects} />
        {hasUnmetRequirement ? null : <CostList lines={costLines} />}
        {blockers.map((blocker) => (
          <BlockerNotice key={blocker.kind} blocker={blocker} />
        ))}
      </div>
    </section>
  )
}
