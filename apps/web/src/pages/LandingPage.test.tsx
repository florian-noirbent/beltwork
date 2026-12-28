import { act, fireEvent, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { expectNoAxeViolations } from '../test/axe'
import { buildAuthSession } from '../test/fixtures/authSession'
import { renderOnSite } from '../test/fixtures/siteHarness'
import { LandingPage } from './LandingPage'

function renderLandingPage(onStartNow: () => Promise<void> = () => Promise.resolve()) {
  return renderOnSite(<LandingPage onStartNow={onStartNow} />)
}

describe('LandingPage', () => {
  it('presents the game and links to the login page, with no axe violation', async () => {
    const { page } = renderLandingPage()

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/trading station/i)
    expect(
      within(screen.getByRole('banner')).getByRole('link', { name: 'Log in' }),
    ).toHaveAttribute('href', '/login')
    await expectNoAxeViolations(page)
  })

  it('links to the terms and the privacy policy under each start button', () => {
    renderLandingPage()

    expect(screen.getAllByRole('link', { name: 'terms' })).toHaveLength(2)
    expect(screen.getAllByRole('link', { name: 'privacy policy' })[0]).toHaveAttribute(
      'href',
      '/legal/privacy',
    )
  })

  it('leads a player back to their station and creates no guest', async () => {
    const { page } = renderOnSite(<LandingPage onStartNow={() => Promise.resolve()} />, {
      path: '/about',
      session: buildAuthSession(),
    })

    // In the header, at the top and at the end of the page.
    const links = screen.getAllByRole('link', { name: 'Back to your station' })
    expect(links).toHaveLength(3)
    links.forEach((link) => expect(link).toHaveAttribute('href', '/station'))
    expect(screen.queryByRole('button', { name: 'Start now' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Log in' })).not.toBeInTheDocument()
    await expectNoAxeViolations(page)
  })

  it('describes its three screenshots', () => {
    renderLandingPage()

    const section = screen.getByRole('region', { name: 'See the game in play' })
    expect(within(section).getAllByRole('img', { name: /./ })).toHaveLength(3)
  })

  it('creates one guest, however often the buttons are pressed', async () => {
    let finish = () => {}
    const onStartNow = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)))
    renderLandingPage(onStartNow)

    fireEvent.click(screen.getAllByRole('button', { name: 'Start now' })[0])
    const waiting = screen.getAllByRole('button', { name: 'Starting...' })
    expect(waiting).toHaveLength(2)
    waiting.forEach((button) => fireEvent.click(button))

    expect(onStartNow).toHaveBeenCalledTimes(1)
    await act(async () => finish())
  })

  it('says when no station could be created, and lets the visitor try again', async () => {
    renderLandingPage(() => Promise.reject(new Error('offline')))

    fireEvent.click(screen.getAllByRole('button', { name: 'Start now' })[0])

    expect((await screen.findAllByRole('alert'))[0]).toHaveTextContent(/could not be created/i)
    expect(screen.getAllByRole('button', { name: 'Start now' })[0]).toBeEnabled()
  })

  it('switches the example station', () => {
    renderLandingPage()
    const firstDay = screen.getByRole('button', { name: 'First day' })
    expect(firstDay).toHaveAttribute('aria-pressed', 'false')

    fireEvent.click(firstDay)

    expect(firstDay).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText(/a new station has a reactor/i)).toBeInTheDocument()
  })

  it('selects one advanced good at a time', () => {
    renderLandingPage()

    fireEvent.click(screen.getByRole('button', { name: 'Station Parts' }))

    expect(screen.getByRole('button', { name: 'Station Parts' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.getByRole('button', { name: 'Rig Kits' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  })
})
