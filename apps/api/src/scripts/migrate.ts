/**
 * `npm run db:migrate`: applies the pending migrations of `apps/api/drizzle` to `DATABASE_URL`.
 * The `migrate` service of Docker Compose runs the compiled file.
 */
import { runMigrations } from '../db/migrate.js'
import { runScript } from './run-script.js'

runScript('db:migrate', async ({ db }) => {
  await runMigrations(db)
  return ['Migrations applied.']
})
