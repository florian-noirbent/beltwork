import { defineConfig } from 'drizzle-kit'

/**
 * `npm run db:generate` compares `src/db/schema.ts` with the snapshots in `drizzle/meta` and writes
 * the next migration. It never connects to a database.
 */
export default defineConfig({
  out: './drizzle',
  schema: './src/db/schema.ts',
  dialect: 'postgresql',
})
