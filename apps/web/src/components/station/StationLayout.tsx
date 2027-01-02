import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { type ReactNode, type Ref, useState } from 'react'
import { Link, NavLink } from 'react-router-dom'
import { useAuthSession } from '../../features/auth/useAuthSession'
import { CONTRACTS_PATH } from '../../features/contracts/contractLinks'
import { useContractsUnlocked } from '../../features/contracts/useContractsUnlocked'
import { hasVip, isGiftReady, isStoreShown, STORE_PATH } from '../../features/shop/shopModels'
import { useShop } from '../../features/shop/useShop'
import { useStation } from '../../features/station/useStation'
import { useDialogFocus } from '../../hooks/useDialogFocus'
import { stationSecondaryButtonClassName } from '../styles'
import { CommanderPortrait } from './CommanderPortrait'
import { UiIcon } from '../icons/UiIcon'
import { WorldChat } from '../chat/WorldChat'
import { SidePanel } from '../SidePanel'
import { WalletLedger } from '../wallet/WalletLedger'
import { StoreLink } from '../shop/StoreLink'
import { SiteLinks } from '../site/SiteLinks'
import { useStationGuide } from '../../features/objectives/useStationGuide'
import { ProgressRing } from '../effects/ProgressRing'
import { Backdrop } from '../Backdrop'
import { JournalBanners } from './JournalBanners'
import { navItems } from './navItems'
import { NavMarker } from './NavMarker'
import { StationGuide } from './StationGuide'
import { StationStatusBar } from './StationStatusBar'
import { WalletBalance } from './WalletBalance'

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
  const { stationStatus } = useStation()
  const showsContracts = useContractsUnlocked()
  const { shop } = useShop()
  const showsStore = isStoreShown(shop)
  const { guide, scene, areContractsNew } = useStationGuide()
  // Marked once the player is back from the scene that tells about it. On a phone the entry drops in
  // when the menu opens.
  const showsNewContracts = areContractsNew && scene === null
  const newEntryClassName = isSidebarOpen ? 'animate-nav-new ' : 'lg:animate-nav-new '
  const hasGift = isGiftReady(shop?.daily_gift)
  const isVip = hasVip(shop)
  const closeSidebar = () => setIsSidebarOpen(false)
  // From `lg` up the menu is always shown, and the button that opens the drawer is hidden.
  const drawerFocusProps = useDialogFocus<HTMLElement>({
    isOpen: isSidebarOpen,
    onClose: closeSidebar,
  })

  return (
    <section
      aria-label={t`Station page`}
      className="box-border flex min-h-full w-full flex-col lg:pl-72"
    >
      {isSidebarOpen ? (
        <Backdrop className="z-30 bg-slate-950/60 lg:hidden" onClick={closeSidebar} />
      ) : null}

      <aside
        id={STATION_MENU_ID}
        aria-label={t`Station menu`}
        {...drawerFocusProps}
        className={`fixed inset-y-0 left-0 z-40 flex w-72 flex-col border-r border-slate-300/10 bg-[linear-gradient(180deg,rgb(11_18_32/0.94),rgb(6_10_19/0.97))] shadow-[24px_0_60px_-30px_rgb(0_0_0/0.9)] outline-none backdrop-blur-xl transition-[translate,visibility] duration-300 ease-out-soft lg:visible lg:translate-x-0 ${isSidebarOpen ? 'translate-x-0' : 'invisible -translate-x-full'}`}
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
              <Trans>Close menu</Trans>
            </button>
          </div>

          {/* The heading of the pages that have none of their own. */}
          <h1 className="sr-only">
            <Trans>Station</Trans>
          </h1>

          <nav aria-label={t`Station navigation`} className="relative mt-5 grid gap-0.5">
            <NavMarker />
            {navItems
              .filter((item) => item.to !== CONTRACTS_PATH || showsContracts)
              .map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  onClick={closeSidebar}
                  data-guide={`nav:${item.to}`}
                  className={({ isActive }) =>
                    `${showsNewContracts && item.to === CONTRACTS_PATH ? newEntryClassName : ''}group relative flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition duration-200 ease-out ${isActive ? 'bg-sky-400/10 text-sky-50' : 'text-slate-300 hover:bg-slate-800/55 hover:text-slate-50'}`
                  }
                >
                  {({ isActive }) => (
                    <>
                      <UiIcon
                        name={item.icon}
                        className={`size-[18px] transition duration-200 ${isActive ? 'text-sky-300' : 'text-slate-400 group-hover:text-slate-200'}`}
                      />
                      {item.label}
                      {showsNewContracts && item.to === CONTRACTS_PATH ? (
                        <span className="ml-auto rounded-full bg-amber-300/15 px-2 py-0.5 text-[10px] font-medium tracking-wide text-amber-200 uppercase">
                          <Trans>New</Trans>
                        </span>
                      ) : null}
                    </>
                  )}
                </NavLink>
              ))}
          </nav>

          <StationGuide />
        </div>

        {/* On a phone in landscape the card takes one line, to leave the height to the menu. */}
        <div className="grid shrink-0 gap-2 border-t border-slate-300/10 px-3 pt-3 pb-1.5">
          {showsStore ? <StoreLink onClick={closeSidebar} /> : null}
          <Link
            to="/account"
            onClick={closeSidebar}
            aria-label={
              isVip
                ? t`Commander profile: ${profile.displayName}, VIP`
                : t`Commander profile: ${profile.displayName}`
            }
            className={`group flex items-center gap-3 rounded-2xl border bg-slate-900/50 p-2.5 transition [@media(max-height:30rem)]:p-1.5 duration-200 ease-out hover:bg-slate-800/60 ${isVip ? 'border-amber-300/70 shadow-[0_0_16px_rgb(242_182_94/0.25)] hover:border-amber-200' : 'border-slate-300/10 hover:border-sky-300/25'}`}
          >
            <CommanderPortrait
              portrait={profile.portrait}
              className="size-12 shrink-0 rounded-xl ring-1 ring-sky-300/20 transition [@media(max-height:30rem)]:size-8 duration-300 ease-out-soft group-hover:ring-sky-300/50"
            />
            <span className="grid min-w-0">
              <span className="text-[11px] font-medium tracking-[0.2em] text-sky-200/80 uppercase [@media(max-height:30rem)]:hidden">
                {isVip ? t`VIP commander` : t`Commander`}
              </span>
              <span className="truncate font-display text-[15px] text-slate-50">
                {profile.displayName}
              </span>
              <span
                className={`w-fit rounded-full [@media(max-height:30rem)]:hidden px-1.5 py-px text-[10px] tracking-wide uppercase ${profile.authType === 'guest' ? 'bg-amber-400/12 text-amber-200' : 'bg-emerald-400/12 text-emerald-200'}`}
              >
                {profile.authType === 'guest' ? t`guest` : t`activated`}
              </span>
            </span>
          </Link>
          <SiteLinks label={t`Help and legal`} onClick={closeSidebar} />
        </div>
      </aside>

      {/* One row from 35rem up, such as a phone in landscape. Below it the gauges take a second row.
          It stands above the page, so the tooltip of the heat gauge shows over a canvas. */}
      <header className="bw-glass sticky top-0 z-20 flex flex-wrap items-center gap-x-2 gap-y-2 rounded-none min-[35rem]:gap-x-4 border-x-0 border-t-0 px-2 py-1.5 lg:px-5">
        <button
          type="button"
          aria-expanded={isSidebarOpen}
          aria-controls={STATION_MENU_ID}
          data-guide="menu"
          className={`${stationSecondaryButtonClassName} flex items-center gap-2 lg:hidden`}
          onClick={() => setIsSidebarOpen(true)}
        >
          <span className="relative grid size-6 place-items-center">
            {guide === null ? null : (
              <ProgressRing
                share={guide.doneCount / guide.objectives.length}
                className="absolute inset-0 text-emerald-300"
              />
            )}
            <UiIcon name="menu" className={guide === null ? undefined : 'size-3'} />
            {showsNewContracts ? (
              <span
                aria-hidden="true"
                className="absolute -top-1 -right-1 size-2 rounded-full bg-amber-300"
              />
            ) : null}
          </span>
          <span className="min-[35rem]:max-md:sr-only">
            <Trans>Menu</Trans>
          </span>
        </button>
        <WalletBalance onOpenLedger={() => onOpenPanel('ledger')} />
        {showsStore ? (
          <Link
            to={STORE_PATH}
            className={`${stationSecondaryButtonClassName} flex items-center gap-2 lg:hidden ${hasGift ? 'bw-gift-glow' : ''}`}
          >
            <UiIcon name="store" className="size-4 text-amber-300" />
            <Trans>Store</Trans>
            {hasGift ? (
              <span className="sr-only">
                , <Trans>free gift ready</Trans>
              </span>
            ) : null}
          </Link>
        ) : null}
        <StationStatusBar status={stationStatus} onOpenStorage={() => onOpenPanel('storage')} />
      </header>

      {/* No height of its own. It sticks under the top bar, one row or two high, when the window
          scrolls. */}
      <div className="sticky top-21 z-50 h-0 min-[35rem]:top-12">
        <JournalBanners />
      </div>

      {/* An open details panel covers the header and the chat bar, and stays under the menu. */}
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden p-2 has-data-[side-panel=open]:z-30 lg:px-5 lg:py-3">
        {children}
      </div>

      <WorldChat />

      {/* Outside the header, whose blur would hold the fixed panel inside it. */}
      <div ref={panelContainerRef} className="relative z-30">
        <SidePanel
          isOpen={openPanel === 'ledger'}
          label={t`Wallet`}
          onClose={() => onOpenPanel(null)}
        >
          <WalletLedger />
        </SidePanel>
      </div>
    </section>
  )
}
