import { screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { expectNoAxeViolations } from '../../test/axe'
import { buildSiteResponse, renderOnSite, stubSiteApi } from '../../test/fixtures/siteHarness'
import { HelpPage } from '../HelpPage'
import { LegalNoticePage } from './LegalNoticePage'
import { PrivacyPage } from './PrivacyPage'
import { SalesTermsPage } from './SalesTermsPage'
import { TermsPage } from './TermsPage'

const publisher = {
  name: 'Example Seller EI',
  address: '1 Example Street, 00000 Exampletown',
  phone: '+33 0 00 00 00 00',
  email: 'legal@example.com',
  registration: '000 000 000',
  host: 'Example Host, 2 Example Street',
  mediator: 'Example Mediator, mediator.example.com',
}

describe('the text pages', () => {
  it.each([
    ['Help', HelpPage],
    ['Terms of use', TermsPage],
    ['Terms of sale', SalesTermsPage],
    ['Privacy policy', PrivacyPage],
    ['Legal notice', LegalNoticePage],
  ])('%s has no accessibility problem', async (title, Page) => {
    stubSiteApi(buildSiteResponse({ publisher }))
    const { page } = renderOnSite(<Page />)

    expect(screen.getByRole('heading', { level: 1, name: title })).toBeVisible()
    await expectNoAxeViolations(page)
  })

  it('links every help topic to its section', () => {
    const { page } = renderOnSite(<HelpPage />)
    const links = within(screen.getByRole('navigation', { name: 'Help topics' })).getAllByRole(
      'link',
    )

    for (const link of links) {
      expect(page.querySelector(link.getAttribute('href') ?? '')).toHaveTextContent(
        link.textContent,
      )
    }
  })

  it('shows the details of the publisher', async () => {
    stubSiteApi(buildSiteResponse({ publisher }))
    renderOnSite(<LegalNoticePage />)

    expect(await screen.findByText(publisher.address)).toBeVisible()
    for (const value of [publisher.name, publisher.phone, publisher.registration, publisher.host]) {
      expect(screen.getByText(value)).toBeVisible()
    }
    expect(screen.getByRole('link', { name: publisher.email })).toHaveAttribute(
      'href',
      `mailto:${publisher.email}`,
    )
    expect(screen.queryByText('VAT number')).toBeNull()
  })

  it('names the seller and the mediator in the terms of sale', async () => {
    stubSiteApi(buildSiteResponse({ publisher }))
    renderOnSite(<SalesTermsPage />)

    expect((await screen.findAllByText(publisher.name)).length).toBeGreaterThan(0)
    expect(screen.getByText(publisher.mediator)).toBeVisible()
    expect(screen.getByText(publisher.phone)).toBeVisible()
  })

  it('mentions no phone and no mediator when none is set', async () => {
    stubSiteApi(buildSiteResponse({ publisher: { ...publisher, phone: null, mediator: null } }))
    renderOnSite(<SalesTermsPage />)

    expect((await screen.findAllByText(publisher.name)).length).toBeGreaterThan(0)
    expect(screen.queryByText(/^Phone$|mediator|not published yet/)).toBeNull()
  })

  it('marks a detail that is not set', async () => {
    stubSiteApi(buildSiteResponse())
    renderOnSite(<LegalNoticePage />)

    expect((await screen.findAllByText('not published yet')).length).toBe(5)
  })

  it('says when the details could not be loaded', async () => {
    stubSiteApi(null)
    renderOnSite(<LegalNoticePage />)

    expect((await screen.findAllByText(/could not be loaded/)).length).toBe(5)
  })
})
