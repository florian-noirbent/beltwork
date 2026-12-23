import type { z } from 'zod'
import { asteroidsConfigSchema } from './schemas/asteroids.js'
import { gameAssetsConfigSchema, pageAssetsConfigSchema } from './schemas/assets.js'
import { blueprintsConfigSchema } from './schemas/blueprints.js'
import { botsConfigSchema } from './schemas/bots.js'
import { buildingsConfigSchema } from './schemas/buildings.js'
import { contractsConfigSchema } from './schemas/contracts.js'
import { hubsConfigSchema } from './schemas/hubs.js'
import { mapConfigSchema } from './schemas/map.js'
import { newStationConfigSchema } from './schemas/new-station.js'
import { objectivesConfigSchema } from './schemas/objectives.js'
import { resourcesConfigSchema } from './schemas/resources.js'

/**
 * The registry of game config files: one entry per file in `gameconfig/`, with its schema.
 *
 * This is the single list that the loader, `npm run config:validate` and the catalog types are
 * built from. A JSON file in `gameconfig/` that is not listed here fails validation, so every
 * config file has a schema.
 */
export const GAME_CONFIG_FILES = {
  resources: { fileName: 'resources.json', schema: resourcesConfigSchema },
  buildings: { fileName: 'buildings.json', schema: buildingsConfigSchema },
  blueprints: { fileName: 'blueprints.json', schema: blueprintsConfigSchema },
  asteroids: { fileName: 'asteroids.json', schema: asteroidsConfigSchema },
  map: { fileName: 'map.json', schema: mapConfigSchema },
  hubs: { fileName: 'hubs.json', schema: hubsConfigSchema },
  contracts: { fileName: 'contracts.json', schema: contractsConfigSchema },
  newStation: { fileName: 'new-station.json', schema: newStationConfigSchema },
  objectives: { fileName: 'objectives.json', schema: objectivesConfigSchema },
  bots: { fileName: 'bots.json', schema: botsConfigSchema },
  gameAssets: { fileName: 'game_assets.json', schema: gameAssetsConfigSchema },
  pageAssets: { fileName: 'page-assets.json', schema: pageAssetsConfigSchema },
} as const satisfies Record<string, { fileName: string; schema: z.ZodType }>

/** Key of one config file in {@link GAME_CONFIG_FILES}, such as `buildings` or `newStation`. */
export type GameConfigKey = keyof typeof GAME_CONFIG_FILES

/** Keys of {@link GAME_CONFIG_FILES}, in registry order. */
export const GAME_CONFIG_KEYS = Object.keys(GAME_CONFIG_FILES) as GameConfigKey[]

/** Every config file after schema validation, keyed by {@link GameConfigKey}. */
export type GameConfig = {
  [K in GameConfigKey]: z.output<(typeof GAME_CONFIG_FILES)[K]['schema']>
}

/** Every config file as parsed JSON, before validation. */
export type RawGameConfig = Record<GameConfigKey, unknown>
