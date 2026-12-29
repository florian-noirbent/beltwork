import { beforeEach, describe, expect, it, vi } from 'vitest'

const plugin = vi.hoisted(() => ({
  checkPermissions: vi.fn(),
  requestPermissions: vi.fn(),
  getPending: vi.fn(),
  cancel: vi.fn(),
  schedule: vi.fn(),
  createChannel: vi.fn(),
  removeAllDeliveredNotifications: vi.fn(),
}))
vi.mock('@capacitor/local-notifications', () => ({ LocalNotifications: plugin }))

import {
  areNotificationsOn,
  askForNotificationsOnce,
  clearNotifications,
  replaceNotifications,
  turnNotificationsOff,
  turnNotificationsOn,
} from './phoneNotifications'

const planned = { id: 1, atMs: 1_800_000_000_000, title: 'Station report', body: 'A rig is home.' }

describe('phoneNotifications', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.resetAllMocks()
    plugin.checkPermissions.mockResolvedValue({ display: 'granted' })
    plugin.requestPermissions.mockResolvedValue({ display: 'granted' })
    plugin.getPending.mockResolvedValue({ notifications: [] })
    plugin.removeAllDeliveredNotifications.mockResolvedValue(undefined)
  })

  it('replaces the messages left before', async () => {
    plugin.getPending.mockResolvedValue({ notifications: [{ id: 1 }, { id: 7 }] })

    await replaceNotifications([planned])

    expect(plugin.cancel).toHaveBeenCalledWith({ notifications: [{ id: 7 }] })
    expect(plugin.schedule.mock.invocationCallOrder[0]).toBeLessThan(
      plugin.cancel.mock.invocationCallOrder[0],
    )
    expect(plugin.schedule).toHaveBeenCalledWith({
      notifications: [
        expect.objectContaining({
          id: 1,
          schedule: { at: new Date(planned.atMs), allowWhileIdle: true },
          isExactNotification: false,
        }),
      ],
    })
  })

  it('leaves none without the permission, since scheduling would ask for it', async () => {
    plugin.checkPermissions.mockResolvedValue({ display: 'prompt' })

    await replaceNotifications([planned])

    expect(plugin.schedule).not.toHaveBeenCalled()
  })

  it('leaves none and asks nothing once the player turned them off, until they turn them on', async () => {
    await turnNotificationsOff()
    plugin.checkPermissions.mockResolvedValue({ display: 'prompt' })
    await askForNotificationsOnce()
    expect(plugin.requestPermissions).not.toHaveBeenCalled()

    plugin.checkPermissions.mockResolvedValue({ display: 'granted' })
    await replaceNotifications([planned])
    expect(plugin.schedule).not.toHaveBeenCalled()

    await expect(turnNotificationsOn()).resolves.toBe(true)
    await expect(areNotificationsOn()).resolves.toBe(true)
  })

  it('keeps working after a failed call', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    plugin.getPending.mockRejectedValueOnce(new Error('no'))
    await replaceNotifications([planned])
    expect(consoleError).toHaveBeenCalled()

    await replaceNotifications([planned])
    expect(plugin.schedule).toHaveBeenCalledTimes(1)
    consoleError.mockRestore()
  })

  it('takes back a message whose plan was still on its way to the phone', async () => {
    const pending: { id: number }[] = []
    plugin.getPending.mockImplementation(async () => ({ notifications: [...pending] }))
    plugin.schedule.mockImplementation(async ({ notifications }) => {
      pending.push(...notifications)
    })
    plugin.cancel.mockImplementation(async () => {
      pending.length = 0
    })

    void replaceNotifications([planned])
    await clearNotifications()

    expect(plugin.schedule).toHaveBeenCalledTimes(1)
    expect(pending).toEqual([])
    expect(plugin.removeAllDeliveredNotifications).toHaveBeenCalled()
  })
})
