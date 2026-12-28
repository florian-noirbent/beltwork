import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { expectNoAxeViolations } from '../test/axe'
import { LandingPage } from './LandingPage'

function renderLandingPage(onStartNow: () => Promise<void> = () => Promise.resolve()) {
  return render(
    <MemoryRouter>
      <LandingPage onStartNow={onStartNow} />
    </MemoryRouter>,
  )
}

describe('LandingPage', () => {
  it('presents the game and links to the login page, with no axe violation', async () => {
    const { container } = renderLandingPage()

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/trading station/i)
    expect(
      within(screen.getByRole('banner')).getByRole('link', { name: 'Log in' }),
    ).toHaveAttribute('href', '/login')
    await expectNoAxeViolations(container)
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
