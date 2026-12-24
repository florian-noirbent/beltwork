import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  GAME_CONFIG_FILES,
  GAME_CONFIG_KEYS,
  type GameConfig,
  type RawGameConfig,
} from '../files.js'
import { defaultGameConfigDir } from '../loader.js'

export function readRealRawConfig(): RawGameConfig {
  const dir = defaultGameConfigDir()
  return Object.fromEntries(
    GAME_CONFIG_KEYS.map((key) => [
      key,
      JSON.parse(readFileSync(join(dir, GAME_CONFIG_FILES[key].fileName), 'utf8')) as unknown,
    ]),
  ) as RawGameConfig
}

/** The real files are valid, so a test can break its copy directly. */
export function readRealConfig(): GameConfig {
  return readRealRawConfig() as GameConfig
}

type Container = Record<PropertyKey, unknown>

function containerAt(root: unknown, path: readonly PropertyKey[]): Container {
  let current: unknown = root
  for (const key of path) {
    if (current === null || typeof current !== 'object') {
      throw new Error(`test fixture has no object at ${String(key)}`)
    }
    current = (current as Container)[key]
  }
  if (current === null || typeof current !== 'object') {
    throw new Error(`test fixture has no object at ${path.map(String).join('.')}`)
  }
  return current as Container
}

function splitPath(path: readonly PropertyKey[]): [readonly PropertyKey[], PropertyKey] {
  const last = path.at(-1)
  if (last === undefined) {
    throw new Error('path must not be empty')
  }
  return [path.slice(0, -1), last]
}

export function getAt(root: unknown, path: readonly PropertyKey[]): unknown {
  const [parent, key] = splitPath(path)
  return containerAt(root, parent)[key]
}

/** Arrays accept an index equal to their length. */
export function setAt(root: unknown, path: readonly PropertyKey[], value: unknown): void {
  const [parent, key] = splitPath(path)
  containerAt(root, parent)[key] = value
}

export function deleteAt(root: unknown, path: readonly PropertyKey[]): void {
  const [parent, key] = splitPath(path)
  delete containerAt(root, parent)[key]
}
