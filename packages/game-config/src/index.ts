/**
 * `@beltwork/game-config`: schemas, types and validation for the files in `gameconfig/`.
 *
 * This entry point has no Node.js dependency. The file loader lives in
 * `@beltwork/game-config/loader`.
 */
export * from './catalog.js'
export * from './files.js'
export * from './issues.js'
export * from './references.js'
export * from './rules/assets.js'
export * from './rules/blueprints.js'
export * from './rules/bots.js'
export * from './rules/buildings.js'
export * from './rules/contracts.js'
export * from './rules/new-station.js'
export * from './rules/objectives.js'
export * from './rules/power.js'
export * from './rules/trade-dock.js'
export * from './rules/world.js'
export type { ReferenceRule } from './rules/shared.js'
export * from './schemas/asteroids.js'
export * from './schemas/assets.js'
export * from './schemas/blueprints.js'
export * from './schemas/bots.js'
export * from './schemas/buildings.js'
export * from './schemas/common.js'
export * from './schemas/contracts.js'
export * from './schemas/hubs.js'
export * from './schemas/map.js'
export * from './schemas/new-station.js'
export * from './schemas/objectives.js'
export * from './schemas/resources.js'
