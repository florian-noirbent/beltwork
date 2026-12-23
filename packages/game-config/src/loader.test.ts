import { cp, mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { GAME_CONFIG_KEYS } from './files.js'
import { formatIssue, GameConfigError } from './issues.js'
import {
  defaultGameConfigDir,
  findUnregisteredConfigFiles,
  loadGameCatalog,
  readGameConfigFiles,
} from './loader.js'

async function loadError(dir: string): Promise<GameConfigError> {
  try {
    await loadGameCatalog(dir)
  } catch (error) {
    if (error instanceof GameConfigError) {
      return error
    }
    throw error
  }
  throw new Error('expected loadGameCatalog to fail')
}

describe('defaultGameConfigDir', () => {
  it('points at the repository gameconfig directory', async () => {
    const readme = await readFile(join(defaultGameConfigDir(), 'README.md'), 'utf8')
    expect(readme).toContain('Beltwork Game Config')
  })
})

describe('loadGameCatalog', () => {
  let dir: string

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'beltwork-gameconfig-'))
    await cp(defaultGameConfigDir(), dir, { recursive: true })
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('loads the real config from the default directory', async () => {
    const catalog = await loadGameCatalog()
    expect(catalog.buildingsById.has('mining_docks')).toBe(true)
  })

  it('loads a copy of the config from another directory', async () => {
    const catalog = await loadGameCatalog(dir)
    expect(catalog.resourcesById.has('water')).toBe(true)
  })

  it('reports missing files and invalid JSON together, with the directory', async () => {
    await unlink(join(dir, 'map.json'))
    await writeFile(join(dir, 'resources.json'), '{ "resources": [', 'utf8')

    const error = await loadError(dir)
    expect(error.message.split('\n')[0]).toBe(`Invalid game config in ${dir} (2 issues):`)
    expect(error.issues.map(formatIssue)).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^map\.json: cannot read file: ENOENT/),
        expect.stringMatching(/^resources\.json: invalid JSON: /),
      ]),
    )
  })

  it('still validates the files it could read when another file is missing', async () => {
    await unlink(join(dir, 'new-station.json'))
    await writeFile(join(dir, 'map.json'), '{ "coordinate_system": "polar" }', 'utf8')
    await writeFile(join(dir, 'market.json'), '{}', 'utf8')

    const error = await loadError(dir)
    expect(error.issues.map(formatIssue)).toEqual([
      expect.stringMatching(/^new-station\.json: cannot read file: ENOENT/),
      'map.json at coordinate_system: Invalid input: expected "cartesian_2d"',
      'map.json at world_bounds: Invalid input: expected object, received undefined',
      'map.json at spawn_constraints: Invalid input: expected object, received undefined',
      'map.json at station_spawn_rules: Invalid input: expected object, received undefined',
      'map.json at inactive_stations: Invalid input: expected object, received undefined',
      'map.json at asteroid_spawn_rules: Invalid input: expected object, received undefined',
      'market.json: no schema covers this file; register it in packages/game-config/src/files.ts',
    ])
  })

  it('reports a JSON file that has no schema next to schema issues', async () => {
    await writeFile(join(dir, 'market.json'), '{}', 'utf8')
    const map = JSON.parse(await readFile(join(dir, 'map.json'), 'utf8')) as {
      world_bounds: { max_y: number }
    }
    map.world_bounds.max_y = -1
    await writeFile(join(dir, 'map.json'), JSON.stringify(map), 'utf8')

    const error = await loadError(dir)
    expect(error.issues.map(formatIssue)).toEqual([
      'map.json at world_bounds.max_y: must be greater than min_y',
      'market.json: no schema covers this file; register it in packages/game-config/src/files.ts',
    ])
  })

  it('reports every file when the directory does not exist', async () => {
    const error = await loadError(join(dir, 'missing'))
    expect(error.issues).toHaveLength(GAME_CONFIG_KEYS.length)
  })
})

describe('readGameConfigFiles and findUnregisteredConfigFiles', () => {
  it('read the real directory without issues', async () => {
    const { raw, issues } = await readGameConfigFiles(defaultGameConfigDir())
    expect(issues).toEqual([])
    expect(Object.keys(raw)).toHaveLength(GAME_CONFIG_KEYS.length)
    expect(await findUnregisteredConfigFiles(defaultGameConfigDir())).toEqual([])
  })
})
