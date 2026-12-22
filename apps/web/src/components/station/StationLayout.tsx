import { type ReactNode, useState } from 'react'
import { NavLink, useNavigate } from 'react-router-dom'
import { useAuthSession } from '../../features/auth/useAuthSession'
import { CONTRACTS_PATH } from '../../features/contracts/contractLinks'
import { useContractsUnlocked } from '../../features/contracts/useContractsUnlocked'
import {
  journalBannerTagline,
  journalBannerTheme,
} from '../../features/journal/journalBannerPresentation'
import { journalEventTypeLabel } from '../../features/journal/journalEventTypes'
import { useJournalNotifications } from '../../features/journal/useJournalNotifications'
import { useStation } from '../../features/station/useStation'
import { useDialogFocus } from '../../hooks/useDialogFocus'
import { stationSectionTitleClassName, stationButtonClassName } from '../../pages/styles'
import { WorldChat } from '../chat/WorldChat'
import { FirstSessionObjectives } from './FirstSessionObjectives'
import { StationStatusBar } from './StationStatusBar'
import { WalletBalance } from './WalletBalance'

/** The id of the station menu, which the Menu button controls. */
const STATION_MENU_ID = 'station-menu'

type StationLayoutProps = {
  children: ReactNode
}

/**
 * The authenticated shell around every page: the station menu, the completion banners, the
 * credits, the station status bar and, at the bottom, the world chat (`WorldChat`).
 *
 * The menu is a fixed sidebar from the `lg` breakpoint up. Below it, the Menu button opens it as a
 * drawer over the page, which is modal for the keyboard (`useDialogFocus`, roadmap item `P8-03`):
 * it takes the focus, Tab stays inside, and Escape, its Close menu button or a pointer on the
 * backdrop closes it. A closed drawer is invisible, so Tab does not reach its links off screen.
 * The banners sit in a polite live region, so a screen reader announces each new one.
 */
