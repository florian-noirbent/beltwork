import { GameConfigError } from '@beltwork/game-config'
import { loadApiGameConfig, type ApiGameConfig } from './game-config.js'
import type { AppLogger } from './types/api.js'

/** Starts the boot error message. */
type ProcessName = 'API' | 'Worker' | 'Bots'

/** `docker stop` sends SIGTERM, Ctrl+C sends SIGINT. */
const SHUTDOWN_SIGNALS = ['SIGTERM', 'SIGINT'] as const

export type ShutdownSignal = (typeof SHUTDOWN_SIGNALS)[number]

/** Lets tests pass a stand-in for `process`. */
export type SignalTarget = {
  on(signal: ShutdownSignal, listener: (signal: ShutdownSignal) => void): unknown
  exit(code: number): void
}

/** An invalid game config ends the process with exit code 1 before it listens or polls. */
export async function loadGameConfigOrExit(
  name: ProcessName,
  gameConfigDir: string | undefined,
): Promise<ApiGameConfig> {
  try {
    return await loadApiGameConfig(gameConfigDir)
  } catch (error) {
    if (error instanceof GameConfigError) {
      process.stderr.write(`${name} start aborted. ${error.message}\n`)
      process.exit(1)
    }
    throw error
  }
}

/**
 * A second signal while the shutdown runs exits at once with code 1, so an operator can always stop
 * a process that hangs.
 */
export function exitOnShutdownSignal(
  logger: AppLogger,
  shutdown: () => Promise<void>,
  target: SignalTarget = process,
): void {
  let shuttingDown = false

  async function onSignal(signal: ShutdownSignal) {
    if (shuttingDown) {
      logger.warn({ signal }, 'shutdown_forced')
      target.exit(1)
      return
    }

    shuttingDown = true
    logger.info({ signal }, 'shutdown_started')
    try {
      await shutdown()
    } catch (error) {
      logger.error({ err: error }, 'shutdown_failed')
      target.exit(1)
      return
    }
    logger.info('shutdown_completed')
    target.exit(0)
  }

  for (const signal of SHUTDOWN_SIGNALS) {
    target.on(signal, (received) => {
      void onSignal(received)
    })
  }
}
