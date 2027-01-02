import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { JournalNotificationsContext } from '../../features/journal/journalNotificationsContext'
import type { JournalBannerNotification } from '../../types/app'
import { JournalBanners } from './JournalBanners'

const notification = (id: string): JournalBannerNotification => ({
  id,
  occurredAt: '2026-12-30T10:00:00.000Z',
  eventType: 'station.mining.rig.returned.v1',
  description: `Rig ${id} is home`,
  metadata: {},
  importance: 'info',
  expiresAt: 0,
})

describe('JournalBanners', () => {
  it('shows the two newest and counts the others', () => {
    const dismissNotification = vi.fn()
    render(
      <MemoryRouter>
        <JournalNotificationsContext.Provider
          value={{ notifications: ['a', 'b', 'c', 'd'].map(notification), dismissNotification }}
        >
          <JournalBanners />
        </JournalNotificationsContext.Provider>
      </MemoryRouter>,
    )

    expect(screen.getAllByRole('group', { name: 'Completion banner' })).toHaveLength(2)
    expect(screen.queryByText('Rig c is home')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: '2 more in the journal' })).toHaveAttribute(
      'href',
      '/journal',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss notification: Rig a is home' }))
    expect(dismissNotification).toHaveBeenCalledWith('a')
  })
})
