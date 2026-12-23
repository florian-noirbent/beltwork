import { type ReactNode, useState } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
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
import { stationSecondaryButtonClassName } from '../../pages/styles'
import { getStationIconPath } from '../../features/station/iconPaths'
import { useNowMs } from '../../hooks/useNowMs'
import { formatSince } from './formatSince'
import { UiIcon, type UiIconName } from '../icons/UiIcon'
import { WorldChat } from '../chat/WorldChat'
import { FirstSessionObjectives } from './FirstSessionObjectives'
import { StationStatusBar } from './StationStatusBar'
import { WalletBalance } from './WalletBalance'

/** The pages of the station menu, in order. Contracts shows once they are unlocked. */
const navItems: ReadonlyArray<{ to: string; label: string; icon: UiIconName; end?: boolean }> = [
  { to: '/station', label: 'Station', icon: 'station', end: true },
  { to: '/journal', label: 'Journal', icon: 'journal' },
  { to: '/map', label: 'Map', icon: 'map' },
  { to: '/market', label: 'Market', icon: 'market' },
  { to: CONTRACTS_PATH, label: 'Contracts', icon: 'contracts' },
  { to: '/leaderboard', label: 'Leaderboard', icon: 'leaderboard' },
  { to: '/account', label: 'Account settings', icon: 'account' },
]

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
  const { isShellRefreshPending, playerStation, refreshShellData, stationStatus } = useStation()
  const { notifications, dismissNotification } = useJournalNotifications()
  const showsContracts = useContractsUnlocked()
  const closeSidebar = () => setIsSidebarOpen(false)
  const nowMs = useNowMs(true, 30_000)
  const pageKey = useLocation().pathname.split('/')[1] ?? ''
  // Below the `lg` breakpoint the menu is a drawer over the page, modal for the keyboard while it
  // is open. From `lg` up it is always shown, and the Menu button that opens the drawer is hidden.
  const drawerFocusProps = useDialogFocus<HTMLElement>({
    isOpen: isSidebarOpen,
    onClose: closeSidebar,
  })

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
        className={`fixed inset-y-0 left-0 z-40 flex w-72 flex-col overflow-y-auto border-r border-slate-300/10 bg-[linear-gradient(180deg,rgb(11_18_32/0.94),rgb(6_10_19/0.97))] px-4 pb-4 shadow-[24px_0_60px_-30px_rgb(0_0_0/0.9)] outline-none backdrop-blur-xl transition-transform duration-300 ease-out-soft lg:visible lg:translate-x-0 ${isSidebarOpen ? 'translate-x-0' : 'invisible -translate-x-full'}`}
      >
        <div className="flex items-center justify-between pt-5">
          <p className="m-0 flex items-center gap-2 font-display text-[15px] font-semibold tracking-[0.18em] text-slate-50 uppercase">
            <span
              aria-hidden="true"
              className="size-2 rounded-full bg-sky-400 shadow-[0_0_12px_2px_rgb(91_224_230/0.6)] animate-breathe"
            />
            Beltwork
          </p>
          <button
            type="button"
            onClick={closeSidebar}
            className="flex items-center gap-1.5 rounded-lg border border-slate-300/15 px-2.5 py-1 text-xs text-slate-200 transition hover:bg-slate-800/70 lg:hidden"
          >
            <UiIcon name="close" className="size-3.5" />
            Close menu
          </button>
        </div>

        <section
          aria-label="Station status"
          className="mt-5 grid grid-cols-[auto_1fr] items-center gap-3 rounded-2xl border border-slate-300/10 bg-slate-900/50 p-3"
        >
          <img
            src={getStationIconPath(playerStation?.tier.tier ?? 1, playerStation?.id ?? '')}
            alt=""
            className="size-12 rounded-xl bg-slate-950/80 object-contain p-1 ring-1 ring-sky-300/20"
          />
          <div className="min-w-0">
            <div className="flex items-baseline gap-2">
              <h1 className="m-0 text-[11px] font-medium tracking-[0.2em] text-sky-200/80 uppercase">
                Station
              </h1>
              {playerStation ? (
                <p
                  className="m-0 text-[10px] tracking-wide text-amber-200/90 uppercase"
                  title="Your station grows a tier as its buildings gain levels"
                >
                  <span className="sr-only">Tier: </span>
                  {playerStation.tier.name}
                </p>
              ) : null}
            </div>
            <p
              className="m-0 truncate font-display text-[15px] text-slate-50"
              title={profile.displayName}
            >
              <span className="sr-only">Commander: </span>
              {profile.displayName}
            </p>
            <p className="m-0 flex items-center gap-1.5 text-xs text-slate-400">
              <span
                className={`rounded-full px-1.5 py-px text-[10px] tracking-wide uppercase ${profile.authType === 'guest' ? 'bg-amber-400/12 text-amber-200' : 'bg-emerald-400/12 text-emerald-200'}`}
              >
                <span className="sr-only">Account: </span>
                {profile.authType === 'guest' ? 'guest' : 'activated'}
              </span>
              <time dateTime={lastUpdatedAt.toISOString()} title={lastUpdatedAt.toLocaleString()}>
                updated {formatSince(lastUpdatedAt, nowMs)}
              </time>
            </p>
          </div>
        </section>

        <nav aria-label="Station navigation" className="mt-5 grid gap-0.5">
          {navItems
            .filter((item) => item.to !== CONTRACTS_PATH || showsContracts)
            .map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                onClick={closeSidebar}
                className={({ isActive }) =>
                  `group relative flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition duration-200 ease-out ${isActive ? 'bg-sky-400/10 text-sky-50' : 'text-slate-300 hover:bg-slate-800/55 hover:text-slate-50'}`
                }
              >
                {({ isActive }) => (
                  <>
                    <span
                      aria-hidden="true"
                      className={`absolute top-1.5 bottom-1.5 left-0 w-0.5 rounded-full bg-sky-400 shadow-[0_0_10px_rgb(91_224_230/0.8)] transition duration-300 ease-out-soft ${isActive ? 'scale-y-100 opacity-100' : 'scale-y-0 opacity-0'}`}
                    />
                    <UiIcon
                      name={item.icon}
                      className={`size-[18px] transition duration-200 ${isActive ? 'text-sky-300' : 'text-slate-400 group-hover:text-slate-200'}`}
                    />
                    {item.label}
                  </>
                )}
              </NavLink>
            ))}
        </nav>

        <FirstSessionObjectives />

        <div className="mt-auto flex gap-2 pt-4">
          <button
            type="button"
            onClick={handleRefreshStation}
            disabled={isShellRefreshPending}
            className={`${stationSecondaryButtonClassName} flex flex-1 items-center justify-center gap-2`}
          >
            <UiIcon
              name="refresh"
              className={`size-4 ${isShellRefreshPending ? 'animate-spin' : ''}`}
            />
            {isShellRefreshPending ? 'Refreshing...' : 'Refresh station'}
          </button>
          <button
            type="button"
            onClick={handleDisconnect}
            className={`${stationSecondaryButtonClassName} flex items-center gap-2 hover:border-rose-300/40 hover:text-rose-200`}
          >
            <UiIcon name="power" />
            Disconnect
          </button>
        </div>
      </aside>

      <div className="mb-3 lg:hidden">
        <button
          type="button"
          aria-expanded={isSidebarOpen}
          aria-controls={STATION_MENU_ID}
          className={`${stationSecondaryButtonClassName} flex items-center gap-2`}
          onClick={() => setIsSidebarOpen(true)}
        >
          <UiIcon name="menu" />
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
              className={`pointer-events-auto w-full overflow-hidden rounded-2xl border ${theme.card} shadow-[0_24px_50px_rgba(0,0,0,0.4)] animate-banner-in backdrop-blur-xl`}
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

      {/* Keyed by the page (the first segment of the path), so a new page fades in while moves
          inside one page, such as between station slots, keep it mounted. */}
      <div
        key={pageKey}
        className="min-w-0 min-h-0 flex-1 flex flex-col overflow-hidden animate-fade-in"
      >
        {children}
      </div>

      <WorldChat />
    </section>
  )
}
