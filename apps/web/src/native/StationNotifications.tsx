import { App } from '@capacitor/app'
import { useEffect, useEffectEvent } from 'react'
import { useCatalog } from '../features/catalog/useCatalog'
import { fetchTrips } from '../features/market/api'
import { useStation } from '../features/station/useStation'
import { askForNotificationsOnce, replaceNotifications } from './phoneNotifications'
import { planNotifications, stationEvents } from './stationNotifications'

/**
 * Leaves the messages about the station with the phone when the player leaves the app.
 * `setUpNativeApp` takes them back when they return. The phone asks for the permission once something is under way, when the
 * player can see what the messages are for.
 */
export function StationNotifications() {
  const { activeMiningOperations, buildings, freighterCapacity } = useStation()
  const catalog = useCatalog()

  const leaveNotifications = useEffectEvent(
    async (freighterReturnsAtMs: readonly number[]): Promise<void> => {
      const events = stationEvents(
        { operations: activeMiningOperations, buildings, freighterReturnsAtMs },
        catalog.buildings.name,
      )
      await replaceNotifications(planNotifications(events, Date.now()))
    },
  )
  const readFreighterReturns = useEffectEvent(async (): Promise<number[]> => {
    const trips = freighterCapacity > 0 ? await fetchTrips() : []
    return trips.map((trip) => trip.returnAtMs)
  })

  useEffect(() => {
    let isAway = false

    async function leave() {
      // At once, since the phone may stop the page before the trips arrive.
      await leaveNotifications([])
      const freighterReturnsAtMs = await readFreighterReturns()
      if (isAway && freighterReturnsAtMs.length > 0) {
        await leaveNotifications(freighterReturnsAtMs)
      }
    }

    const listener = App.addListener('appStateChange', ({ isActive }) => {
      isAway = !isActive
      if (isAway) {
        leave().catch((error: unknown) => console.error('the trips could not be read', error))
      }
    })
    return () => {
      isAway = false
      void listener.then((handle) => handle.remove())
    }
  }, [])

  const isSomethingUnderWay =
    activeMiningOperations.length > 0 || buildings.some((building) => building.status !== 'idle')
  useEffect(() => {
    if (isSomethingUnderWay) {
      askForNotificationsOnce().catch((error: unknown) =>
        console.error('the permission for notifications could not be asked', error),
      )
    }
  }, [isSomethingUnderWay])

  return null
}
