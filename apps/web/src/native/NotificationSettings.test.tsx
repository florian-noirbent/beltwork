import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const phone = vi.hoisted(() => ({
  areNotificationsOn: vi.fn(),
  turnNotificationsOn: vi.fn(),
  turnNotificationsOff: vi.fn(),
}))
vi.mock('./phoneNotifications', () => phone)

import { NotificationSettings } from './NotificationSettings'

describe('NotificationSettings', () => {
  beforeEach(() => vi.resetAllMocks())

  it('turns them off', async () => {
    phone.areNotificationsOn.mockResolvedValue(true)
    phone.turnNotificationsOff.mockResolvedValue(undefined)
    render(<NotificationSettings />)

    fireEvent.click(await screen.findByRole('button', { name: 'Turn notifications off' }))

    expect(await screen.findByRole('button', { name: 'Turn notifications on' })).toBeEnabled()
    expect(phone.turnNotificationsOff).toHaveBeenCalledTimes(1)
  })

  it('sends the player to the settings of the phone when it refuses', async () => {
    phone.areNotificationsOn.mockResolvedValue(false)
    phone.turnNotificationsOn.mockResolvedValue(false)
    render(<NotificationSettings />)
    const button = await screen.findByRole('button', { name: 'Turn notifications on' })
    await vi.waitFor(() => expect(button).toBeEnabled())

    fireEvent.click(button)

    expect(await screen.findByRole('alert')).toHaveTextContent('in its settings')
    expect(button).toHaveTextContent('Turn notifications on')
  })
})
