import { fileURLToPath } from 'node:url'
import { config } from 'dotenv'
import { parseEnv } from './env-schema.js'

// `apps/api/.env`, from any working directory: `npm run coverage` runs at the repository root.
config({ path: fileURLToPath(new URL('../.env', import.meta.url)), quiet: true })

/**
 * Configuration of this process, from `process.env` after loading `.env`. Importing this module
 * throws `EnvConfigError` when the environment is invalid, so no process runs with a refused
 * configuration. The schema and `parseEnv` live in `env-schema.ts`, which has no side effect and
 * can be imported without reading the environment.
 */
export const env = parseEnv(process.env)
