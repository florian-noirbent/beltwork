import { type ReactNode, type Ref, useState } from 'react'
import { Link, NavLink } from 'react-router-dom'
import { useAuthSession } from '../../features/auth/useAuthSession'
import { CONTRACTS_PATH } from '../../features/contracts/contractLinks'
import { useContractsUnlocked } from '../../features/contracts/useContractsUnlocked'
import {
  journalBannerTagline,
  journalBannerTheme,
} from '../../features/journal/journalBannerPresentation'
import { journalEventTypeLabel } from '../../features/journal/journalEventTypes'
import { useJournalNotifications } from '../../features/journal/useJournalNotifications'
import { isGiftReady, isStoreShown, STORE_PATH } from '../../features/shop/shopModels'
import { useShop } from '../../features/shop/useShop'
import { useStation } from '../../features/station/useStation'
import { useDialogFocus } from '../../hooks/useDialogFocus'
import { stationSecondaryButtonClassName } from '../styles'
import { getStationIconPath } from '../../features/station/iconPaths'
import { CommanderPortrait } from './CommanderPortrait'
import { UiIcon, type UiIconName } from '../icons/UiIcon'
import { WorldChat } from '../chat/WorldChat'
import { SidePanel } from '../SidePanel'
import { WalletLedger } from '../wallet/WalletLedger'
import { StoreLink } from '../shop/StoreLink'
import { SiteLinks } from '../site/SiteLinks'
import { FirstSessionObjectives } from './FirstSessionObjectives'
import { StationStatusBar } from './StationStatusBar'
import { WalletBalance } from './WalletBalance'

const navItems: ReadonlyArray<{ to: string; label: string; icon: UiIconName; end?: boolean }> = [
  { to: '/station', label: 'Station', icon: 'station', end: true },
  { to: '/journal', label: 'Journal', icon: 'journal' },
  { to: '/map', label: 'Map', icon: 'map' },
  { to: '/market', label: 'Market', icon: 'market' },
  { to: CONTRACTS_PATH, label: 'Contracts', icon: 'contracts' },
  { to: '/leaderboard', label: 'Leaderboard', icon: 'leaderboard' },
]

const STATION_MENU_ID = 'station-menu'

export type ShellPanelName = 'ledger' | 'storage'

type StationLayoutProps = {
  /** The side panel that the header opened over the page. The shell renders the storage itself. */
  openPanel: ShellPanelName | null
  onOpenPanel: (panel: ShellPanelName | null) => void
  /** Receives the element that holds the side panels of the shell. */
  panelContainerRef: Ref<HTMLDivElement>
  children: ReactNode
}

/**
 * The authenticated shell around every page. Below the `lg` breakpoint the menu is a drawer, modal
 * for the keyboard (`useDialogFocus`). A closed drawer is invisible, so Tab does not reach its
 * links off screen.
 */
