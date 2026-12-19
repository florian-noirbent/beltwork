import type { NetWorthLeaderboardResponse, OwnNetWorthEntry } from '@beltwork/contracts'
import { useLeaderboard } from '../features/leaderboard/useLeaderboard'
import {
  stationButtonClassName,
  stationCardClassName,
  stationSectionTitleClassName,
} from './styles'
import { EmptyState, ErrorState, LoadingState } from '../components/feedback/StateMessages'

const creditsFormat = new Intl.NumberFormat('en-US')

function formatCredits(credits: number): string {
  return `${creditsFormat.format(credits)} cr`
}

const rowClassName =
  'grid grid-cols-[4rem_1fr_auto] items-center gap-3 rounded-lg px-2 py-1.5 transition-colors duration-150'

/** The medal of the first three ranks: brass, silver and bronze. */
const medalClassNames: Record<number, string> = {
  1: 'bg-amber-400/20 text-amber-200 ring-1 ring-amber-300/50 shadow-[0_0_12px_rgb(242_182_94/0.35)]',
  2: 'bg-slate-300/15 text-slate-100 ring-1 ring-slate-200/40',
  3: 'bg-amber-700/30 text-amber-200 ring-1 ring-amber-600/50',
}

/** One row of the board. */
function BoardRow({
  rank,
  name,
  credits,
  isOwn,
}: {
  rank: number
  name: string
  credits: number
  isOwn: boolean
}) {
  return (
    <li
      aria-current={isOwn ? 'true' : undefined}
      className={`${rowClassName} ${isOwn ? 'bg-sky-400/12 text-sky-50 ring-1 ring-sky-300/25' : 'text-slate-200 hover:bg-slate-700/25'}`}
    >
      <span
        className={`justify-self-start rounded-full px-2 py-0.5 text-xs font-medium tabular-nums ${medalClassNames[rank] ?? 'text-slate-300'}`}
      >
        #{rank}
      </span>
      <span className="truncate">{isOwn ? `${name} (you)` : name}</span>
      <span className="text-right tabular-nums">{formatCredits(credits)}</span>
    </li>
  )
}

/** The parts of the player's net worth. */
function OwnBreakdown({ own }: { own: OwnNetWorthEntry }) {
  const parts: Array<[string, number]> = [
    ['Credits (wallet and in transit)', own.credits],
    ['Inventory', own.inventory_credits],
    ['Goods on freighters', own.freighter_cargo_credits],
    ['Buildings', own.buildings_credits],
  ]
  return (
    <section aria-label="Your net worth" className={`${stationCardClassName} grid gap-2 p-4`}>
      <h2 className={stationSectionTitleClassName}>Your net worth</h2>
      <p className="text-slate-200">
        Rank #{own.rank} with {formatCredits(own.net_worth_credits)}
      </p>
      <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm text-slate-300">
        {parts.map(([label, credits]) => (
          <div key={label} className="contents">
            <dt>{label}</dt>
            <dd className="text-right tabular-nums">{formatCredits(credits)}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

/** The board: the top rows, then the player's own row when it is below them. */
function Board({ board }: { board: NetWorthLeaderboardResponse }) {
  if (board.entries.length === 0) {
    return <EmptyState>No station is on the board yet.</EmptyState>
  }
  const ownInTop = board.entries.some((entry) => entry.is_own)
  return (
    <ol aria-label="Net worth ranking" className="grid gap-1">
      {board.entries.map((entry, index) => (
        <BoardRow
          key={`${entry.rank}-${index}`}
          rank={entry.rank}
          name={entry.display_name}
          credits={entry.net_worth_credits}
          isOwn={entry.is_own}
        />
      ))}
      {!ownInTop && board.own ? (
        <>
          <li aria-hidden="true" className="px-2 text-slate-400">
            …
          </li>
          <BoardRow
            rank={board.own.rank}
            name={board.own.display_name}
            credits={board.own.net_worth_credits}
            isOwn
          />
        </>
      ) : null}
    </ol>
  )
}

/**
 * Route `/leaderboard`: every commander ranked by net worth (ADR-0012), the top of the board and
 * the player's own row, with the parts of the player's net worth. Values are counted at the base
 * value of each resource, never at hub prices. Each load reads the net worth the server stored at
 * the last settle of every station; the page loads the board when it opens and on "Refresh".
 *
 * @returns The page.
 */
export function LeaderboardPage() {
  const { state, reload } = useLeaderboard()

  return (
    <section aria-label="Leaderboard page" className="grid min-h-0 gap-4 overflow-y-auto">
      <div className={`${stationCardClassName} grid gap-3 p-4`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className={stationSectionTitleClassName}>Leaderboard</h1>
          <button
            type="button"
            onClick={reload}
            disabled={state.status === 'loading'}
            className={`${stationButtonClassName} disabled:cursor-not-allowed disabled:opacity-60`}
          >
            Refresh
          </button>
        </div>
        <p className="text-sm text-slate-300">
          Commanders ranked by net worth: credits, plus goods and buildings at their base value. Hub
          prices do not count. Each station counts as it stood at its last update, so recent factory
          output can take a while to show.
        </p>
        {state.status === 'loading' ? <LoadingState>Loading the board...</LoadingState> : null}
        {state.status === 'error' ? (
          <ErrorState message="The leaderboard could not be loaded." onRetry={reload} />
        ) : null}
        {state.status === 'ready' ? (
          <>
            <p className="text-xs text-slate-400">
              {state.board.player_count} commanders, computed at{' '}
              {new Date(state.board.computed_at).toLocaleTimeString()}
            </p>
            <Board board={state.board} />
          </>
        ) : null}
      </div>
      {state.status === 'ready' && state.board.own ? <OwnBreakdown own={state.board.own} /> : null}
    </section>
  )
}
