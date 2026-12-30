import { type RefObject, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { useCatalog } from '../../features/catalog/useCatalog'
import { findEffectTarget, centerOf, jolt } from '../../features/effects/elementEffects'
import { playFlight, type StagePoint } from '../../features/effects/effectsStage'
import { recentActionPoint } from '../../features/effects/actionFeedback'
import { showGainOrigins, type GainOrigin } from '../../features/effects/gainOrigin'
import { announceMoment } from '../../features/effects/gameMoments'
import { prefersReducedMotion } from '../../features/effects/motionPreference'
import type { MarketTrip } from '../../features/market/marketModels'
import { useStation } from '../../features/station/useStation'
import type { BuildingRow } from '../../types/app'
import { TOUCHDOWN_MS, type BuildingMotion } from './render/buildingMotion'
import { isSceneMomentOver, type SceneMoment } from './render/sceneMoments'
import { waitingShipPlace } from './render/stationFx'
import type { StationCameraState } from './render/stationScene'
import { stationSlotLayout } from './slotLayout'
import { stationChanges, type StationChanges, type StationView } from './stationChanges'

/** A freighter that came home longer ago did not bring what is gained now. */
const FREIGHTER_MEMORY_MS = 30_000

/** More kinds at once would be a cloud. */
const MAX_COST_KINDS = 3

const NO_CHANGES: StationChanges = {
  ordered: [],
  finished: [],
  produced: [],
  hasRigReturned: false,
}

type SceneMomentsOptions = {
  containerRef: RefObject<HTMLElement | null>
  camera: StationCameraState
  motion: BuildingMotion
  trips: readonly MarketTrip[]
}

const slotOf = ({ slotIndex }: BuildingRow) =>
  stationSlotLayout.find((slot) => slot.slotIndex === slotIndex)

/**
 * Compares each snapshot with the one before and shows on the scene what changed. The first snapshot
 * of a visit changes nothing. Call it before the effect that draws the scene.
 */
export function useSceneMoments({ containerRef, camera, motion, trips }: SceneMomentsOptions) {
  const { buildings, inventory, activeMiningOperations, playerStation } = useStation()
  const catalog = useCatalog()
  const [shownLevels] = useState(() => new Map<string, number>())
  const [moments] = useState<Set<SceneMoment>>(() => new Set())
  const previousRef = useRef<StationView | null>(null)
  const changesRef = useRef(NO_CHANGES)

  /** From the scene to the window. */
  function toWindow({ x, y }: StagePoint): StagePoint {
    const box = containerRef.current?.getBoundingClientRect()
    return {
      x: x * camera.scale + camera.offsetX + (box?.left ?? 0),
      y: y * camera.scale + camera.offsetY + (box?.top ?? 0),
    }
  }

  function showOrder(building: BuildingRow) {
    const slot = slotOf(building)
    if (slot === undefined) {
      return
    }
    moments.add({ kind: 'ordered', slot, label: '', startedAtMs: performance.now() })
    const storage = findEffectTarget('storage')
    // A waiting job was paid when the player ordered it, long before it starts on its own.
    if (storage === null || recentActionPoint() === null) {
      return
    }
    const cost = building.nextLevel?.cost ?? []
    cost.slice(0, MAX_COST_KINDS).forEach(({ resourceKey }, index) =>
      playFlight({
        from: centerOf(storage),
        to: toWindow(slot),
        imagePath: catalog.resources.iconPath(resourceKey),
        count: 3,
        delayMs: index * 120,
      }),
    )
  }

  function showFinished(building: BuildingRow) {
    const slot = slotOf(building)
    if (slot === undefined) {
      return
    }
    const isNew = building.level === 1
    const delayMs = isNew && !prefersReducedMotion() ? TOUCHDOWN_MS : 0
    motion.start(building.id, isNew ? 'drop' : 'hop')
    const label = isNew ? catalog.buildings.name(building.type) : `Level ${building.level}`
    moments.add({ kind: 'finished', slot, label, startedAtMs: performance.now() + delayMs })
    if (containerRef.current !== null) {
      // Not the container: that would move the panel inside it, which is fixed to the window.
      containerRef.current
        .querySelectorAll(':scope > canvas')
        .forEach((canvas) => jolt(canvas, delayMs))
    }
  }

  const isLoaded = playerStation !== null
  const showChanges = useEffectEvent(() => {
    const next = { buildings, miningOperations: activeMiningOperations }
    const previous = previousRef.current
    previousRef.current = isLoaded ? next : null
    const now = performance.now()
    moments.forEach((moment) => {
      if (isSceneMomentOver(moment, now)) {
        moments.delete(moment)
      }
    })
    changesRef.current = previous && isLoaded ? stationChanges(previous, next) : NO_CHANGES
    const { ordered, finished } = changesRef.current
    ordered.forEach(showOrder)
    // An answer that was overtaken can bring back an older snapshot for a moment.
    const news = finished.filter(({ id, level }) => level > (shownLevels.get(id) ?? 0))
    news.forEach((building) => {
      shownLevels.set(building.id, building.level)
      showFinished(building)
    })
    if (news.length > 0) {
      announceMoment('build.finished')
    }
  })
  // Before the scene is drawn, and before `HudFeedback` asks where a gain comes from.
  useLayoutEffect(() => {
    showChanges()
  }, [isLoaded, buildings, activeMiningOperations, inventory])

  function berthPoint(ship: 'rig' | 'freighter') {
    // Already on the canvas, so only the place of the canvas in the window is missing.
    const place = waitingShipPlace(ship, camera)
    const box = containerRef.current?.getBoundingClientRect()
    return { x: place.x + (box?.left ?? 0), y: place.y + (box?.top ?? 0) }
  }

  const findOrigin = useEffectEvent((good: string): GainOrigin | null => {
    const { produced, hasRigReturned } = changesRef.current
    const factory = produced.find(({ factoryJob }) =>
      catalog.blueprints
        .get(factoryJob?.blueprintId ?? '')
        ?.outputs.some(({ resourceId }) => resourceId === good),
    )
    const slot = factory && slotOf(factory)
    if (slot) {
      return { at: toWindow(slot), moment: 'factory.cycle' }
    }
    if (hasRigReturned && good !== 'credits') {
      return { at: berthPoint('rig'), moment: 'rig.returned' }
    }
    const nowMs = Date.now()
    const isFreighterBack = trips.some(
      ({ returnAtMs }) => returnAtMs <= nowMs && nowMs - returnAtMs < FREIGHTER_MEMORY_MS,
    )
    return isFreighterBack
      ? {
          at: berthPoint('freighter'),
          moment: good === 'credits' ? 'credits.gained' : 'goods.gained',
        }
      : null
  })
  useEffect(() => showGainOrigins((good) => findOrigin(good)), [])

  return moments
}
