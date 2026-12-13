/**
 * `npm run asteroids:generate`: tops the asteroid belt up to its target, the belt step of
 * `npm run world:bootstrap` alone.
 */
import { describeAsteroidBeltReport, topUpAsteroidBelt } from '../services/asteroid-belt.service.js'
import { runScript } from './run-script.js'

runScript('asteroids:generate', async ({ db, loadCatalog }) => {
  const report = await topUpAsteroidBelt({ db, catalog: await loadCatalog() })
  return [describeAsteroidBeltReport(report)]
})
