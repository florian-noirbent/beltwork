import { describe, expect, it } from 'vitest'
import { formatGameConfigIssues, formatIssuePath, GameConfigError } from './issues.js'

describe('formatIssuePath', () => {
  it('writes keys with dots and indexes with brackets', () => {
    expect(formatIssuePath(['buildings', 4, 'unlock_prereqs', 'buildings_required', 0])).toBe(
      'buildings[4].unlock_prereqs.buildings_required[0]',
    )
  })

  it('names the root when the path is empty', () => {
    expect(formatIssuePath([])).toBe('(root)')
  })
})

describe('formatGameConfigIssues', () => {
  it('lists every issue under a header, sorted by file', () => {
    const message = formatGameConfigIssues(
      [
        {
          file: 'map.json',
          path: ['world_bounds', 'max_x'],
          message: 'must be greater than min_x',
        },
        { file: 'extra.json', path: [], message: 'no schema covers this file' },
      ],
      '/srv/gameconfig',
    )
    expect(message).toBe(
      [
        'Invalid game config in /srv/gameconfig (2 issues):',
        '  - extra.json: no schema covers this file',
        '  - map.json at world_bounds.max_x: must be greater than min_x',
      ].join('\n'),
    )
  })

  it('uses the singular for one issue and omits the source when none is given', () => {
    expect(formatGameConfigIssues([{ file: 'a.json', path: [], message: 'bad' }])).toBe(
      'Invalid game config (1 issue):\n  - a.json: bad',
    )
  })
})

describe('GameConfigError', () => {
  it('keeps the issues and shows them in its message', () => {
    const issues = [{ file: 'map.json', path: ['coordinate_system'], message: 'wrong' }]
    const error = new GameConfigError(issues)
    expect(error).toBeInstanceOf(Error)
    expect(error.name).toBe('GameConfigError')
    expect(error.issues).toEqual(issues)
    expect(error.message).toContain('map.json at coordinate_system: wrong')
  })
})