export function StationLayout({
  openPanel,
  onOpenPanel,
  panelContainerRef,
  children,
}: StationLayoutProps) {
  const [isSidebarOpen, setIsSidebarOpen] = useState(false)
  const { profile } = useAuthSession()
  const { playerStation, stationStatus } = useStation()
  const { notifications, dismissNotification } = useJournalNotifications()
  const showsContracts = useContractsUnlocked()
  const { shop } = useShop()
  const showsStore = isStoreShown(shop)
  const hasGift = isGiftReady(shop?.daily_gift)
  const closeSidebar = () => setIsSidebarOpen(false)
  // From `lg` up the menu is always shown, and the button that opens the drawer is hidden.
  const drawerFocusProps = useDialogFocus<HTMLElement>({
    isOpen: isSidebarOpen,
    onClose: closeSidebar,
  })

  return (
    <section
      aria-label="Station page"
      className="box-border flex min-h-full w-full flex-col lg:pl-72"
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
        className={`fixed inset-y-0 left-0 z-40 flex w-72 flex-col border-r border-slate-300/10 bg-[linear-gradient(180deg,rgb(11_18_32/0.94),rgb(6_10_19/0.97))] shadow-[24px_0_60px_-30px_rgb(0_0_0/0.9)] outline-none backdrop-blur-xl transition-transform duration-300 ease-out-soft lg:visible lg:translate-x-0 ${isSidebarOpen ? 'translate-x-0' : 'invisible -translate-x-full'}`}
      >
        {/* Only this part scrolls, so nothing passes behind the commander card under it. */}
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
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
              <h1 className="m-0 text-[11px] font-medium tracking-[0.2em] text-sky-200/80 uppercase">
                Station
              </h1>
              <p
                className="m-0 truncate font-display text-[15px] text-slate-50"
                title="Your station grows a tier as its buildings gain levels"
              >
                <span className="sr-only">Tier: </span>
                {playerStation?.tier.name ?? 'Outpost'}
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
        </div>

        {/* On a phone in landscape the card takes one line, to leave the height to the menu. */}
        <div className="grid shrink-0 gap-2 border-t border-slate-300/10 px-3 pt-3 pb-1.5">
          {showsStore ? <StoreLink onClick={closeSidebar} /> : null}
          <Link
            to="/account"
            onClick={closeSidebar}
            aria-label={`Commander profile: ${profile.displayName}`}
            className="group flex items-center gap-3 rounded-2xl border border-slate-300/10 bg-slate-900/50 p-2.5 transition [@media(max-height:30rem)]:p-1.5 duration-200 ease-out hover:border-sky-300/25 hover:bg-slate-800/60"
          >
            <CommanderPortrait
              portrait={profile.portrait}
              className="size-12 shrink-0 rounded-xl ring-1 ring-sky-300/20 transition [@media(max-height:30rem)]:size-8 duration-300 ease-out-soft group-hover:ring-sky-300/50"
            />
            <span className="grid min-w-0">
              <span className="text-[11px] font-medium tracking-[0.2em] text-sky-200/80 uppercase [@media(max-height:30rem)]:hidden">
                Commander
              </span>
              <span className="truncate font-display text-[15px] text-slate-50">
                {profile.displayName}
              </span>
              <span
                className={`w-fit rounded-full [@media(max-height:30rem)]:hidden px-1.5 py-px text-[10px] tracking-wide uppercase ${profile.authType === 'guest' ? 'bg-amber-400/12 text-amber-200' : 'bg-emerald-400/12 text-emerald-200'}`}
              >
                {profile.authType === 'guest' ? 'guest' : 'activated'}
              </span>
            </span>
          </Link>
          <SiteLinks label="Help and legal" onClick={closeSidebar} />
        </div>
      </aside>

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

      {/* One row from 35rem up, such as a phone in landscape. Below it the gauges take a second row.
          It stands above the page, so the tooltip of the heat gauge shows over a canvas. */}
      <header className="bw-glass sticky top-0 z-20 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-none border-x-0 border-t-0 px-2 py-1.5 lg:px-5">
        <button
          type="button"
          aria-expanded={isSidebarOpen}
          aria-controls={STATION_MENU_ID}
          className={`${stationSecondaryButtonClassName} flex items-center gap-2 lg:hidden`}
          onClick={() => setIsSidebarOpen(true)}
        >
          <UiIcon name="menu" />
          <span className="min-[35rem]:max-md:sr-only">Menu</span>
        </button>
        <WalletBalance onOpenLedger={() => onOpenPanel('ledger')} />
        {showsStore ? (
          <Link
            to={STORE_PATH}
            className={`${stationSecondaryButtonClassName} flex items-center gap-2 lg:hidden ${hasGift ? 'bw-gift-glow' : ''}`}
          >
            <UiIcon name="store" className="size-4 text-amber-300" />
            Store
            {hasGift ? <span className="sr-only">, free gift ready</span> : null}
          </Link>
        ) : null}
        <StationStatusBar status={stationStatus} onOpenStorage={() => onOpenPanel('storage')} />
      </header>

      {/* An open details panel covers the header and the chat bar, and stays under the menu. */}
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden p-2 has-data-[side-panel=open]:z-30 lg:px-5 lg:py-3">
        {children}
      </div>

      <WorldChat />

      {/* Outside the header, whose blur would hold the fixed panel inside it. */}
      <div ref={panelContainerRef} className="relative z-30">
        <SidePanel isOpen={openPanel === 'ledger'} label="Wallet" onClose={() => onOpenPanel(null)}>
          <WalletLedger />
        </SidePanel>
      </div>
    </section>
  )
}
