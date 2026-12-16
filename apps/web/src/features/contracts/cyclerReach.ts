import {
  closestApproach,
  lastDeliveryInstant,
  meetCycler,
  type CyclerMeeting,
} from '@beltwork/domain'
import type { ContractStationView, ContractWeekView } from './contractModels'

/**
 * What a delivery trip from the player's station looks like at an instant, computed in the browser
 * with the cycler functions of `@beltwork/domain` (`P6-15`) from the week's stored path, the
 * station's position, the freighter's speed and the clock. They are the functions the quote and the
 * commit routes call, so for the same clock time the times are the route's, and they change with
 * the clock without a request.
 */
export type CyclerReach = {
  /** A trip that leaves at the instant, or `null` when it would meet the cycler too late. */
  tripNow: CyclerMeeting | null
  /** When the cycler passes nearest to the station during the week. */
  closestApproachAtMs: number
  /**
   * A trip that leaves at the closest approach, or `null` when even that trip meets the cycler too
   * late (possible only near the end of the week).
   */
  tripAtClosestApproach: CyclerMeeting | null
  /** The latest instant at which a trip still meets the cycler, or `null` when none does. */
  lastDeliveryAtMs: number | null
}

/**
 * The meeting of a trip that leaves at an instant, or `null` when it comes too late or the instant
 * is outside the week.
 */
function meetingAt(
  week: ContractWeekView,
  station: ContractStationView,
  atMs: number,
): CyclerMeeting | null {
  if (atMs < week.opensAtMs || atMs >= week.closesAtMs) {
    return null
  }
  const result = meetCycler(
    week.path,
    { opensAt: week.opensAtMs, closesAt: week.closesAtMs },
    station.position,
    station.freighterSpeedUnitsPerMin,
    atMs,
  )
  return result.ok ? result.meeting : null
}

/**
 * The reach of the cycler from the player's station at an instant of the week.
 *
 * @param week The current week.
 * @param station The station's position and freighter speed.
 * @param nowMs The instant, whole epoch milliseconds (the browser's clock).
 * @returns The trip now, the closest approach with its trip, and the last instant for a delivery.
 */
export function cyclerReach(
  week: ContractWeekView,
  station: ContractStationView,
  nowMs: number,
): CyclerReach {
  const domainWeek = { opensAt: week.opensAtMs, closesAt: week.closesAtMs }
  const closestApproachAtMs = closestApproach(week.path, domainWeek, station.position)
  return {
    tripNow: meetingAt(week, station, Math.floor(nowMs)),
    closestApproachAtMs,
    tripAtClosestApproach: meetingAt(week, station, closestApproachAtMs),
    lastDeliveryAtMs: lastDeliveryInstant(
      week.path,
      domainWeek,
      station.position,
      station.freighterSpeedUnitsPerMin,
    ),
  }
}
