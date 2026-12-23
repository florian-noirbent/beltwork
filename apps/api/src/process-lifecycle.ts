import { GameConfigError } from '@beltwork/game-config'
import { loadApiGameConfig, type ApiGameConfig } from './game-config.js'
import type { AppLogger } from './types/api.js'

/**
 * The long-running processes of the API workspace: the HTTP API (`index.ts`), the worker
 * (`worker.ts`) and the bots (`bots.ts`). The name starts their boot error message.
 */
export type ProcessName = 'API' | 'Worker' | 'Bots'

/** Signals that start a graceful shutdown: `docker stop` sends SIGTERM, Ctrl+C sends SIGINT. */
export const SHUTDOWN_SIGNALS = ['SIGTERM', 'SIGINT'] as const

export type ShutdownSignal = (typeof SHUTDOWN_SIGNALS)[number]

/** What `exitOnShutdownSignal` needs from `process`, so tests can pass a stand-in. */
export type SignalTarget = {
  on(signal: ShutdownSignal, listener: (signal: ShutdownSignal) => void): unknown
  exit(code: number): void
}

/**
 * Loads and validates the game config at boot. An invalid game config ends the process with exit
 * code 1 and every issue on standard error, before it listens or polls.
 *
 * @param name Process name, at the start of the error message.
 * @param gameConfigDir Directory of the game config files (`GAME_CONFIG_DIR`).
 * @returns The game config.
 */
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
 * Shuts the process down gracefully on SIGTERM or SIGINT: logs `shutdown_started`, runs
 * `shutdown` (stop accepting work, wait for the work in progress, close the database pool), logs
 * `shutdown_completed` and exits with code 0. If `shutdown` throws, it logs `shutdown_failed` and
 * exits with code 1. A second signal while the shutdown runs logs `shutdown_forced` and exits with
 * code 1 at once, so an operator can always stop a process that hangs.
 *
 * @param logger Logger of the process.
 * @param shutdown Stops the process's work and releases its resources.
 * @param target The process to watch and exit. Defaults to `process`.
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
