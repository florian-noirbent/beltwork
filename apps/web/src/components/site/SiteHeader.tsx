import { Link, NavLink } from 'react-router-dom'
import { useAuthSession } from '../../features/auth/useAuthSession'
import { ABOUT_PATH, CONTACT_PATH, HELP_PATH } from '../../features/site/sitePaths'
import { stationButtonClassName, stationSecondaryButtonClassName } from '../styles'
import { siteContentClassName } from './siteStyles'

const links = [
  { to: HELP_PATH, label: 'Help' },
  { to: CONTACT_PATH, label: 'Contact' },
]

/** The top of the landing page and of every page of the site. On a phone the links take a second row. */
export function SiteHeader() {
  const { hasSession } = useAuthSession()

  return (
    <header>
      <div
        className={`${siteContentClassName} flex flex-wrap items-center justify-between gap-x-3 gap-y-1 pt-4 sm:justify-start sm:gap-x-6 sm:py-4`}
      >
        <Link
          to={hasSession ? ABOUT_PATH : '/'}
          className="inline-flex min-h-11 items-center font-display text-lg font-semibold tracking-[0.18em] text-slate-50 uppercase sm:text-xl"
        >
          Beltwork
        </Link>
        <nav
          aria-label="Site"
          className="order-last -mx-2.5 flex w-full gap-1 text-sm sm:order-none sm:ml-auto sm:w-auto"
        >
          {links.map(({ to, label }) => (
            <NavLink
              key={to}
              to={to}
              className="inline-flex min-h-11 items-center px-2.5 text-slate-200 transition-colors hover:text-slate-50 aria-[current=page]:text-sky-200"
            >
              {label}
            </NavLink>
          ))}
        </nav>
        <Link
          to={hasSession ? '/station' : '/login'}
          className={`${hasSession ? stationButtonClassName : stationSecondaryButtonClassName} inline-flex min-h-11 items-center sm:px-5`}
        >
          {hasSession ? 'Back to your station' : 'Log in'}
        </Link>
      </div>
    </header>
  )
}
