import { screen, within } from '@testing-library/react'
import { Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { expectNoAxeViolations } from '../../test/axe'
import { buildAuthSession } from '../../test/fixtures/authSession'
import { renderOnSite } from '../../test/fixtures/siteHarness'
import { SiteLayout } from './SiteLayout'
import { SitePage, SiteSection } from './SitePage'

const page = (
  <Routes>
    <Route element={<SiteLayout />}>
      <Route
        path="*"
        element={
          <SitePage title="Rules" intro="In short." updatedOn="28 December 2026">
            <SiteSection title="Trade" id="trade">
              <p>Be fair.</p>
            </SiteSection>
          </SitePage>
        }
      />
    </Route>
  </Routes>
)

describe('SiteLayout', () => {
  it('frames a page for a visitor, with links to every page of the site', async () => {
    const { page: container, unmount } = renderOnSite(page, { path: '/help' })

    const header = within(screen.getByRole('banner'))
    expect(header.getByRole('link', { name: 'Beltwork' })).toHaveAttribute('href', '/')
    expect(header.getByRole('link', { name: 'Log in' })).toHaveAttribute('href', '/login')
    expect(header.getByRole('link', { name: 'Help' })).toHaveAttribute('aria-current', 'page')
    const footer = within(screen.getByRole('navigation', { name: 'Footer' }))
    expect(
      footer.getAllByRole('link').map((link) => [link.textContent, link.getAttribute('href')]),
    ).toEqual([
      ['About', '/about'],
      ['Help', '/help'],
      ['Contact', '/contact'],
      ['Terms', '/legal/terms'],
      ['Terms of sale', '/legal/sales'],
      ['Privacy', '/legal/privacy'],
      ['Legal notice', '/legal/notice'],
      ['Withdraw from a purchase', '/withdraw'],
      ['Source code', expect.stringContaining('https://github.com/')],
    ])
    expect(screen.getByRole('heading', { level: 1, name: 'Rules' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'Trade' })).toBeInTheDocument()
    expect(screen.getByText('Last updated on 28 December 2026')).toBeInTheDocument()
    expect(document.title).toBe('Rules - Beltwork')
    await expectNoAxeViolations(container)

    unmount()
    expect(document.title).toBe('Beltwork')
  })

  it('leads a player back to their station', () => {
    renderOnSite(page, { session: buildAuthSession() })

    const header = within(screen.getByRole('banner'))
    expect(header.getByRole('link', { name: 'Back to your station' })).toHaveAttribute(
      'href',
      '/station',
    )
    expect(header.getByRole('link', { name: 'Beltwork' })).toHaveAttribute('href', '/about')
    expect(header.queryByRole('link', { name: 'Log in' })).not.toBeInTheDocument()
  })

  it('opens at the section that the address names', () => {
    const scrolled = vi.fn(function (this: Element) {
      return this.id
    })
    Element.prototype.scrollIntoView = scrolled
    renderOnSite(page, { path: '/help#trade' })

    expect(scrolled).toHaveReturnedWith('trade')
  })
})
