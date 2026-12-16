import { describe, expect, it } from 'vitest'
import { createExpiringValue } from './expiring-value.js'

/** A load that counts its calls and resolves or rejects when the test says so. */
function controlledLoad() {
  const pending: Array<{ resolve: (value: number) => void; reject: (error: Error) => void }> = []
  let calls = 0
  return {
    load: () =>
      new Promise<number>((resolve, reject) => {
        calls += 1
        pending.push({ resolve, reject })
      }),
    calls: () => calls,
    resolveLast: (value: number) => pending.at(-1)?.resolve(value),
    rejectLast: (error: Error) => pending.at(-1)?.reject(error),
  }
}

describe('createExpiringValue', () => {
  it('serves the loaded value until ttlMs after the load started, then loads again', async () => {
    let now = 1_000
    let next = 0
    const get = createExpiringValue({
      load: () => Promise.resolve((next += 1)),
      ttlMs: 60,
      now: () => now,
    })

    expect(await get()).toBe(1)
    now += 59
    expect(await get()).toBe(1)
    now += 1
    expect(await get()).toBe(2)
  })

  it('lets callers that arrive during a load wait for it, even past ttlMs', async () => {
    let now = 0
    const load = controlledLoad()
    const get = createExpiringValue({ load: load.load, ttlMs: 10, now: () => now })

    const first = get()
    now += 100
    const second = get()
    load.resolveLast(7)

    expect(await Promise.all([first, second])).toEqual([7, 7])
    expect(load.calls()).toBe(1)
  })

  it('does not keep a failed load: its callers get the error and the next call loads again', async () => {
    const load = controlledLoad()
    const get = createExpiringValue({ load: load.load, ttlMs: 1_000, now: () => 0 })

    const failed = get()
    const waiting = get()
    load.rejectLast(new Error('database down'))
    await expect(failed).rejects.toThrow('database down')
    await expect(waiting).rejects.toThrow('database down')

    const retried = get()
    load.resolveLast(3)
    expect(await retried).toBe(3)
    expect(load.calls()).toBe(2)
  })
})
