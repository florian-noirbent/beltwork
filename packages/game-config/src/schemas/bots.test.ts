import { describe, expect, it } from 'vitest'
import { formatIssuePath } from '../issues.js'
import { deleteAt, readRealRawConfig, setAt } from '../test-support/fixtures.js'
import { botsConfigSchema } from './bots.js'

/** A fresh copy of the real `bots.json`, as parsed JSON. */
function realBots(): object {
  return readRealRawConfig().bots as object
}

/** The paths of the issues of a file. */
function issuePaths(file: unknown): string[] {
  const result = botsConfigSchema.safeParse(file)
  return result.success ? [] : result.error.issues.map(({ path }) => formatIssuePath(path))
}

describe('the population of bots.json', () => {
  it('accepts the repository config', () => {
    expect(issuePaths(realBots())).toEqual([])
  })

  it.each([
    ['min_daily_active_players', 0],
    ['surplus_tolerance', 0],
    ['min_minutes_between_sessions', 0],
    ['default_name_permille', 0],
    ['default_name_permille', 1000],
    ['daily_replacement_permille', 0],
  ])('accepts %s at %d', (field, value) => {
    const file = realBots()
    setAt(file, ['population', field], value)
    expect(issuePaths(file)).toEqual([])
  })

  it.each([
    ['min_daily_active_players', -1],
    ['max_new_bots_per_hour', 0],
    ['max_retired_per_hour', 0],
    ['surplus_tolerance', -1],
    ['surplus_tolerance', 1.5],
    ['max_concurrent_sessions', 0],
    ['min_minutes_between_sessions', -1],
    ['default_name_permille', 1001],
  ])('refuses %s at %d', (field, value) => {
    const file = realBots()
    setAt(file, ['population', field], value)
    expect(issuePaths(file)).toEqual([`population.${field}`])
  })

  it.each(['surplus_tolerance', 'min_minutes_between_sessions', 'default_name_permille'])(
    'requires %s',
    (field) => {
      const file = realBots()
      deleteAt(file, ['population', field])
      expect(issuePaths(file)).toEqual([`population.${field}`])
    },
  )
})
