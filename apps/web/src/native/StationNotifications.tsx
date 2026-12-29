import { App } from '@capacitor/app'
import { useEffect, useEffectEvent } from 'react'
import { useCatalog } from '../features/catalog/useCatalog'
import { fetchTrips } from '../features/market/api'
import { useStation } from '../features/station/useStation'
import {
  askForNotificationsOnce,
  clearNotifications,
  replaceNotifications,
} from './phoneNotifications'
import { planNotifications, stationEvents } from './stationNotifications'

/**
 * Leaves the messages about the station with the phone when the player leaves the app, and takes them
 * back when they return. The phone asks for the permission once something is under way, when the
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

  const hasFreighters = freighterCapacity > 0
  useEffect(() => {
    let isActive = true

    async function leave() {
      // At once, since the phone may stop the page before the trips arrive.
      await leaveNotifications([])
      if (!hasFreighters) {
        return
      }
      const trips = await fetchTrips()
      if (!isActive) {
        await leaveNotifications(trips.map((trip) => trip.returnAtMs))
      }
    }

    void clearNotifications()
    const listener = App.addListener('appStateChange', (state) => {
      isActive = state.isActive
      if (isActive) {
        void clearNotifications()
      } else {
        leave().catch((error: unknown) => console.error('the trips could not be read', error))
      }
    })
    return () => {
      isActive = true
      void listener.then((handle) => handle.remove())
    }
  }, [hasFreighters])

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
