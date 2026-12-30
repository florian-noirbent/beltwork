import { afterEach, describe, expect, it } from 'vitest'
import { findGuideElement } from './useGuideRing'

const TARGETS = ['deploy', 'scan', 'nav:/map', 'menu']

function find(html: string) {
  document.body.innerHTML = html
  return findGuideElement(TARGETS)?.textContent ?? null
}

describe('findGuideElement', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('picks the press that comes last among those the player can make', () => {
    const nav = '<a data-guide="nav:/map">Map</a>'
    expect(find(nav)).toBe('Map')
    expect(find(`${nav}<button data-guide="scan">Scan</button>`)).toBe('Scan')
    expect(
      find(
        '<button data-guide="scan">Scan</button><button data-guide="deploy" disabled>Go</button>',
      ),
    ).toBe('Scan')
  })

  it('leads nowhere from the page that a link opens', () => {
    expect(
      find(
        '<a data-guide="nav:/map" aria-current="page">Map</a><button data-guide="menu">Menu</button>',
      ),
    ).toBeNull()
  })
})
