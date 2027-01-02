import type { ExtractorType } from '@lingui/conf'
import { gameTextId } from '../../packages/contracts/src/languages'

/** The fields of `gameconfig/<file>.json` that a player reads, at any depth. */
const PLAYER_TEXTS: Readonly<Record<string, readonly string[]>> = {
  'asteroids.json': ['name'],
  'blueprints.json': ['name', 'description'],
  'buildings.json': ['name', 'description'],
  'hubs.json': ['name'],
  'objectives.json': ['title', 'hint'],
  'resources.json': ['name'],
  'shop.json': ['name', 'description', 'perks'],
}

function collectTexts(value: unknown, fields: readonly string[], texts: string[]): void {
  if (Array.isArray(value)) {
    value.forEach((entry) => collectTexts(entry, fields, texts))
    return
  }
  if (typeof value !== 'object' || value === null) {
    return
  }
  for (const [field, entry] of Object.entries(value)) {
    if (!fields.includes(field)) {
      collectTexts(entry, fields, texts)
      continue
    }
    texts.push(...[entry].flat().filter((text) => typeof text === 'string'))
  }
}

/** Reads the names and texts of the game data into the catalogues, for `gameText` of the web app. */
export const gameConfigExtractor: ExtractorType = {
  match: (filename) => filename.endsWith('.json') && fileName(filename) in PLAYER_TEXTS,
  extract(filename, code, onMessageExtracted) {
    const texts: string[] = []
    collectTexts(JSON.parse(code), PLAYER_TEXTS[fileName(filename)], texts)
    for (const message of texts) {
      onMessageExtracted({
        id: gameTextId(message),
        message,
        origin: [filename, 1],
        placeholders: {},
      })
    }
  },
}

function fileName(path: string): string {
  return path.split(/[\\/]/).at(-1) ?? path
}
