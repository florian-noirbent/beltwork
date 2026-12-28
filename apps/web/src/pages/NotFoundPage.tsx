import { Link } from 'react-router-dom'
import { SitePage } from '../components/site/SitePage'
import { siteButtonClassName, siteSecondaryButtonClassName } from '../components/site/siteStyles'
import { useAuthSession } from '../features/auth/useAuthSession'
import { HELP_PATH } from '../features/site/sitePaths'

export function NotFoundPage() {
  const { hasSession } = useAuthSession()

  return (
    <SitePage
      title="Page not found"
      intro="Nothing orbits at this address. The link may be old or mistyped."
    >
      <div className="flex flex-wrap gap-3">
        <Link to={hasSession ? '/station' : '/'} className={siteButtonClassName}>
          {hasSession ? 'Go to your station' : 'Go to the home page'}
        </Link>
        <Link to={HELP_PATH} className={siteSecondaryButtonClassName}>
          Read the help
        </Link>
      </div>
    </SitePage>
  )
}
