import { Link } from 'react-router-dom'
import { PublisherDetails, PublisherValue } from '../../components/site/PublisherDetails'
import { SitePage, SiteSection } from '../../components/site/SitePage'
import { useSite } from '../../features/site/useSite'
import {
  CONTACT_PATH,
  PRIVACY_PATH,
  SALES_TERMS_PATH,
  TERMS_PATH,
} from '../../features/site/sitePaths'
import { LEGAL_UPDATED_ON } from './legalDates'

const publisherRows = [
  { label: 'Name', field: 'name' },
  { label: 'Address', field: 'address' },
  { label: 'Phone', field: 'phone' },
  { label: 'Email', field: 'email' },
  { label: 'Company number', field: 'registration' },
] as const

export function LegalNoticePage() {
  const { site } = useSite()
  const hasVatNumber = site !== null && site.publisher.vat_number !== null

  return (
    <SitePage
      title="Legal notice"
      updatedOn={LEGAL_UPDATED_ON}
      intro="Who is behind Beltwork, and how to reach us."
    >
      <SiteSection title="Publisher">
        <PublisherDetails
          rows={
            hasVatNumber
              ? [...publisherRows, { label: 'VAT number', field: 'vat_number' }]
              : publisherRows
          }
        />
        <p>The publisher is also the publication director.</p>
      </SiteSection>

      <SiteSection title="Host">
        <p>
          <PublisherValue field="host" />
        </p>
      </SiteSection>

      <SiteSection title="Contact point">
        <p>
          Players and authorities can reach us through the{' '}
          <Link to={CONTACT_PATH}>contact page</Link>, in English or French. A person reads every
          message.
        </p>
      </SiteSection>

      <SiteSection title="Our other legal pages">
        <ul>
          <li>
            <Link to={TERMS_PATH}>Terms of use</Link>
          </li>
          <li>
            <Link to={SALES_TERMS_PATH}>Terms of sale</Link>
          </li>
          <li>
            <Link to={PRIVACY_PATH}>Privacy policy</Link>
          </li>
        </ul>
      </SiteSection>
    </SitePage>
  )
}
