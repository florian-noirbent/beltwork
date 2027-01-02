import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import {
  buildJournalEvent,
  captureContractErrorLog,
  fixtureId,
  journalEventsPageResponse,
  requestErrorResponse,
  unvalidatedJsonResponse,
} from '../test/fixtures/apiResponses'
import { JournalPage } from './JournalPage'
import { expectNoAxeViolations } from '../test/axe'

/** Opens the dropdown whose button has this name and clicks its options. */
function chooseFilter(buttonName: string, ...labels: string[]) {
  fireEvent.click(screen.getByRole('button', { name: buttonName }))
  const list = within(screen.getByRole('group', { name: buttonName.split(':')[0] }))
  // `detail` is the click count, which only a pointer sets: a date chosen by pointer closes its list.
  labels.forEach((label) => fireEvent.click(list.getByLabelText(label), { detail: 1 }))
}

describe('JournalPage', () => {
  it('renders the immersive archive header and event cards', async () => {
    vi.spyOn(window, 'fetch').mockResolvedValue(
      journalEventsPageResponse({
        events: [
          {
            id: fixtureId(1),
            event_type: 'station.mining.rig.returned.v1',
            importance: 'important',
            description: 'Mining rig returned with full cargo: Metals x12, Water x3!',
            metadata: {},
            occurred_at: '2026-03-12T17:01:05.000Z',
          },
          {
            id: fixtureId(2),
            event_type: 'station.building.upgrade.finalize.v1',
            importance: 'important',
            description: 'Storage upgraded to level 3!',
            metadata: {},
            occurred_at: '2026-03-12T16:30:05.000Z',
          },
        ],
        next_cursor: null,
      }),
    )

    const { container } = render(<JournalPage />)

    expect(screen.getByRole('status', { name: 'Loading the journal' })).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: /^journal$/i })).toBeInTheDocument()
    expect(screen.getByText(/recovered station activity log/i)).toBeInTheDocument()
    expect(screen.getByText(/showing latest 2 entries/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/journal toolbar/i)).toBeInTheDocument()
    expect(screen.getAllByText(/^return$/i).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/^upgrade$/i).length).toBeGreaterThan(0)
    expect(
      screen.getByText(/mining rig returned with full cargo: metals x12, water x3!/i),
    ).toBeInTheDocument()
    expect(screen.getByText(/storage upgraded to level 3!/i)).toBeInTheDocument()
    expect(screen.getAllByLabelText(/journal timestamp/i)).toHaveLength(2)
    expect(screen.getByLabelText(/journal events list/i)).toBeInTheDocument()
    await expectNoAxeViolations(container)
  })

  it('shows enriched empty state when no journal events exist', async () => {
    vi.spyOn(window, 'fetch').mockResolvedValue(
      journalEventsPageResponse({ events: [], next_cursor: null }),
    )

    render(<JournalPage />)

    expect(await screen.findByText(/no archived events yet/i)).toBeInTheDocument()
    expect(
      screen.getByText(/your station has not recorded any completed transmissions/i),
    ).toBeInTheDocument()
  })

  it('shows retryable error state when journal fetch fails', async () => {
    const fetchSpy = vi
      .spyOn(window, 'fetch')
      .mockResolvedValueOnce(requestErrorResponse(500, { error: 'internal_error' }))
      .mockResolvedValueOnce(
        journalEventsPageResponse({
          events: [
            {
              id: fixtureId(3),
              event_type: 'station.mining.rig.arrived.v1',
              importance: 'info',
              description: 'Mining rig arrived at destination',
              metadata: {},
              occurred_at: '2026-03-12T15:45:49.000Z',
            },
          ],
          next_cursor: null,
        }),
      )

    const { container } = render(<JournalPage />)

    expect(await screen.findByRole('alert')).toHaveTextContent(/archive link unavailable/i)
    await expectNoAxeViolations(container)
    fireEvent.click(screen.getByRole('button', { name: /reload journal/i }))

    await waitFor(() =>
      expect(screen.getByText(/mining rig arrived at destination/i)).toBeInTheDocument(),
    )
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })

  it('shows the error state when the journal body breaks the contract', async () => {
    captureContractErrorLog()
    vi.spyOn(window, 'fetch').mockResolvedValue(
      unvalidatedJsonResponse(200, {
        events: [{ ...buildJournalEvent(), importance: 'critical' }],
        next_cursor: null,
      }),
    )

    render(<JournalPage />)

    expect(await screen.findByText(/archive link unavailable/i)).toBeInTheDocument()
    expect(screen.queryByText(/mining rig arrived at destination/i)).not.toBeInTheDocument()
  })

  it('applies filters and resets the archive to the filtered first page', async () => {
    const fetchSpy = vi.spyOn(window, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input))

      if (url.searchParams.get('date_range') === '7d') {
        return journalEventsPageResponse({
          events: [
            {
              id: fixtureId(4),
              event_type: 'station.mining.rig.arrived.v1',
              importance: 'warning',
              description: 'Mining rig arrived on an occupied destination!',
              metadata: {},
              occurred_at: '2026-03-12T18:30:05.000Z',
            },
          ],
          next_cursor: null,
        })
      }

      return journalEventsPageResponse({
        events: [
          {
            id: fixtureId(5),
            event_type: 'station.mining.rig.returned.v1',
            importance: 'important',
            description: 'Mining rig returned with Metals x12, Water x3!',
            metadata: {},
            occurred_at: '2026-03-12T17:01:05.000Z',
          },
        ],
        next_cursor: 'next-page-cursor',
      })
    })

    render(<JournalPage />)

    expect(
      await screen.findByText(/mining rig returned with metals x12, water x3!/i),
    ).toBeInTheDocument()
    chooseFilter('Date', '7d')

    await waitFor(() =>
      expect(
        screen.getByText(/mining rig arrived on an occupied destination!/i),
      ).toBeInTheDocument(),
    )
    expect(
      screen.queryByText(/mining rig returned with metals x12, water x3!/i),
    ).not.toBeInTheDocument()
    expect(screen.getByText(/filtered archive: 7d/i)).toBeInTheDocument()
    expect(fetchSpy.mock.calls.some(([input]) => String(input).includes('date_range=7d'))).toBe(
      true,
    )
  })

  it('filters on the trade trip event types', async () => {
    const fetchSpy = vi.spyOn(window, 'fetch').mockImplementation(async () =>
      journalEventsPageResponse({
        events: [
          {
            id: fixtureId(6),
            event_type: 'station.trade.trip.returned.v1',
            importance: 'info',
            description: 'Freighter returned from Ares Freight Depot with Water x200.',
            metadata: {},
            occurred_at: '2026-03-12T18:30:00.000Z',
          },
        ],
        next_cursor: null,
      }),
    )

    render(<JournalPage />)

    expect(
      await screen.findByText(/freighter returned from ares freight depot with water x200/i),
    ).toBeInTheDocument()
    chooseFilter('Type', 'Trade arrival', 'Trade return')

    await waitFor(() =>
      expect(
        fetchSpy.mock.calls.some(([input]) =>
          new URL(String(input)).searchParams
            .get('event_type')
            ?.includes('station.trade.trip.returned.v1'),
        ),
      ).toBe(true),
    )
    expect(
      fetchSpy.mock.calls.some(([input]) =>
        new URL(String(input)).searchParams
          .get('event_type')
          ?.includes('station.trade.trip.arrived.v1'),
      ),
    ).toBe(true)
  })

  it('labels factory entries and filters on the factory event types', async () => {
    const fetchSpy = vi.spyOn(window, 'fetch').mockImplementation(async () =>
      journalEventsPageResponse({
        events: [
          {
            id: fixtureId(7),
            event_type: 'station.factory.blocked.v1',
            importance: 'warning',
            description: 'Refinery stopped Metal Plating: missing inputs.',
            metadata: {},
            occurred_at: '2026-03-12T18:45:00.000Z',
          },
        ],
        next_cursor: null,
      }),
    )

    render(<JournalPage />)

    const entry = await screen.findByText(/refinery stopped metal plating: missing inputs/i)
    expect(within(entry.closest('article')!).getByText('Factory blocked')).toBeInTheDocument()
    chooseFilter('Type', 'Batch finished', 'Factory blocked')

    await waitFor(() =>
      expect(
        fetchSpy.mock.calls.some(
          ([input]) =>
            new URL(String(input)).searchParams.get('event_type') ===
            'station.factory.batch.finished.v1,station.factory.blocked.v1',
        ),
      ).toBe(true),
    )
    expect(
      screen.getByText(/filtered archive: batch finished \+ factory blocked/i),
    ).toBeInTheDocument()
  })

  it('loads more older entries without replacing the existing archive', async () => {
    const fetchSpy = vi
      .spyOn(window, 'fetch')
      .mockResolvedValueOnce(
        journalEventsPageResponse({
          events: [
            {
              id: fixtureId(1),
              event_type: 'station.mining.rig.returned.v1',
              importance: 'important',
              description: 'Mining rig returned with Metals x12, Water x3!',
              metadata: {},
              occurred_at: '2026-03-12T17:01:05.000Z',
            },
          ],
          next_cursor: 'cursor-page-2',
        }),
      )
      .mockResolvedValueOnce(
        journalEventsPageResponse({
          events: [
            {
              id: fixtureId(2),
              event_type: 'station.building.upgrade.finalize.v1',
              importance: 'important',
              description: 'Storage upgraded to level 3!',
              metadata: {},
              occurred_at: '2026-03-12T16:30:05.000Z',
            },
          ],
          next_cursor: null,
        }),
      )

    render(<JournalPage />)

    expect(
      await screen.findByText(/mining rig returned with metals x12, water x3!/i),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /load more/i }))

    await waitFor(() =>
      expect(screen.getByText(/storage upgraded to level 3!/i)).toBeInTheDocument(),
    )
    expect(screen.getByText(/mining rig returned with metals x12, water x3!/i)).toBeInTheDocument()
    expect(screen.getByText(/end of recovered log/i)).toBeInTheDocument()
    expect(fetchSpy.mock.calls[1]?.[0]).toContain('cursor=cursor-page-2')
  })

  it('shows inline retry when loading more fails', async () => {
    vi.spyOn(window, 'fetch')
      .mockResolvedValueOnce(
        journalEventsPageResponse({
          events: [
            {
              id: fixtureId(1),
              event_type: 'station.mining.rig.arrived.v1',
              importance: 'info',
              description: 'Mining rig arrived at destination',
              metadata: {},
              occurred_at: '2026-03-12T15:45:49.000Z',
            },
          ],
          next_cursor: 'cursor-page-2',
        }),
      )
      .mockResolvedValueOnce(requestErrorResponse(500, { error: 'internal_error' }))
      .mockResolvedValueOnce(
        journalEventsPageResponse({
          events: [
            {
              id: fixtureId(2),
              event_type: 'station.mining.rig.returned.v1',
              importance: 'important',
              description: 'Mining rig returned after depleting the asteroid with Metals x4!',
              metadata: {},
              occurred_at: '2026-03-12T15:40:49.000Z',
            },
          ],
          next_cursor: null,
        }),
      )

    render(<JournalPage />)

    expect(await screen.findByText(/mining rig arrived at destination/i)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /load more/i }))

    expect(
      await screen.findByText(/the archive could not recover older transmissions\. try again\./i),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /retry load more/i }))

    await waitFor(() =>
      expect(
        screen.getByText(/mining rig returned after depleting the asteroid with metals x4!/i),
      ).toBeInTheDocument(),
    )
  })

  it('says in the header how many entries are shown', async () => {
    vi.spyOn(window, 'fetch')
      .mockResolvedValueOnce(
        journalEventsPageResponse({
          events: [buildJournalEvent({ id: fixtureId(1) })],
          next_cursor: 'cursor-page-2',
        }),
      )
      .mockResolvedValueOnce(
        journalEventsPageResponse({
          // The first entry comes again: it is listed and counted once.
          events: [1, 2, 3].map((id) => buildJournalEvent({ id: fixtureId(id) })),
          next_cursor: null,
        }),
      )
      .mockResolvedValueOnce(journalEventsPageResponse({ events: [], next_cursor: null }))
      .mockResolvedValueOnce(requestErrorResponse(500, { error: 'internal_error' }))

    render(<JournalPage />)

    expect(screen.getByText('Loading entries...')).toBeInTheDocument()
    expect(await screen.findByText('Showing latest entry')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }))
    expect(await screen.findByText('Showing latest 3 entries')).toBeInTheDocument()
    chooseFilter('Date', '7d')
    expect(screen.getByText('Loading entries...')).toBeInTheDocument()
    expect(await screen.findByText('No entries to show')).toBeInTheDocument()
    chooseFilter('Date: 7d', '30d')
    expect(await screen.findByText('Entries unavailable')).toBeInTheDocument()
  })

  it('can load more after a filter change interrupted a load', async () => {
    vi.spyOn(window, 'fetch').mockImplementation((input) =>
      new URL(String(input)).searchParams.has('cursor')
        ? new Promise<Response>(() => {})
        : Promise.resolve(
            journalEventsPageResponse({
              events: [buildJournalEvent()],
              next_cursor: 'cursor-page-2',
            }),
          ),
    )

    render(<JournalPage />)

    fireEvent.click(await screen.findByRole('button', { name: 'Load more' }))
    expect(screen.getByRole('button', { name: /recovering older/i })).toBeDisabled()
    chooseFilter('Date', '7d')

    expect(await screen.findByRole('button', { name: 'Load more' })).toBeEnabled()
  })

  it('names the choice on its dropdown, closes on Escape or a press outside, and clears it', async () => {
    vi.spyOn(window, 'fetch').mockImplementation(async () =>
      journalEventsPageResponse({ events: [buildJournalEvent()], next_cursor: null }),
    )
    render(<JournalPage />)
    expect(screen.getByRole('button', { name: 'Clear filters' })).toBeDisabled()

    chooseFilter('Importance', 'Info', 'Warning')
    const importance = screen.getByRole('button', { name: 'Importance: 2 selected' })
    fireEvent.keyDown(screen.getByRole('group', { name: 'Importance' }), { key: 'Escape' })
    expect(screen.queryByRole('group', { name: 'Importance' })).not.toBeInTheDocument()
    expect(importance).toHaveFocus()

    fireEvent.click(screen.getByRole('button', { name: 'Type' }))
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('group', { name: 'Type' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(importance).toHaveAccessibleName('Importance')
    expect(await screen.findByText('Showing latest entry')).toBeInTheDocument()
  })

  it('lights the entries that are newer than the last visit in this browser', async () => {
    localStorage.clear()
    const event = (index: number, description: string, occurredAt: string) =>
      buildJournalEvent({
        id: fixtureId(index),
        description,
        metadata: {},
        occurred_at: occurredAt,
      })
    const old = event(1, 'Old entry', '2026-03-12T16:30:05.000Z')
    const recent = event(2, 'New entry', '2026-03-12T17:30:05.000Z')
    const fetchSpy = vi.spyOn(window, 'fetch')
    fetchSpy.mockImplementation(async () =>
      journalEventsPageResponse({ events: [old], next_cursor: null }),
    )
    const first = render(<JournalPage />)
    expect((await screen.findByText('Old entry')).closest('article')).not.toHaveClass(
      'animate-entry-new',
    )
    first.unmount()

    fetchSpy.mockImplementation(async () =>
      journalEventsPageResponse({ events: [recent, old], next_cursor: null }),
    )
    render(<JournalPage />)
    expect((await screen.findByText('New entry')).closest('article')).toHaveClass(
      'animate-entry-new',
    )
    expect(screen.getByText('Old entry').closest('article')).not.toHaveClass('animate-entry-new')
  })
})