export function StationLayout({ children }: StationLayoutProps) {
  const [isSidebarOpen, setIsSidebarOpen] = useState(false)
  const navigate = useNavigate()
  const { disconnect, lastUpdatedAt, profile, refreshLastUpdatedAt } = useAuthSession()
  const { isShellRefreshPending, refreshShellData, stationStatus } = useStation()
  const { notifications, dismissNotification } = useJournalNotifications()
  const showsContracts = useContractsUnlocked()
  const closeSidebar = () => setIsSidebarOpen(false)
  // Below the `lg` breakpoint the menu is a drawer over the page, modal for the keyboard while it
  // is open. From `lg` up it is always shown, and the Menu button that opens the drawer is hidden.
  const drawerFocusProps = useDialogFocus<HTMLElement>({
    isOpen: isSidebarOpen,
    onClose: closeSidebar,
  })

  const navLinkClassName =
    'rounded-md border border-slate-300/20 px-3 py-2 text-sm text-slate-200 transition hover:bg-slate-700/35 hover:text-sky-100'
  const activeNavLinkClassName = 'border-sky-300/40 bg-sky-500/20 text-sky-100'

  async function handleDisconnect() {
    const didDisconnect = await disconnect()
    if (didDisconnect) {
      navigate('/login')
    }
  }

  async function handleRefreshStation() {
    const didRefresh = await refreshShellData()
    if (didRefresh) {
      refreshLastUpdatedAt()
    }
  }

  return (
    <section
      aria-label="Station page"
      className="box-border min-h-full w-full pb-5 pt-4 lg:pl-72 flex flex-col"
    >
      {isSidebarOpen ? (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-30 bg-slate-950/60 lg:hidden"
          onClick={closeSidebar}
        />
      ) : null}

      <aside
        id={STATION_MENU_ID}
        aria-label="Station menu"
        {...drawerFocusProps}
        className={`fixed inset-y-0 left-0 z-40 flex w-72 flex-col overflow-y-auto border-r border-slate-300/20 bg-slate-950/90 p-4 shadow-2xl outline-none backdrop-blur-md transition-transform lg:visible lg:translate-x-0 ${isSidebarOpen ? 'translate-x-0' : 'invisible -translate-x-full'}`}
      >
        <div className="flex justify-end lg:hidden">
          <button
            type="button"
            onClick={closeSidebar}
            className="rounded-md border border-slate-300/30 px-3 py-1 text-sm text-slate-200"
          >
            Close menu
          </button>
        </div>
        <div className="pt-4">
          <section aria-label="Station status" className={`grid gap-2 p-4`}>
            <h1 className={stationSectionTitleClassName}>Station</h1>
            <div className="grid gap-1 text-sm text-slate-300">
              <p>Commander: {profile.displayName}</p>
              <p>Account: {profile.authType === 'guest' ? 'guest' : 'activated'}</p>
              <p>Last updated at: {lastUpdatedAt.toISOString()}</p>
            </div>
          </section>
        </div>
        <nav aria-label="Station navigation" className="grid gap-2 mt-4">
          <NavLink
            to="/station"
            end
            className={({ isActive }) =>
              `${navLinkClassName} ${isActive ? activeNavLinkClassName : ''}`
            }
            onClick={closeSidebar}
          >
            Station
          </NavLink>
          <NavLink
            to="/journal"
            className={({ isActive }) =>
              `${navLinkClassName} ${isActive ? activeNavLinkClassName : ''}`
            }
            onClick={closeSidebar}
          >
            Journal
          </NavLink>
          <NavLink
            to="/map"
            className={({ isActive }) =>
              `${navLinkClassName} ${isActive ? activeNavLinkClassName : ''}`
            }
            onClick={closeSidebar}
          >
            Map
          </NavLink>
          <NavLink
            to="/market"
            className={({ isActive }) =>
              `${navLinkClassName} ${isActive ? activeNavLinkClassName : ''}`
            }
            onClick={closeSidebar}
          >
            Market
          </NavLink>
          {showsContracts ? (
            <NavLink
              to={CONTRACTS_PATH}
              className={({ isActive }) =>
                `${navLinkClassName} ${isActive ? activeNavLinkClassName : ''}`
              }
              onClick={closeSidebar}
            >
              Contracts
            </NavLink>
          ) : null}
          <NavLink
            to="/leaderboard"
            className={({ isActive }) =>
              `${navLinkClassName} ${isActive ? activeNavLinkClassName : ''}`
            }
            onClick={closeSidebar}
          >
            Leaderboard
          </NavLink>
          <NavLink
            to="/account"
            className={({ isActive }) =>
              `${navLinkClassName} ${isActive ? activeNavLinkClassName : ''}`
            }
            onClick={closeSidebar}
          >
            Account settings
          </NavLink>
        </nav>

        <FirstSessionObjectives />

        <div className="mt-auto flex gap-2">
          <button
            type="button"
            onClick={handleRefreshStation}
            disabled={isShellRefreshPending}
            className={`${stationButtonClassName} disabled:cursor-not-allowed disabled:opacity-60`}
          >
            {isShellRefreshPending ? 'Refreshing...' : 'Refresh station'}
          </button>
          <button type="button" onClick={handleDisconnect} className={stationButtonClassName}>
            Disconnect
          </button>
        </div>
      </aside>

      <div className="mb-4 lg:hidden">
        <button
          type="button"
          aria-expanded={isSidebarOpen}
          aria-controls={STATION_MENU_ID}
          className="rounded-md border border-slate-300/30 px-3 py-2 text-sm text-slate-200"
          onClick={() => setIsSidebarOpen(true)}
        >
          Menu
        </button>
      </div>

      <div
        aria-live="polite"
        className="pointer-events-none fixed inset-x-3 top-3 z-50 flex flex-col items-center gap-3 sm:inset-x-auto sm:right-5 sm:top-5 sm:w-[26rem]"
      >
        {notifications.map((notification) => {
          const theme = journalBannerTheme(notification.importance)
          return (
            <div
              key={notification.id}
              role="group"
              aria-label="Completion banner"
              className={`pointer-events-auto w-full overflow-hidden rounded-2xl border ${theme.card} shadow-[0_24px_50px_rgba(0,0,0,0.4)] animate-[banner-pop-in_180ms_ease-out]`}
            >
              <div className="flex gap-4 px-4 py-3.5">
                <div className={`mt-1 h-12 w-1 shrink-0 rounded-full ${theme.accent}`} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded-full border px-2.5 py-1 font-mono text-[11px] uppercase tracking-[0.18em] ${theme.badge}`}
                    >
                      {journalEventTypeLabel(notification.eventType)}
                    </span>
                    <span className="font-mono text-[11px] uppercase tracking-[0.18em] text-slate-400">
                      {journalBannerTagline(notification.importance)}
                    </span>
                  </div>
                  <p className="mt-2 text-sm leading-6 text-slate-100">
                    {notification.description}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label={`Dismiss notification: ${notification.description}`}
                  onClick={() => {
                    dismissNotification(notification.id)
                  }}
                  className="shrink-0 rounded-full border border-slate-300/12 bg-slate-950/35 px-2.5 py-1 text-xs text-slate-200 transition hover:bg-slate-800/60"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )
        })}
      </div>

      <WalletBalance />
      <StationStatusBar status={stationStatus} />

      <div className="min-w-0 min-h-0 flex-1 flex flex-col overflow-hidden">{children}</div>

      <WorldChat />
    </section>
  )
}
