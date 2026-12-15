import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { createDeferred } from './test/rowLocks.js'
import { createTestLogger } from './test/testLogger.js'
import {
  exitOnShutdownSignal,
  type ShutdownSignal,
  type SignalTarget,
} from './process-lifecycle.js'

/** A stand-in for `process`: signals are emitted by the test, and `exit` is a mock. */
function createSignalTarget() {
  const emitter = new EventEmitter()
  const exit = vi.fn<(code: number) => void>()
  const target: SignalTarget = {
    on: (signal, listener) => emitter.on(signal, listener),
    exit,
  }
  return {
    target,
    exit,
    send: (signal: ShutdownSignal) => emitter.emit(signal, signal),
  }
}

/** Lets the shutdown's pending promise callbacks run. */
const settle = () => new Promise((resolve) => setImmediate(resolve))

describe('exitOnShutdownSignal', () => {
  it.each(['SIGTERM', 'SIGINT'] as const)(
    'runs the shutdown on %s, then exits with code 0',
    async (signal) => {
      const { target, exit, send } = createSignalTarget()
      const logger = createTestLogger()
      const release = createDeferred()
      const shutdown = vi.fn(() => release.promise)
      exitOnShutdownSignal(logger, shutdown, target)

      send(signal)
      await settle()
      expect(shutdown).toHaveBeenCalledTimes(1)
      expect(logger.info).toHaveBeenCalledWith({ signal }, 'shutdown_started')
      expect(exit).not.toHaveBeenCalled()

      release.resolve()
      await settle()
      expect(logger.info).toHaveBeenCalledWith('shutdown_completed')
      expect(exit).toHaveBeenCalledExactlyOnceWith(0)
    },
  )

  it('exits with code 1 when the shutdown throws', async () => {
    const { target, exit, send } = createSignalTarget()
    const logger = createTestLogger()
    const error = new Error('pool already closed')
    exitOnShutdownSignal(logger, () => Promise.reject(error), target)

    send('SIGTERM')
    await settle()

    expect(logger.error).toHaveBeenCalledWith({ err: error }, 'shutdown_failed')
    expect(exit).toHaveBeenCalledExactlyOnceWith(1)
  })

  it('exits with code 1 at once on a second signal, without a second shutdown', async () => {
    const { target, exit, send } = createSignalTarget()
    const logger = createTestLogger()
    const shutdown = vi.fn(() => createDeferred().promise)
    exitOnShutdownSignal(logger, shutdown, target)

    send('SIGTERM')
    await settle()
    send('SIGINT')
    await settle()

    expect(shutdown).toHaveBeenCalledTimes(1)
    expect(logger.warn).toHaveBeenCalledWith({ signal: 'SIGINT' }, 'shutdown_forced')
    expect(exit).toHaveBeenCalledExactlyOnceWith(1)
  })
})
