import { expect, it } from 'vitest'
import type { MapStation } from '../../../types/app'
import { stationsCallingForHelp } from './helpSignals'

it("lights the stations that wait for help, but not the player's own", () => {
  const station = (id: string, isWaiting: boolean): MapStation => ({
    id,
    name: id,
    x: 0,
    y: 0,
    course: null,
    arrivesAtMs: null,
    tier: 1,
    helpRequest: isWaiting
      ? { id: `request-${id}`, resources: [], reputation: 1, expiresAtMs: 1 }
      : null,
  })
  const stations = [station('own', true), station('waiting', true), station('content', false)]

  expect(stationsCallingForHelp(stations, 'own').map(({ id }) => id)).toEqual(['waiting'])
})
