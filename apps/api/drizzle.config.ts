import { defineConfig } from 'drizzle-kit'

/**
 * Drizzle Kit configuration of `npm run db:generate`, which compares `src/db/schema.ts` with the
 * snapshots in `drizzle/meta` and writes the next migration. It never connects to a database, so
 * no credentials are configured: migrations are applied by `npm run db:migrate`
 * (`src/db/migrate.ts`).
 */
export default defineConfig({
  out: './drizzle',
  schema: './src/db/schema.ts',
  dialect: 'postgresql',
})
