import { describe, expect, it } from 'vitest'
import { readRealRawConfig, setAt } from '../test-support/fixtures.js'
import { helpConfigSchema } from './help.js'

function messagesAfter(path: (string | number)[], value: unknown): string[] {
  const { help } = readRealRawConfig()
  setAt(help, path, value)
  return helpConfigSchema.safeParse(help).error?.issues.map(({ message }) => message) ?? []
}

describe('helpConfigSchema', () => {
  it('refuses a value range that is upside down', () => {
    expect(messagesAfter(['crates', 0, 'max_value_credits'], 1999)).toEqual([
      'must be at least min_value_credits',
    ])
  })

  it('refuses a crate that is out of the order of the tiers', () => {
    expect(messagesAfter(['crates', 1, 'tier'], 3)).toEqual([
      'must be 2: the crates follow the station tiers',
    ])
  })

  it('refuses too few resources for different options', () => {
    expect(messagesAfter(['crates', 0, 'resource_keys'], ['water', 'metals'])).toEqual([
      '2 resources do not make 3 different crates of 2',
    ])
  })
})
