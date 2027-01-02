import { apiRoutes } from '@beltwork/contracts'
import { describe, expect, it, vi } from 'vitest'
import { ApiContractError } from '../../api/errors'
import {
  buildJournalEvent,
  buildJournalEventsResponse,
  captureContractErrorLog,
  fixtureId,
  routeResponse,
  unvalidatedJsonResponse,
} from '../../test/fixtures/apiResponses'
import { fetchJournalEvents } from './api'

describe('journal api', () => {
  it('sends the filters as query parameters and maps the page', async () => {
    const fetchSpy = vi.spyOn(window, 'fetch').mockResolvedValue(
      routeResponse(
        apiRoutes.journal.listEvents,
        200,
        buildJournalEventsResponse({
          events: [buildJournalEvent({ importance: 'warning' })],
          next_cursor: 'cursor-2',
        }),
      ),
    )

    const page = await fetchJournalEvents(
      {
        dateRange: '7d',
        importance: ['info', 'warning'],
        eventTypes: ['station.mining.rig.arrived.v1'],
      },
      'cursor-1',
    )

    expect(fetchSpy.mock.calls[0]?.[0]).toBe(
      'http://localhost:3000/v1/journal/events?date_range=7d&importance=info%2Cwarning&event_type=station.mining.rig.arrived.v1&cursor=cursor-1',
    )
    expect(page).toEqual({
      events: [
        {
          id: fixtureId(501),
          eventType: 'station.mining.rig.arrived.v1',
          importance: 'warning',
          description: 'Mining rig arrived at destination',
          metadata: {},
          occurredAt: '2026-03-12T15:45:49.000Z',
        },
      ],
      nextCursor: 'cursor-2',
    })
  })

  it('sends no parameter for the default filters', async () => {
    const fetchSpy = vi
      .spyOn(window, 'fetch')
      .mockResolvedValue(
        routeResponse(apiRoutes.journal.listEvents, 200, buildJournalEventsResponse()),
      )

    await fetchJournalEvents({ dateRange: 'all', importance: [], eventTypes: [] }, null)

    expect(fetchSpy.mock.calls[0]?.[0]).toBe('http://localhost:3000/v1/journal/events')
  })

  it('rejects a page whose entry has an unknown importance', async () => {
    captureContractErrorLog()
    vi.spyOn(window, 'fetch').mockResolvedValue(
      unvalidatedJsonResponse(200, {
        events: [{ ...buildJournalEvent(), importance: 'critical' }],
        next_cursor: null,
      }),
    )

    await expect(
      fetchJournalEvents({ dateRange: 'all', importance: [], eventTypes: [] }),
    ).rejects.toBeInstanceOf(ApiContractError)
  })
})
