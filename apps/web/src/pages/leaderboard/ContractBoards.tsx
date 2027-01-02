import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { EmptyState, ErrorState, LoadingState } from '../../components/feedback/StateMessages'
import { stationCardClassName, stationFieldClassName } from '../../components/styles'
import { contractWeekParam, pastWeekOpenings } from '../../features/contracts/contractLinks'
import { useContractsFeed } from '../../features/contracts/useContractsFeed'
import { useNowMs } from '../../hooks/useNowMs'
import { forContractIssuer } from '../contracts/contractFormat'
import { FullBoard } from '../contracts/FullBoard'

type ContractBoardsProps = {
  /** The UTC date of a past week, or `null` for the current week. */
  week: string | null
  /** With the UTC date of a past week, or `null` for the current week. */
  onSelectWeek: (week: string | null) => void
}

const CURRENT_WEEK_VALUE = 'current'

/** Who filled the contracts of a week. */
export function ContractBoards({ week, onSelectWeek }: ContractBoardsProps) {
  const pastWeeks = pastWeekOpenings(useNowMs(true, 60_000)).map(contractWeekParam)
  const options = week === null || pastWeeks.includes(week) ? pastWeeks : [week, ...pastWeeks]
  return (
    <div className={`${stationCardClassName} grid gap-4 p-4`}>
      <select
        aria-label={t`Week`}
        value={week ?? CURRENT_WEEK_VALUE}
        onChange={({ target }) =>
          onSelectWeek(target.value === CURRENT_WEEK_VALUE ? null : target.value)
        }
        className={`${stationFieldClassName} mb-0! justify-self-start`}
      >
        <option value={CURRENT_WEEK_VALUE}>
          <Trans>This week</Trans>
        </option>
        {options.map((value) => (
          <option key={value} value={value}>
            <Trans>Week of {value}</Trans>
          </option>
        ))}
      </select>
      {/* The key keeps the boards of one week from showing as another's. */}
      <WeekBoards key={week} week={week} />
    </div>
  )
}

function WeekBoards({ week }: { week: string | null }) {
  const { status, snapshot, refresh } = useContractsFeed(week)
  if (status === 'error') {
    return <ErrorState message={t`The contracts could not be loaded.`} onRetry={refresh} />
  }
  if (status === 'loading') {
    return (
      <LoadingState>
        <Trans>Loading the contracts...</Trans>
      </LoadingState>
    )
  }
  if (snapshot === null || snapshot.contracts.length === 0) {
    return (
      <EmptyState>
        <Trans>No contract that week.</Trans>
      </EmptyState>
    )
  }
  return snapshot.contracts.map((contract) => (
    <FullBoard
      key={contract.id}
      contract={contract}
      issuer={forContractIssuer(snapshot.issuers, contract.hubId)}
      isCurrentWeek={week === null}
    />
  ))
}
