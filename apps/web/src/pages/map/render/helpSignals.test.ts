import { expect, it } from 'vitest'
import type { MapStation } from '../../../types/app'
import { stationsCallingForHelp } from './helpSignals'

it("lights the stations that wait for help, but not the player's own or one of a higher rank", () => {
  const station = (id: string, tier: number, isWaiting = true): MapStation => ({
    id,
    name: id,
    x: 0,
    y: 0,
    course: null,
    arrivesAtMs: null,
    tier,
    helpRequest: isWaiting
      ? { id: `request-${id}`, resources: [], reputation: 1, expiresAtMs: 1 }
      : null,
  })
  const stations = [
    station('own', 2),
    station('lower', 1),
    station('same', 2),
    station('higher', 3),
    station('content', 1, false),
  ]

  const called = stationsCallingForHelp(stations, { id: 'own', tier: 2 })
  expect(called.map(({ id }) => id)).toEqual(['lower', 'same'])
})
