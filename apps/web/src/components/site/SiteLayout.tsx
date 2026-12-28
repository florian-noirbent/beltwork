import { Outlet } from 'react-router-dom'
import { SiteFooter } from './SiteFooter'
import { SiteHeader } from './SiteHeader'
import { siteContentClassName } from './siteStyles'

/** The frame of the site pages. They scroll with the window, unlike the pages of the game. */
export function SiteLayout() {
  return (
    <div className="flex min-h-dvh flex-col bg-gradient-to-b from-ink-base to-ink-void text-slate-100">
      <SiteHeader />
      <main className={`${siteContentClassName} w-full flex-1 pt-8 pb-20 md:pt-14 md:pb-28`}>
        <Outlet />
      </main>
      <SiteFooter />
    </div>
  )
}
