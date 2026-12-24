import { runBotSession } from '@beltwork/bots'
import type { BotsConfig } from '@beltwork/game-config'
import { createAiBudget } from './bots/ai-budget.js'
import { buildBotsServer } from './bots/bots-server.js'
import { startBotsConsole } from './bots/console/console-server.js'
import { createLanguageModel } from './bots/llm/create-language-model.js'
import { secureRandom01 } from './bots/random.js'
import { runBots } from './bots/run-bots.js'
import { env } from './config.js'
import { databaseUrl, handlePoolErrors, pool } from './db/client.js'
import { createBotMetrics } from './observability/bot-metrics.js'
import { exitOnShutdownSignal, loadGameConfigOrExit } from './process-lifecycle.js'

/**
 * Boots the bots process (ADR-0015). It builds the API's server without listening and injects the
 * bots' requests, so the bots keep to the rules, locks and limits of every player. Several
 * processes may run: one plays and the others wait (`runBots`).
 *
 * It refuses `TEST_CLOCK_ENABLED`, whose offset only the API process sees.
 */
async function start() {
  if (env.TEST_CLOCK_ENABLED) {
    process.stderr.write(
      'Bots start aborted. TEST_CLOCK_ENABLED is on: only the API sees the offset of the test clock, and the bots would play at other times than the game.\n',
    )
    process.exit(1)
  }
  const gameConfig = await loadGameConfigOrExit('Bots', env.GAME_CONFIG_DIR)

  const { app, services } = buildBotsServer(gameConfig)
  handlePoolErrors(pool, services.logger, () => services.metrics.dbPoolClientErrors.inc({}))
  await app.ready()

  const model = createLanguageModel(env)
  if (model === null) {
    services.logger.warn('bots_model_not_configured')
  }
  // The types of the behaviour ask for a mutable config.
  const config = structuredClone(services.catalog.config.bots) as BotsConfig
  const stopBots = runBots(
    {
      services,
      app,
      config,
      metrics: createBotMetrics(services.metrics.registry),
      model,
      takeAiCall: createAiBudget(services, config.ai.max_calls_per_day),
      runSession: runBotSession,
      random: secureRandom01,
    },
    { connectionString: databaseUrl },
  )
  const botsConsole =
    env.BOTS_CONSOLE_PORT === undefined || env.BOTS_CONSOLE_TOKEN === undefined
      ? null
      : await startBotsConsole({
          services,
          port: env.BOTS_CONSOLE_PORT,
          token: env.BOTS_CONSOLE_TOKEN,
          logger: services.logger,
        })

  exitOnShutdownSignal(services.logger, async () => {
    await stopBots()
    await botsConsole?.close()
    await app.close()
    await pool.end()
  })
}

void start()
