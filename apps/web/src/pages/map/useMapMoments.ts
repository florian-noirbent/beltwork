import { type RefObject, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { showGainOrigins, type GainOrigin } from '../../features/effects/gainOrigin'
import { onMoment } from '../../features/effects/gameMoments'
import { hasFreighterReturned, type MarketTrip } from '../../features/market/marketModels'
import type {
  ActiveMiningOperationRow,
  MapAsteroid,
  MapCoordinates,
  MapElement,
} from '../../types/app'
import { loadImage, sharedImages } from '../render/loadImage'
import { mapChanges, tripArrivals, type MapView } from './mapChanges'
import { withMapEntityRenderer } from './panels/entityRenderers'
import { asteroidIconSize } from './render/asteroidSize'
import { tripDestination } from './render/freighterTrips'
import type { CameraState } from './render/mapCanvas'
import { isMapMomentOver, type MapMoment } from './render/mapMoments'

const RIG_COLOR = '#81e7ed'
const HUB_TRIP_COLOR = '#c4b5fd'
const DELIVERY_TRIP_COLOR = '#f59e0b'

/** A longer step of the clock is an absence, such as a hidden tab, which is not replayed. */
const MAX_CLOCK_STEP_MS = 5_000

/** The goods of a rig come with the snapshot that tells of its return. */
const RIG_CARGO_MS = 500

type MapMomentsOptions = {
  containerRef: RefObject<HTMLElement | null>
  camera: CameraState
  playerStation: MapCoordinates | null
  operations: readonly ActiveMiningOperationRow[]
  targetByOperationId: ReadonlyMap<string, MapCoordinates>
  /** Where they are now. Empty while the map loads. */
  asteroids: readonly MapAsteroid[]
  trips: readonly MarketTrip[] | null
  hubById: ReadonlyMap<string, MapCoordinates>
  /** The clock of the ships. */
  nowMs: number
  selectedElement: MapElement | null
}

const tripColor = ({ destination }: MarketTrip) =>
  destination === 'cycler' ? DELIVERY_TRIP_COLOR : HUB_TRIP_COLOR

/**
 * Compares each snapshot with the one before and shows on the map what happened to the player. The
 * first snapshot of a visit shows nothing. What other players do stays calm.
 */
export function useMapMoments({
  containerRef,
  camera,
  playerStation,
  operations,
  targetByOperationId,
  asteroids,
  trips,
  hubById,
  nowMs,
  selectedElement,
}: MapMomentsOptions) {
  const [moments] = useState<Set<MapMoment>>(() => new Set())
  const previousRef = useRef<MapView | null>(null)
  const previousNowRef = useRef(nowMs)
  /** Of `performance.now()`. */
  const rigReturnedAtRef = useRef(-Infinity)
  /** The asteroids that the player's rigs mined during this visit. */
  const [mined] = useState(() => new Set<string>())

  const add = (moment: MapMoment) => {
    const now = performance.now()
    moments.forEach((other) => {
      if (isMapMomentOver(other, now)) {
        moments.delete(other)
      }
    })
    moments.add(moment)
  }

  const isLoaded = playerStation !== null && asteroids.length > 0
  const showChanges = useEffectEvent(() => {
    operations.forEach(({ asteroidId }) => mined.add(asteroidId))
    const next: MapView = { operations, asteroids, trips }
    const previous = previousRef.current
    previousRef.current = isLoaded ? next : null
    if (previous === null || !isLoaded || playerStation === null) {
      return
    }
    const changes = mapChanges(previous, next, Date.now())
    const startedAtMs = performance.now()
    for (const { id } of changes.launchedRigs) {
      const to = targetByOperationId.get(id)
      if (to !== undefined) {
        add({ kind: 'launch', at: playerStation, to, color: RIG_COLOR, startedAtMs })
      }
    }
    for (const trip of changes.launchedTrips) {
      const to = tripDestination(trip, hubById)
      if (to !== null) {
        add({ kind: 'launch', at: playerStation, to, color: tripColor(trip), startedAtMs })
      }
    }
    for (const { id } of changes.arrivedRigs) {
      const at = targetByOperationId.get(id)
      if (at !== undefined) {
        add({ kind: 'arrival', at, color: RIG_COLOR, startedAtMs })
      }
    }
    if (changes.hasRigReturned) {
      rigReturnedAtRef.current = startedAtMs
      add({ kind: 'arrival', at: playerStation, color: RIG_COLOR, startedAtMs })
    }
    const size = asteroidIconSize(camera.scale)
    for (const asteroid of changes.gone) {
      if (mined.has(asteroid.id)) {
        const path = withMapEntityRenderer({ type: 'asteroid', data: asteroid }, (renderer, data) =>
          renderer.getIconPath(data),
        )
        const image = loadImage(path, sharedImages)
        add({ kind: 'emptied', at: asteroid, image, size, startedAtMs })
      }
    }
  })
  // Before `HudFeedback` asks where a gain comes from.
  useLayoutEffect(() => {
    showChanges()
  }, [isLoaded, operations, asteroids, trips])

  const showTripArrivals = useEffectEvent(() => {
    const fromMs = previousNowRef.current
    previousNowRef.current = nowMs
    if (trips === null || playerStation === null || nowMs - fromMs > MAX_CLOCK_STEP_MS) {
      return
    }
    const { atDestination, atHome } = tripArrivals(trips, fromMs, nowMs)
    const startedAtMs = performance.now()
    for (const trip of atDestination) {
      const at = tripDestination(trip, hubById)
      if (at !== null) {
        add({ kind: 'arrival', at, color: tripColor(trip), startedAtMs })
      }
    }
    for (const trip of atHome) {
      add({ kind: 'arrival', at: playerStation, color: tripColor(trip), startedAtMs })
    }
  })
  useEffect(() => {
    showTripArrivals()
  }, [nowMs])

  // Told by the action, because launches and arrivals also renew the date of the last scan.
  const showScan = useEffectEvent(() => {
    if (playerStation !== null && selectedElement?.type === 'asteroid') {
      add({
        kind: 'scan',
        at: playerStation,
        target: selectedElement.data,
        radius: asteroidIconSize(camera.scale) / 2,
        startedAtMs: performance.now(),
      })
    }
  })
  useEffect(
    () =>
      onMoment((moment) => {
        if (moment === 'scan.done') {
          showScan()
        }
      }),
    [],
  )

  const showSelection = useEffectEvent(() => {
    if (selectedElement === null) {
      return
    }
    add(
      withMapEntityRenderer(selectedElement, (renderer, data): MapMoment => {
        const { strokeStyle, radiusScale } = renderer.getSelectionStyle(data)
        return {
          kind: 'select',
          at: renderer.getCoordinates(data),
          radius: renderer.getIconSize(data, camera.scale) * radiusScale,
          color: strokeStyle,
          startedAtMs: performance.now(),
        }
      }),
    )
  })
  const selectedType = selectedElement?.type
  const selectedId = selectedElement?.data.id
  useEffect(() => {
    showSelection()
  }, [selectedType, selectedId])

  const findOrigin = useEffectEvent((good: string): GainOrigin | null => {
    const container = containerRef.current?.getBoundingClientRect()
    if (container === undefined || playerStation === null) {
      return null
    }
    const x = playerStation.x * camera.scale + camera.offsetX
    const y = playerStation.y * camera.scale + camera.offsetY
    if (x < 0 || y < 0 || x > container.width || y > container.height) {
      return null
    }
    const at = { x: x + container.left, y: y + container.top }
    const isRigCargo = performance.now() - rigReturnedAtRef.current < RIG_CARGO_MS
    if (isRigCargo && good !== 'credits') {
      return { at, moment: 'rig.returned' }
    }
    return hasFreighterReturned(trips ?? [], Date.now())
      ? { at, moment: good === 'credits' ? 'credits.gained' : 'goods.gained' }
      : null
  })
  useEffect(() => showGainOrigins((good) => findOrigin(good)), [])

  return moments
}
