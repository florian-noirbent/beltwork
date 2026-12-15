/**
 * `npm run world:bootstrap`: brings the migrated database of `DATABASE_URL` to a playable state
 * (`bootstrapWorld`). Idempotent. The `bootstrap` service of Docker Compose runs the compiled
 * file after the `migrate` service.
 */
import { systemClock } from '../clock.js'
import {
  bootstrapWorld,
  describeWorldBootstrapReport,
} from '../services/world-bootstrap.service.js'
import { runScript } from './run-script.js'

runScript('world:bootstrap', async ({ db, loadCatalog }) => {
  const report = await bootstrapWorld({ db, catalog: await loadCatalog(), clock: systemClock })
  return describeWorldBootstrapReport(report)
})
