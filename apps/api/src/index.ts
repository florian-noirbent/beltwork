import { GameConfigError } from '@beltwork/game-config'
import { env } from './config.js'
import { loadApiGameConfig, type ApiGameConfig } from './game-config.js'
import { startDomainEventsAgent } from './services/domain-events-agent.service.js'
import { buildServerWithServices } from './server.js'

/**
 * Boots the API server process: loads the game config, then listens on the configured port.
 *
 * An invalid game config stops the process before it listens, with every issue printed to
 * standard error.
 *
 * @returns Resolves when the server starts listening.
 */
async function start() {
  let gameConfig: ApiGameConfig
  try {
    gameConfig = await loadApiGameConfig(env.GAME_CONFIG_DIR)
  } catch (error) {
    if (error instanceof GameConfigError) {
      process.stderr.write(`API start aborted. ${error.message}\n`)
      process.exit(1)
    }
    throw error
  }

  const { app: server, services } = buildServerWithServices(gameConfig)
  const stopDomainEventsAgent = startDomainEventsAgent(services)
  server.addHook('onClose', (_instance, done) => {
    stopDomainEventsAgent()
    done()
  })

  try {
    await server.listen({
      port: env.PORT,
      host: '0.0.0.0',
    })
  } catch (error) {
    server.log.error(error)
    process.exit(1)
  }
}

/**
 * Starts the API runtime on module load.
 */
void start()
