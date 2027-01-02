import { plural, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import type {
  NetWorthLeaderboardEntry,
  NetWorthLeaderboardResponse,
  OwnNetWorthEntry,
} from '@beltwork/contracts'
import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { CountedAmount } from '../components/effects/CountedAmount'
import { readLastRank, saveLastRank } from '../features/leaderboard/lastVisit'
import {
  CONTRACT_BOARDS_PATH,
  CONTRACTS_VIEW,
  LEADERBOARD_PATH,
  LEADERBOARD_STATION_PARAM,
  LEADERBOARD_VIEW_PARAM,
  LEADERBOARD_WEEK_PARAM,
} from '../features/leaderboard/leaderboardLinks'
import { useLeaderboard } from '../features/leaderboard/useLeaderboard'
import { mapStationPath } from '../features/station/mapLinks'
import {
  stationButtonClassName,
  stationCardClassName,
  stationSectionTitleClassName,
} from '../components/styles'
import { EmptyState, ErrorState, LoadingState } from '../components/feedback/StateMessages'
import { ContractBoards } from './leaderboard/ContractBoards'
import { formatUnits } from './market/marketFormat'
import { dateLocale } from '../i18n/format'

const rowClassName =
  'grid grid-cols-[4rem_1fr_auto] items-center gap-3 rounded-lg px-2 py-1.5 transition-colors duration-150'

function rowToneClassName(isOwn: boolean, isFocused: boolean): string {
  if (isFocused) {
    return 'bg-amber-400/12 text-amber-50 ring-1 ring-amber-300/50'
  }
  return isOwn
    ? 'bg-sky-400/12 text-sky-50 ring-1 ring-sky-300/25'
    : 'text-slate-200 hover:bg-slate-700/25'
}

/** Outside the component, so it runs once when the row appears. */
function scrollToRow(row: HTMLLIElement | null) {
  row?.scrollIntoView?.({ block: 'center' })
}

const medalClassNames: Record<number, string> = {
  1: 'bg-amber-400/20 text-amber-200 ring-1 ring-amber-300/50 shadow-[0_0_12px_rgb(242_182_94/0.35)]',
  2: 'bg-slate-300/15 text-slate-100 ring-1 ring-slate-200/40',
  3: 'bg-amber-700/30 text-amber-200 ring-1 ring-amber-600/50',
}

/** Opens the map on the station, unless the map hides it. */
function BoardRow({ entry, isFocused }: { entry: NetWorthLeaderboardEntry; isFocused: boolean }) {
  const { rank, display_name: name, is_own: isOwn, station_id: stationId } = entry
  const className = `${rowClassName} ${rowToneClassName(isOwn, isFocused)}`
  const cells = (
    <>
      <span
        className={`justify-self-start rounded-full px-2 py-0.5 text-xs font-medium tabular-nums ${medalClassNames[rank] ?? 'text-slate-300'}`}
      >
        #{rank}
      </span>
      <span className="truncate">{isOwn ? t`${name} (you)` : name}</span>
      <span className="text-right tabular-nums">{formatUnits(entry.score)}</span>
    </>
  )
  return (
    <li aria-current={isOwn ? 'true' : undefined} ref={isFocused ? scrollToRow : undefined}>
      {stationId === null ? (
        <div className={className}>{cells}</div>
      ) : (
        <Link
          to={mapStationPath(stationId)}
          title={t`Show on the map`}
          className={`${className} no-underline`}
        >
          {cells}
        </Link>
      )}
    </li>
  )
}

/** After the page has slid in. */
const COUNT_DELAY_MS = 200

function OwnBreakdown({ own }: { own: OwnNetWorthEntry }) {
  const { rank } = own
  const stationId = own.station_id
  const [lastRank] = useState(() => (stationId === null ? null : readLastRank(stationId)))
  const ranksGained = lastRank === null ? 0 : lastRank - rank
  useEffect(() => {
    if (stationId !== null) {
      saveLastRank(stationId, rank)
    }
  }, [stationId, rank])
  const { belt, mars, moon } = own.reputation
  const parts: Array<[string, number]> = [
    [t`Credits (wallet and in transit)`, own.credits],
    [t`Inventory`, own.inventory_credits],
    [t`Goods on freighters`, own.freighter_cargo_credits],
    [t`Buildings`, own.buildings_credits],
    [
      t`Reputation (Mars ${formatUnits(mars)}, Moon ${formatUnits(moon)}, Belt ${formatUnits(belt)})`,
      own.reputation_score,
    ],
  ]
  return (
    <section aria-label={t`Your score`} className={`${stationCardClassName} grid gap-2 p-4`}>
      <h2 className={stationSectionTitleClassName}>
        <Trans>Your score</Trans>
      </h2>
      <p className="flex flex-wrap items-baseline gap-x-2 text-slate-200">
        <span>
          <Trans>
            Rank #{own.rank} with{' '}
            <CountedAmount amount={own.score} format={formatUnits} countsAfterMs={COUNT_DELAY_MS} />
          </Trans>
        </span>
        {ranksGained === 0 ? null : (
          <span
            className={`animate-item-in text-sm ${ranksGained > 0 ? 'font-medium text-emerald-300' : 'text-slate-400'}`}
            style={{ animationDelay: `${COUNT_DELAY_MS + 600}ms` }}
          >
            {ranksGained > 0
              ? t`${plural(ranksGained, { one: 'Up # rank since your last visit', other: 'Up # ranks since your last visit' })}`
              : t`${plural(-ranksGained, { one: 'Down # rank since your last visit', other: 'Down # ranks since your last visit' })}`}
          </span>
        )}
      </p>
      <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm text-slate-300">
        {parts.map(([label, points]) => (
          <div key={label} className="contents">
            <dt>{label}</dt>
            <dd className="text-right tabular-nums">{formatUnits(points)}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

/** The rows to show under the top: the player's own and the one asked for, in rank order. */
function entriesBelowTop({
  entries,
  own,
  focus,
}: NetWorthLeaderboardResponse): NetWorthLeaderboardEntry[] {
  const below: NetWorthLeaderboardEntry[] = []
  if (own !== null && !entries.some((entry) => entry.is_own)) {
    below.push({
      rank: own.rank,
      station_id: own.station_id,
      display_name: own.display_name,
      score: own.score,
      is_own: true,
    })
  }
  const isShown = (entry: NetWorthLeaderboardEntry) => entry.station_id === focus?.station_id
  if (focus !== null && !entries.some(isShown) && !below.some(isShown)) {
    below.push(focus)
  }
  return below.sort((a, b) => a.rank - b.rank)
}

function boardSummary({ player_count, computed_at }: NetWorthLeaderboardResponse): string {
  const computedAt = new Date(computed_at).toLocaleTimeString(dateLocale())
  return t`${plural(player_count, { one: '# commander', other: '# commanders' })}, computed at ${computedAt}`
}

function Board({
  board,
  focusStationId,
}: {
  board: NetWorthLeaderboardResponse
  focusStationId: string | null
}) {
  if (board.entries.length === 0) {
    return (
      <EmptyState>
        <Trans>No station is on the board yet.</Trans>
      </EmptyState>
    )
  }
  const below = entriesBelowTop(board)
  const isFocused = (entry: NetWorthLeaderboardEntry) =>
    focusStationId !== null && entry.station_id === focusStationId
  return (
    <ol aria-label={t`Score ranking`} className="bw-stagger grid gap-1">
      {board.entries.map((entry, index) => (
        <BoardRow key={`${entry.rank}-${index}`} entry={entry} isFocused={isFocused(entry)} />
      ))}
      {below.length > 0 ? (
        <li aria-hidden="true" className="px-2 text-slate-400">
          …
        </li>
      ) : null}
      {below.map((entry) => (
        <BoardRow key={entry.is_own ? 'own' : 'focus'} entry={entry} isFocused={isFocused(entry)} />
      ))}
    </ol>
  )
}

const viewLinkClassName =
  'rounded-full px-4 py-1.5 text-sm text-slate-200 no-underline transition-colors duration-200 hover:text-slate-50 aria-[current]:bg-slate-700 aria-[current]:text-slate-50'

/**
 * Route `/leaderboard`: the scores, or with `?view=contracts` who filled the contracts of a week
 * (`?week=<YYYY-MM-DD>` for a past one).
 */
export function LeaderboardPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const showsContracts = searchParams.get(LEADERBOARD_VIEW_PARAM) === CONTRACTS_VIEW
  const selectWeek = (week: string | null) =>
    setSearchParams({
      [LEADERBOARD_VIEW_PARAM]: CONTRACTS_VIEW,
      ...(week === null ? {} : { [LEADERBOARD_WEEK_PARAM]: week }),
    })

  return (
    <section
      aria-label={t`Leaderboard page`}
      className="grid min-h-0 content-start gap-4 overflow-y-auto"
    >
      <h1 className="sr-only">
        <Trans>Leaderboard</Trans>
      </h1>
      <nav
        aria-label={t`Leaderboards`}
        className="bw-glass flex gap-1 justify-self-start rounded-full p-1"
      >
        <Link
          to={LEADERBOARD_PATH}
          aria-current={showsContracts ? undefined : 'page'}
          className={viewLinkClassName}
        >
          <Trans>Score</Trans>
        </Link>
        <Link
          to={CONTRACT_BOARDS_PATH}
          aria-current={showsContracts ? 'page' : undefined}
          className={viewLinkClassName}
        >
          <Trans>Contracts</Trans>
        </Link>
      </nav>
      {showsContracts ? (
        <ContractBoards week={searchParams.get(LEADERBOARD_WEEK_PARAM)} onSelectWeek={selectWeek} />
      ) : (
        <Scores focusStationId={searchParams.get(LEADERBOARD_STATION_PARAM)} />
      )}
    </section>
  )
}

/**
 * The score is the net worth stored at the last settle of each station (ADR-0012), plus the
 * reputation (ADR-0022). A link from the map names the station to show (`leaderboardStationPath`).
 */
function Scores({ focusStationId }: { focusStationId: string | null }) {
  const { state, reload } = useLeaderboard(focusStationId)
  // Stays while the board loads again, so that a refresh is no new visit.
  const [own, setOwn] = useState<OwnNetWorthEntry | null>(null)
  if (state.status === 'ready' && state.board.own !== own) {
    setOwn(state.board.own)
  }

  return (
    <>
      {own === null ? null : <OwnBreakdown key={own.station_id} own={own} />}
      <div className={`${stationCardClassName} grid gap-3 p-4`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className={stationSectionTitleClassName}>
            <Trans>Ranking</Trans>
          </h2>
          <button
            type="button"
            onClick={reload}
            disabled={state.status === 'loading'}
            className={`${stationButtonClassName} disabled:cursor-not-allowed disabled:opacity-60`}
          >
            <Trans>Refresh</Trans>
          </button>
        </div>
        {state.status === 'loading' ? (
          <LoadingState>
            <Trans>Loading the board...</Trans>
          </LoadingState>
        ) : null}
        {state.status === 'error' ? (
          <ErrorState message={t`The leaderboard could not be loaded.`} onRetry={reload} />
        ) : null}
        {state.status === 'ready' ? (
          <>
            <p className="text-xs text-slate-400">{boardSummary(state.board)}</p>
            <Board board={state.board} focusStationId={focusStationId} />
          </>
        ) : null}
      </div>
    </>
  )
}
