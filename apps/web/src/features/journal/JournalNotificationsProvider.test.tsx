import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { StationContext, type StationContextValue } from '../station/stationContext'
import { fixtureId, journalEventsPageResponse } from '../../test/fixtures/apiResponses'
import { stubEventSource } from '../../test/fixtures/eventSource'
import { LiveUpdatesProvider } from '../liveUpdates/LiveUpdatesProvider'
import { buildStationContextValue } from '../../test/fixtures/stationContext'
import { JournalNotificationsProvider } from './JournalNotificationsProvider'
import { RewardCards } from '../../components/effects/RewardCards'
import { useJournalNotifications } from './useJournalNotifications'

function buildStationState(overrides: Partial<StationContextValue> = {}) {
  return buildStationContextValue(overrides)
}

function NotificationHarness() {
  const { notifications, dismissNotification } = useJournalNotifications()

  return (
    <div>
      {notifications.map((notification) => (
        <article key={notification.id}>
          <span>{notification.description}</span>
          <button
            type="button"
            onClick={() => {
              dismissNotification(notification.id)
            }}
          >
            dismiss {notification.id}
          </button>
        </article>
      ))}
    </div>
  )
}

describe('JournalNotificationsProvider', () => {
  it('seeds from the latest journal entry without showing a banner, then stacks new completions across pages', async () => {
    const fetchSpy = vi
      .spyOn(window, 'fetch')
      .mockResolvedValueOnce(
        journalEventsPageResponse({
          events: [
            {
              id: fixtureId(1),
              event_type: 'station.building.upgrade.finalize.v1',
              importance: 'important',
              description: 'Storage upgraded to level 2!',
              metadata: {},
              occurred_at: '2026-03-12T16:30:05.000Z',
            },
          ],
          next_cursor: null,
        }),
      )
      .mockResolvedValueOnce(
        journalEventsPageResponse({
          events: [
            {
              id: fixtureId(13),
              event_type: 'station.mining.rig.returned.v1',
              importance: 'important',
              description: 'Mining rig returned with full cargo: Metals x12, Water x3!',
              metadata: {},
              occurred_at: '2026-03-12T17:30:05.000Z',
            },
            {
              id: fixtureId(12),
              event_type: 'station.mining.rig.arrived.v1',
              importance: 'warning',
              description: 'Mining rig arrived on an occupied destination!',
              metadata: {},
              occurred_at: '2026-03-12T17:20:05.000Z',
            },
          ],
          next_cursor: 'cursor-page-2',
        }),
      )
      .mockResolvedValueOnce(
        journalEventsPageResponse({
          events: [
            {
              id: fixtureId(11),
              event_type: 'station.mining.rig.arrived.v1',
              importance: 'info',
              description: 'Mining rig arrived at destination',
              metadata: {},
              occurred_at: '2026-03-12T17:10:05.000Z',
            },
            {
              id: fixtureId(1),
              event_type: 'station.building.upgrade.finalize.v1',
              importance: 'important',
              description: 'Storage upgraded to level 2!',
              metadata: {},
              occurred_at: '2026-03-12T16:30:05.000Z',
            },
          ],
          next_cursor: null,
        }),
      )

    const { rerender } = render(
      <StationContext.Provider value={buildStationState()}>
        <JournalNotificationsProvider>
          <NotificationHarness />
        </JournalNotificationsProvider>
      </StationContext.Provider>,
    )

    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1))
    expect(screen.queryByText(/storage upgraded to level 2!/i)).not.toBeInTheDocument()

    rerender(
      <StationContext.Provider value={buildStationState({ snapshotRefreshRevision: 1 })}>
        <JournalNotificationsProvider>
          <NotificationHarness />
        </JournalNotificationsProvider>
      </StationContext.Provider>,
    )

    expect(
      await screen.findByText(/mining rig returned with full cargo: metals x12, water x3!/i),
    ).toBeInTheDocument()
    expect(screen.getByText(/mining rig arrived on an occupied destination!/i)).toBeInTheDocument()
    expect(screen.getByText(/mining rig arrived at destination/i)).toBeInTheDocument()
    expect(fetchSpy).toHaveBeenCalledTimes(3)
  })

  it('auto-dismisses banners after eight seconds and supports manual dismiss', async () => {
    vi.useFakeTimers()

    vi.spyOn(window, 'fetch')
      .mockResolvedValueOnce(
        journalEventsPageResponse({
          events: [],
          next_cursor: null,
        }),
      )
      .mockResolvedValueOnce(
        journalEventsPageResponse({
          events: [
            {
              id: fixtureId(11),
              event_type: 'station.building.upgrade.finalize.v1',
              importance: 'important',
              description: 'Storage upgraded to level 3!',
              metadata: {},
              occurred_at: '2026-03-12T18:30:05.000Z',
            },
            {
              id: fixtureId(12),
              event_type: 'station.mining.rig.arrived.v1',
              importance: 'warning',
              description: 'Mining rig arrived on an occupied destination!',
              metadata: {},
              occurred_at: '2026-03-12T18:20:05.000Z',
            },
          ],
          next_cursor: null,
        }),
      )

    const { rerender } = render(
      <StationContext.Provider value={buildStationState()}>
        <JournalNotificationsProvider>
          <NotificationHarness />
        </JournalNotificationsProvider>
      </StationContext.Provider>,
    )

    rerender(
      <StationContext.Provider value={buildStationState({ snapshotRefreshRevision: 1 })}>
        <JournalNotificationsProvider>
          <NotificationHarness />
        </JournalNotificationsProvider>
      </StationContext.Provider>,
    )

    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(screen.getByText(/storage upgraded to level 3!/i)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: `dismiss ${fixtureId(12)}` }))
    expect(
      screen.queryByText(/mining rig arrived on an occupied destination!/i),
    ).not.toBeInTheDocument()

    await act(async () => {
      vi.advanceTimersByTime(8_000)
      await Promise.resolve()
    })

    expect(screen.queryByText(/storage upgraded to level 3!/i)).not.toBeInTheDocument()
  })

  it('loads the new entries when the live update stream sends a journal event', async () => {
    const sources = stubEventSource()
    const fetchSpy = vi
      .spyOn(window, 'fetch')
      .mockResolvedValueOnce(
        journalEventsPageResponse({
          events: [
            {
              id: fixtureId(1),
              event_type: 'station.building.upgrade.finalize.v1',
              importance: 'important',
              description: 'Storage upgraded to level 2!',
              metadata: {},
              occurred_at: '2026-03-12T16:30:05.000Z',
            },
          ],
          next_cursor: null,
        }),
      )
      .mockResolvedValueOnce(
        journalEventsPageResponse({
          events: [
            {
              id: fixtureId(2),
              event_type: 'station.mining.rig.returned.v1',
              importance: 'important',
              description: 'Mining rig returned with full cargo: Metals x12!',
              metadata: {},
              occurred_at: '2026-03-12T17:30:05.000Z',
            },
            {
              id: fixtureId(1),
              event_type: 'station.building.upgrade.finalize.v1',
              importance: 'important',
              description: 'Storage upgraded to level 2!',
              metadata: {},
              occurred_at: '2026-03-12T16:30:05.000Z',
            },
          ],
          next_cursor: null,
        }),
      )

    render(
      <LiveUpdatesProvider>
        <StationContext.Provider value={buildStationState()}>
          <JournalNotificationsProvider>
            <NotificationHarness />
          </JournalNotificationsProvider>
        </StationContext.Provider>
      </LiveUpdatesProvider>,
    )
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1))
    act(() => sources.latest().open())

    act(() => sources.latest().emit('journal', {}))

    expect(
      await screen.findByText(/mining rig returned with full cargo: metals x12!/i),
    ).toBeInTheDocument()
    expect(screen.queryByText(/storage upgraded to level 2!/i)).not.toBeInTheDocument()
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })

  it('shows new pay of contracts as one reward, and pay of an absence as a banner', async () => {
    const paid = (index: number, description: string, agoMs = 0) => ({
      id: fixtureId(index),
      event_type: 'station.contract.reward.received.v1',
      importance: 'important' as const,
      description,
      metadata: {},
      occurred_at: new Date(Date.now() - agoMs).toISOString(),
    })
    vi.spyOn(window, 'fetch')
      .mockResolvedValueOnce(journalEventsPageResponse({ events: [], next_cursor: null }))
      .mockResolvedValueOnce(
        journalEventsPageResponse({
          events: [
            paid(3, 'Paid 900 cr'),
            paid(2, 'Paid 400 cr'),
            paid(1, 'Paid 70 cr', 3_600_000),
          ],
          next_cursor: null,
        }),
      )
    const page = (snapshotRefreshRevision: number) => (
      <StationContext.Provider value={buildStationState({ snapshotRefreshRevision })}>
        <JournalNotificationsProvider>
          <NotificationHarness />
        </JournalNotificationsProvider>
        <RewardCards />
      </StationContext.Provider>
    )
    const { rerender } = render(page(0))
    await waitFor(() => expect(window.fetch).toHaveBeenCalledTimes(1))
    rerender(page(1))

    expect(await screen.findByText('Paid 900 cr')).toBeInTheDocument()
    expect(screen.getByText('And 1 more in the journal.')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /dismiss/ })).toHaveLength(1)
    expect(screen.getByText('Paid 70 cr')).toBeInTheDocument()
  })
})
