/**
 * `npm run db:reset`: wipes the database of `DATABASE_URL` (`DATABASE_URL_TEST` when `NODE_ENV`
 * is `test`), applies every migration and runs the world bootstrap. Refused when `NODE_ENV` is
 * `production`, and for a host other than `localhost`, `127.0.0.1` or `::1` unless `--force` is
 * given (`npm run db:reset -- --force`). Prints the target before dropping it.
 *
 * Not shipped in the API image: the Dockerfile deletes its compiled file.
 */
import { systemClock } from '../clock.js'
import {
  assertDatabaseResetAllowed,
  describeDatabaseTarget,
  parseDatabaseTarget,
  resetDatabaseSchema,
} from '../db/reset.js'
import { activeDatabaseUrl } from '../env-schema.js'
import {
  bootstrapWorld,
  describeWorldBootstrapReport,
} from '../services/world-bootstrap.service.js'
import { runScript } from './run-script.js'

runScript('db:reset', async ({ env, db, loadCatalog }) => {
  const guard = {
    env,
    target: parseDatabaseTarget(activeDatabaseUrl(env)),
    force: process.argv.slice(2).includes('--force'),
  }
  assertDatabaseResetAllowed(guard)
  // Loaded before the drop: an invalid game config stops the reset before anything is lost.
  const catalog = await loadCatalog()
  process.stdout.write(`Dropping ${describeDatabaseTarget(guard.target)}.\n`)
  await resetDatabaseSchema(db, guard)
  const report = await bootstrapWorld({ db, catalog, clock: systemClock })
  return ['Database dropped and migrated.', ...describeWorldBootstrapReport(report)]
})
