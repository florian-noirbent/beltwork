import { fileURLToPath } from 'node:url'
import { config } from 'dotenv'
import { parseEnv } from './env-schema.js'

// `apps/api/.env`, from any working directory: `npm run coverage` runs at the repository root.
config({ path: fileURLToPath(new URL('../.env', import.meta.url)), quiet: true })

/**
 * Importing this module throws `EnvConfigError` when the environment is invalid. `env-schema.ts`
 * has no such side effect.
 */
export const env = parseEnv(process.env)
