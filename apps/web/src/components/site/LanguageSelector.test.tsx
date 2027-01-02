import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import { readChosenLanguage } from '../../i18n/languages'
import { LanguageSelector } from './LanguageSelector'

function renderSelector(address: string) {
  render(
    <MemoryRouter initialEntries={[address]}>
      <LanguageSelector />
    </MemoryRouter>,
  )
}

describe('LanguageSelector', () => {
  afterEach(() => localStorage.clear())

  it('links the same page in each language and marks the current one', () => {
    renderSelector('/help?topic=bug#account')

    const english = screen.getByRole('link', { name: 'English' })
    const french = screen.getByRole('link', { name: 'Français' })
    expect(english).toHaveAttribute('href', '/help?topic=bug#account')
    expect(english).toHaveAttribute('aria-current', 'true')
    expect(french).toHaveAttribute('href', '/fr/help?topic=bug#account')
    expect(french).toHaveAttribute('hreflang', 'fr')
    expect(french).not.toHaveAttribute('aria-current')
  })

  it('remembers the choice for the next visit', () => {
    renderSelector('/')
    const french = screen.getByRole('link', { name: 'Français' })
    // jsdom does not navigate.
    french.addEventListener('click', (event) => event.preventDefault())

    fireEvent.click(french)

    expect(readChosenLanguage()).toBe('fr')
  })
})
