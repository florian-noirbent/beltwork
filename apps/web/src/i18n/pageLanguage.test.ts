import { afterEach, describe, expect, it, vi } from 'vitest'
import { rememberChosenLanguage } from './languages'
import { choosePageLanguage } from './pageLanguage'

function openPage(address: string, browserLanguages: string[]) {
  window.history.replaceState(null, '', address)
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue(browserLanguages)
}

const address = () => `${window.location.pathname}${window.location.search}${window.location.hash}`

describe('choosePageLanguage', () => {
  afterEach(() => {
    localStorage.clear()
    window.history.replaceState(null, '', '/')
  })

  it('is French for a French browser, at the French address of the page', () => {
    openPage('/help?topic=bug#account', ['fr-FR', 'en'])

    expect(choosePageLanguage()).toBe('fr')
    expect(address()).toBe('/fr/help?topic=bug#account')
  })

  it('opens the French landing page at /fr', () => {
    openPage('/', ['fr'])

    expect(choosePageLanguage()).toBe('fr')
    expect(address()).toBe('/fr')
  })

  it('is English for any other browser, at the same address', () => {
    openPage('/help', ['de-DE', 'en'])

    expect(choosePageLanguage()).toBe('en')
    expect(address()).toBe('/help')
  })

  it('is the last choice of the player rather than the language of the browser', () => {
    rememberChosenLanguage('en')
    openPage('/', ['fr-FR'])

    expect(choosePageLanguage()).toBe('en')
    expect(address()).toBe('/')
  })

  it('is the language that the address names before anything else', () => {
    rememberChosenLanguage('en')
    openPage('/fr/legal/terms', ['en-US'])

    expect(choosePageLanguage()).toBe('fr')
    expect(address()).toBe('/fr/legal/terms')
  })

  it('takes no other path for a language', () => {
    openPage('/friends', ['en-US'])

    expect(choosePageLanguage()).toBe('en')
    expect(address()).toBe('/friends')
  })
})
