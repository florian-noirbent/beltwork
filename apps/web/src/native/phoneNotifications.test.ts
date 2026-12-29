import { beforeEach, describe, expect, it, vi } from 'vitest'

const plugin = vi.hoisted(() => ({
  checkPermissions: vi.fn(),
  requestPermissions: vi.fn(),
  getPending: vi.fn(),
  cancel: vi.fn(),
  schedule: vi.fn(),
  removeAllDeliveredNotifications: vi.fn(),
}))
vi.mock('@capacitor/local-notifications', () => ({ LocalNotifications: plugin }))

import {
  areNotificationsOn,
  askForNotificationsOnce,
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
  })

  it('replaces the messages left before', async () => {
    plugin.getPending.mockResolvedValue({ notifications: [{ id: 7, title: '', body: '' }] })

    await replaceNotifications([planned])

    expect(plugin.cancel).toHaveBeenCalledWith({ notifications: [{ id: 7 }] })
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
})
