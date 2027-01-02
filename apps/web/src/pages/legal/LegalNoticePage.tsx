import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Link } from 'react-router-dom'
import { PublisherDetails, PublisherValue } from '../../components/site/PublisherDetails'
import { SitePage, SiteSection } from '../../components/site/SitePage'
import {
  CONTACT_PATH,
  PRIVACY_PATH,
  SALES_TERMS_PATH,
  TERMS_PATH,
} from '../../features/site/sitePaths'
import { LEGAL_UPDATED_ON } from './legalDates'

const publisherRows = [
  { label: t`Name`, field: 'name' },
  { label: t`Address`, field: 'address' },
  { label: t`Phone`, field: 'phone' },
  { label: t`Email`, field: 'email' },
  { label: t`Company number`, field: 'registration' },
  { label: t`VAT number`, field: 'vat_number' },
] as const

export function LegalNoticePage() {
  return (
    <SitePage
      title={t`Legal notice`}
      updatedOn={LEGAL_UPDATED_ON}
      intro={t`Who is behind Beltwork, and how to reach us.`}
    >
      <SiteSection title={t`Publisher`}>
        <PublisherDetails rows={publisherRows} />
        <p>
          <Trans>The publisher is also the publication director.</Trans>
        </p>
      </SiteSection>

      <SiteSection title={t`Host`}>
        <p>
          <PublisherValue field="host" />
        </p>
      </SiteSection>

      <SiteSection title={t`Contact point`}>
        <p>
          <Trans>
            Players and authorities can reach us through the{' '}
            <Link to={CONTACT_PATH}>contact page</Link>, in English or French. A person reads every
            message.
          </Trans>
        </p>
      </SiteSection>

      <SiteSection title={t`Our other legal pages`}>
        <ul>
          <li>
            <Link to={TERMS_PATH}>
              <Trans>Terms of use</Trans>
            </Link>
          </li>
          <li>
            <Link to={SALES_TERMS_PATH}>
              <Trans>Terms of sale</Trans>
            </Link>
          </li>
          <li>
            <Link to={PRIVACY_PATH}>
              <Trans>Privacy policy</Trans>
            </Link>
          </li>
        </ul>
      </SiteSection>
    </SitePage>
  )
}
