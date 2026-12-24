import {
  closestApproach,
  lastDeliveryInstant,
  meetCycler,
  type CyclerMeeting,
} from '@beltwork/domain'
import type { ContractStationView, ContractWeekView } from './contractModels'

/**
 * What a delivery trip looks like at an instant, computed with the functions that the quote and the
 * commit routes call. The times change with the clock without a request.
 */
export type CyclerReach = {
  /** `null` when it would meet the cycler too late. */
  tripNow: CyclerMeeting | null
  /** When the cycler passes nearest to the station during the week. */
  closestApproachAtMs: number
  /** `null` when even that trip meets the cycler too late, near the end of the week. */
  tripAtClosestApproach: CyclerMeeting | null
  /** The latest instant at which a trip still meets the cycler, or `null` when none does. */
  lastDeliveryAtMs: number | null
}

/** `null` when it comes too late or the instant is outside the week. */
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
