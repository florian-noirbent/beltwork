import { plural, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { EmptyState } from '../../components/feedback/StateMessages'
import { ProgressBar } from '../../components/ProgressBar'
import { stationSectionWrapperClassName } from '../../components/styles'
import { useCatalog } from '../../features/catalog/useCatalog'
import type { ContractsSnapshot, ContractView } from '../../features/contracts/contractModels'
import { contractState, weekTimeLeftMs } from '../../features/contracts/contractStatus'
import { cyclerReach } from '../../features/contracts/cyclerReach'
import { CONTRACT_BOARDS_PATH } from '../../features/leaderboard/leaderboardLinks'
import type { MarketSnapshot } from '../../features/market/marketModels'
import { formatCredits } from '../../features/wallet/creditsFormat'
import { useNowMs } from '../../hooks/useNowMs'
import { formatDayTime, formatDurationMs, formatRate, formatUnits } from '../market/marketFormat'
import { ContractBoardRows } from './ContractBoardRows'
import { forContractIssuer } from './contractFormat'
import { DeliverySection } from './DeliverySection'

type ContractCardProps = {
  contract: ContractView
  snapshot: ContractsSnapshot
  /** `null` while it loads. */
  market: MarketSnapshot | null
  onCommitted: () => void
}

/** How often the times of the card move. */
const CLOCK_TICK_MS = 1_000

/** A contract of the current week: its terms, the delivery form, and who leads it. */
export function ContractCard({ contract, snapshot, market, onCommitted }: ContractCardProps) {
  const { resources } = useCatalog()
  const nowMs = useNowMs(true, CLOCK_TICK_MS)
  const { week, station } = snapshot
  const reach = useMemo(
    () => (station === null ? null : cyclerReach(week, station, nowMs)),
    [week, station, nowMs],
  )
  const name = resources.name(contract.resourceId)
  const state = contractState(contract, week, nowMs)

  return (
    <article
      aria-label={t`Contract for ${name}`}
      className={`${stationSectionWrapperClassName} gap-x-8 gap-y-4 lg:grid-cols-2`}
    >
      <div className="relative grid min-w-0 content-start gap-3">
        <header className="flex items-center gap-3">
          <img
            src={resources.iconPath(contract.resourceId)}
            alt=""
            className="bw-icon-tile size-11 shrink-0"
          />
          <div className="mr-auto min-w-0">
            <h2 className="m-0 truncate font-display text-lg font-medium text-slate-50">{name}</h2>
            <p className="m-0 text-xs text-slate-300">
              {forContractIssuer(snapshot.issuers, contract.hubId)}
            </p>
          </div>
          <p className="m-0 shrink-0 text-right">
            <span className="block text-base font-medium text-amber-100 tabular-nums">
              {formatCredits(contract.rewardPerUnitCredits)}
            </span>
            <span className="block text-xs text-slate-300">
              <Trans>per unit</Trans>
            </span>
          </p>
        </header>

        <div className="grid gap-1 text-xs text-slate-300">
          <ProgressBar
            progress={contract.committedUnits / contract.demandUnits}
            colorClassName={state === 'filled' ? 'bg-emerald-400' : 'bg-sky-400'}
            label={t`Progress of ${name}`}
            ownProgress={(contract.contribution?.units ?? 0) / contract.demandUnits}
          />
          <p className="m-0 flex flex-wrap justify-between gap-x-4">
            <span>
              <Trans>
                {formatUnits(contract.committedUnits)} / {formatUnits(contract.demandUnits)} units
              </Trans>
            </span>
            {contract.contribution === null ? null : (
              <span className="text-amber-200">
                <Trans>You: {formatUnits(contract.contribution.units)}</Trans>
              </span>
            )}
            <span>
              {state === 'filled'
                ? contract.filledAtMs === null
                  ? t`Filled`
                  : t`Filled ${formatDayTime(contract.filledAtMs)}`
                : state === 'open'
                  ? t`Closes in ${formatDurationMs(weekTimeLeftMs(week, nowMs))}`
                  : t`Closed`}
            </span>
          </p>
        </div>

        {state === 'open' ? (
          <DeliverySection
            contract={contract}
            snapshot={snapshot}
            reach={reach}
            market={market}
            nowMs={nowMs}
            onCommitted={onCommitted}
          />
        ) : null}
      </div>

      <section aria-label={t`Leaderboard of ${name}`} className="grid min-w-0 content-start gap-2">
        <p className="m-0 flex flex-wrap items-baseline justify-between gap-x-4 text-xs text-slate-300">
          <span>
            {t`${plural(contract.reputationBonusPlaces, { one: 'The top player gets', other: 'The top # get' })}`}{' '}
            <span className="text-amber-200">
              <Trans>+{formatRate(snapshot.reputationBonusPermille / 1000)} reputation</Trans>
            </span>
          </span>
          <Link to={CONTRACT_BOARDS_PATH} className="text-sky-200 underline">
            {contract.totalContributors === 0
              ? t`Past contracts`
              : t`${plural(contract.totalContributors, { one: 'All # player', other: 'All # players' })}`}
          </Link>
        </p>
        <Board contract={contract} />
      </section>
    </article>
  )
}

function Board({ contract }: { contract: ContractView }) {
  const { contribution, leaderboardTop: top, reputationBonusPlaces } = contract
  if (top.length === 0) {
    return (
      <EmptyState>
        <Trans>No delivery yet.</Trans>
      </EmptyState>
    )
  }
  const own =
    contribution === null || top.some((row) => row.isOwn)
      ? []
      : [{ ...contribution, displayName: null, isOwn: true }]
  return <ContractBoardRows rows={[...top, ...own]} bonusPlaces={reputationBonusPlaces} />
}
