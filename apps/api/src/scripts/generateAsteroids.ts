/**
 * `npm run asteroids:generate`: tops the asteroid belt up to its target at the system clock time,
 * the belt step of `npm run world:bootstrap` alone. It does not schedule the top-up event.
 */
import { systemClock } from '../clock.js'
import { describeAsteroidBeltReport, topUpAsteroidBelt } from '../services/asteroid-belt.service.js'
import { runScript } from './run-script.js'

runScript('asteroids:generate', async ({ db, loadCatalog }) => {
  const report = await topUpAsteroidBelt({ db, catalog: await loadCatalog() }, systemClock.now())
  return [describeAsteroidBeltReport(report)]
})
