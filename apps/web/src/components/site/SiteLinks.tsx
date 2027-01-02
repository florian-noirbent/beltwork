import { t } from '@lingui/core/macro'
import { Link } from 'react-router-dom'
import {
  ABOUT_PATH,
  CONTACT_PATH,
  HELP_PATH,
  LEGAL_NOTICE_PATH,
} from '../../features/site/sitePaths'

const links = [
  { to: HELP_PATH, label: t`Help` },
  { to: CONTACT_PATH, label: t`Contact` },
  { to: LEGAL_NOTICE_PATH, label: t`Legal` },
  { to: ABOUT_PATH, label: t`About` },
]

type SiteLinksProps = {
  /** Of the navigation: the menu and the page beside it must not have the same. */
  label: string
  onClick?: () => void
}

/** The way from the game to the site, on one line. */
export function SiteLinks({ label, onClick }: SiteLinksProps) {
  return (
    <nav aria-label={label} className="flex justify-center gap-x-2 text-xs text-slate-300">
      {links.map(({ to, label: linkLabel }) => (
        <Link
          key={to}
          to={to}
          onClick={onClick}
          className="rounded px-2 whitespace-nowrap py-1.5 transition-colors hover:text-slate-50"
        >
          {linkLabel}
        </Link>
      ))}
    </nav>
  )
}
