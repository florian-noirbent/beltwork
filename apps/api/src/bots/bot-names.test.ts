import { accountSettingsRequestSchema } from '@beltwork/contracts'
import { describe, expect, it } from 'vitest'
import { seededRandom } from '../test/botFixtures.js'
import { generateBotName, isAcceptableName } from './bot-names.js'

const names = (() => {
  const random = seededRandom(7)
  return Array.from({ length: 5000 }, () => generateBotName(random))
})()

describe('generateBotName', () => {
  it('makes names that the account settings accept as they are, short enough to read', () => {
    for (const name of names) {
      expect(accountSettingsRequestSchema.parse({ display_name: name }).display_name).toBe(name)
      expect(name).toMatch(/^[A-Za-z0-9][A-Za-z0-9_. ]*$/)
      expect(name.length).toBeGreaterThanOrEqual(3)
      expect(name.length).toBeLessThanOrEqual(24)
    }
  })

  it('makes varied names, in several styles', () => {
    expect(new Set(names.map((name) => name.toLowerCase())).size).toBeGreaterThan(4500)
    for (const style of [/^[a-z]+$/, /^[A-Z][a-z]+$/, /_/, / /, /\d$/, /[a-z][A-Z]/]) {
      const share = names.filter((name) => style.test(name)).length / names.length
      expect(share).toBeGreaterThan(0.03)
      expect(share).toBeLessThan(0.6)
    }
  })

  it('gives no name that is refused', () => {
    expect(names.filter((name) => !isAcceptableName(name))).toEqual([])
  })
})

describe('isAcceptableName', () => {
  it('refuses offensive pieces, also across words or written with digits, and loaded numbers', () => {
    expect(isAcceptableName('RustyComet42')).toBe(true)
    expect(isAcceptableName('Na_Zi')).toBe(false)
    expect(isAcceptableName('n4zi')).toBe(false)
    expect(isAcceptableName('comet88')).toBe(false)
    expect(isAcceptableName('comet188')).toBe(true)
  })
})
