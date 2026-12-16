import { closestApproach, lastDeliveryInstant, meetCycler } from '@beltwork/domain'
import { describe, expect, it } from 'vitest'
import {
  FIXTURE_CYCLER_PATH,
  FIXTURE_STATION,
  FIXTURE_WEDNESDAY_NOON,
  FIXTURE_WEEK,
  buildContractsResponse,
  fixtureLastDeliveryAt,
} from '../../test/fixtures/contractResponses'
import { buildHubsResponse } from '../../test/fixtures/marketResponses'
import { toContractsSnapshot } from './contractModels'
import { cyclerReach } from './cyclerReach'

const snapshot = toContractsSnapshot(buildContractsResponse(), buildHubsResponse())
const station = snapshot.station!

function domainMeeting(atMs: number) {
  const result = meetCycler(
    FIXTURE_CYCLER_PATH,
    FIXTURE_WEEK,
    FIXTURE_STATION.position,
    FIXTURE_STATION.speedUnitsPerMin,
    atMs,
  )
  if (!result.ok) {
    throw new Error('expected a meeting')
  }
  return result.meeting
}

describe('cyclerReach', () => {
  it('gives the trip now, the closest approach and the last instant of the domain functions', () => {
    const reach = cyclerReach(snapshot.week, station, FIXTURE_WEDNESDAY_NOON)
    const closest = closestApproach(FIXTURE_CYCLER_PATH, FIXTURE_WEEK, FIXTURE_STATION.position)

    expect(reach.tripNow).toEqual(domainMeeting(FIXTURE_WEDNESDAY_NOON))
    expect(reach.closestApproachAtMs).toBe(closest)
    expect(reach.tripAtClosestApproach).toEqual(domainMeeting(closest))
    expect(reach.lastDeliveryAtMs).toBe(
      lastDeliveryInstant(
        FIXTURE_CYCLER_PATH,
        FIXTURE_WEEK,
        FIXTURE_STATION.position,
        FIXTURE_STATION.speedUnitsPerMin,
      ),
    )
    // The API's own answer for the same station agrees.
    expect(reach.lastDeliveryAtMs).toBe(station.lastDeliveryAtMs)
    expect(reach.closestApproachAtMs).toBe(station.closestApproachAtMs)
  })

  it('changes with the clock: a trip at the closest approach is shorter than one on Monday', () => {
    const monday = cyclerReach(snapshot.week, station, FIXTURE_WEEK.opensAt)
    const closest = cyclerReach(snapshot.week, station, station.closestApproachAtMs)

    expect(closest.tripNow!.outboundMs).toBeLessThan(monday.tripNow!.outboundMs)
  })

  it('has no trip now after the last instant, and one at it', () => {
    const last = fixtureLastDeliveryAt()

    expect(cyclerReach(snapshot.week, station, last).tripNow).not.toBeNull()
    expect(cyclerReach(snapshot.week, station, last + 1).tripNow).toBeNull()
    expect(cyclerReach(snapshot.week, station, FIXTURE_WEEK.closesAt).tripNow).toBeNull()
  })
})
