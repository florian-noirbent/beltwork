import { plural, t } from '@lingui/core/macro'
import { operationHomeAtMs } from '../components/mining/miningTrip'
import type { ActiveMiningOperationRow, BuildingRow } from '../types/app'

/**
 * What the phone tells the player while the app is closed. The app knows when its rigs, freighters
 * and construction sites are done, so it leaves the messages with the phone and no server sends any.
 */

/** Events this close share one message. Android wakes a sleeping phone once in 9 minutes at most. */
const GROUP_MS = 10 * 60_000

/** iOS keeps 64 at most for one app. */
const MAX_NOTIFICATIONS = 20

export type StationEvent = { atMs: number } & (
  { kind: 'rig_home' } | { kind: 'freighter_home' } | { kind: 'building_done'; text: string }
)

export type PlannedNotification = { id: number; atMs: number; title: string; body: string }

type Station = {
  operations: readonly ActiveMiningOperationRow[]
  buildings: readonly Pick<BuildingRow, 'type' | 'status' | 'upgradeFinishAt' | 'nextLevel'>[]
  freighterReturnsAtMs: readonly number[]
}

export function stationEvents(
  station: Station,
  buildingName: (type: string) => string,
): StationEvent[] {
  const events: StationEvent[] = station.freighterReturnsAtMs.map((atMs) => ({
    kind: 'freighter_home',
    atMs,
  }))
  for (const operation of station.operations) {
    const atMs = operationHomeAtMs(operation)
    if (atMs !== null) {
      events.push({ kind: 'rig_home', atMs })
    }
  }
  for (const building of station.buildings) {
    if (building.status === 'idle' || building.upgradeFinishAt === null) {
      continue
    }
    const name = buildingName(building.type)
    const text =
      building.status === 'constructing' || building.nextLevel === null
        ? t`${name} is ready.`
        : t`${name} is now level ${building.nextLevel.level}.`
    events.push({ kind: 'building_done', atMs: Date.parse(building.upgradeFinishAt), text })
  }
  return events
}

function describe(events: readonly StationEvent[]): string {
  const count = (kind: StationEvent['kind']) => events.filter((event) => event.kind === kind).length
  const rigs = count('rig_home')
  const freighters = count('freighter_home')
  return [
    ...(rigs === 0
      ? []
      : [
          t`${plural(rigs, { one: 'Your mining rig is home.', other: '# mining rigs are home.' })}`,
        ]),
    ...(freighters === 0
      ? []
      : [
          t`${plural(freighters, { one: 'Your freighter is home.', other: '# freighters are home.' })}`,
        ]),
    ...events.flatMap((event) => (event.kind === 'building_done' ? [event.text] : [])),
  ].join(' ')
}

/** One message for each group of events, at its last event, so that all of it is true by then. */
export function planNotifications(
  events: readonly StationEvent[],
  nowMs: number,
): PlannedNotification[] {
  const groups: StationEvent[][] = []
  const upcoming = events.filter((event) => event.atMs > nowMs).sort((a, b) => a.atMs - b.atMs)
  for (const event of upcoming) {
    const group = groups.at(-1)
    if (group !== undefined && event.atMs - group[0].atMs < GROUP_MS) {
      group.push(event)
    } else {
      groups.push([event])
    }
  }
  return groups.slice(0, MAX_NOTIFICATIONS).map((group, index) => ({
    id: index + 1,
    atMs: group[group.length - 1].atMs,
    title: t`Station report`,
    body: describe(group),
  }))
}
