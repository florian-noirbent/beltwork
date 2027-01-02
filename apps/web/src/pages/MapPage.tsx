import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
} from 'react'
import { useSearchParams } from 'react-router-dom'
import type { MarketHub, MarketTrip } from '../features/market/marketModels'
import { useHelp } from '../features/help/useHelp'
import { useMarketFeed } from '../features/market/useMarketFeed'
import {
  findMapElement,
  placeCycler,
  toMapElements,
  withPlacedCycler,
} from '../features/station/mapElements'
import { MOUSE_SLIP_PX, pointerSlipPx } from '../features/input/pointerSlip'
import { MAP_STATION_PARAM } from '../features/station/mapLinks'
import { placeStation } from '../features/station/stationDrift'
import { useStation } from '../features/station/useStation'
import { LIVE_PROGRESS_TICK_MS, useNowMs } from '../hooks/useNowMs'
import { useRedraw } from '../hooks/useRedraw'
import type {
  HelpRequest,
  MapCoordinates,
  MapElement,
  MapElementRef,
  MapWorldBounds,
} from '../types/app'
import { CanvasElementList } from '../components/CanvasElementList'
import { mapElementKey, mapElementListItems, mapElementRef } from './map/mapElementList'
import { AbstractPanel } from './map/panels/AbstractPanel'
import { entityRenderers, withMapEntityRenderer } from './map/panels/entityRenderers'
import {
  drawBackgroundAndWorldBorder,
  drawEntity,
  drawMiningOperationOverlays,
  findEntityHits,
  pickHit,
  type CameraState,
} from './map/render/mapCanvas'
import { stationsCallingForHelp } from './map/render/helpSignals'
import { CYCLER_RELOAD_RETRY_MS, CYCLER_TICK_MS, drawCyclerPath } from './map/render/cyclerPath'
import { drawFreighterTripOverlays, hasActiveFreighterTrip } from './map/render/freighterTrips'
import {
  clampMapCameraOffset,
  initialMapView,
  revealOffset,
  zoomMapViewAt,
} from './map/render/mapCamera'
import { drawScanArea, drawScanRangeMarkers } from './map/render/scanArea'
import { sharedImages } from './render/loadImage'
import { useCanvasCamera, type CameraOffset, type CanvasSize } from './render/useCanvasCamera'
import { keepTapOnCanvas } from './render/keepTapOnCanvas'
import { useCanvasWheel } from './render/useCanvasWheel'
import { useViewGlide } from './render/useViewGlide'
import { sidePanelWidth } from '../components/sidePanelWidth'
import {
  canvasOverlayClassName,
  canvasPageClassName,
  canvasViewportClassName,
} from '../components/styles'
import { GuideSpot } from '../components/station/GuideSpot'
import { useNextGoal } from '../features/objectives/useStationGuide'
import { MapAmbientCanvas } from './map/MapAmbientCanvas'
import { MapFxLayer } from './map/MapFxLayer'
import { MapShipsCanvas } from './map/MapShipsCanvas'
import { nearestFreeAsteroid } from './map/nearestFreeAsteroid'
import { CoursePreviewLabel } from './map/CoursePreviewLabel'
import { previewCourse } from './map/coursePreview'
import { drawStationCourse, stationVelocity } from './map/render/stationCourse'
import { useCourseDrag } from './map/useCourseDrag'
import { courseText } from './map/courseText'
import { useMapMoments } from './map/useMapMoments'
import { useMapShips } from './map/useMapShips'
import {
  DRIFT_TICK_MS,
  driftAsteroids,
  drawDriftArrow,
  rigTarget,
} from './map/render/asteroidDrift'
import type { AmbientFocus } from './map/render/ambient'

/** Around an asteroid at any zoom. */
const GUIDE_SPOT_PX = 56
const NO_TRIPS: readonly MarketTrip[] = []
const NO_HUBS: readonly MarketHub[] = []
/** A finger needs more than the icon to take hold of the station. */
const STATION_TOUCH_RADIUS_PX = 26
/** Two taps this close are at the same place. The second one selects the next station there. */
const SAME_PLACE_PX = 16
const COURSE_NOTICE_MS = 8_000
const stationRenderer = entityRenderers.station

function clampToWorld(
  offset: CameraOffset,
  scale: number,
  canvasSize: CanvasSize,
  worldBounds: MapWorldBounds,
): CameraOffset {
  return clampMapCameraOffset(
    offset.x,
    offset.y,
    scale,
    canvasSize.width,
    canvasSize.height,
    worldBounds,
  )
}

/** No poll tells that a request expired. */
function openRequest(request: HelpRequest | null, nowMs: number): HelpRequest | null {
  return request !== null && request.expiresAtMs > nowMs ? request : null
}

export function MapPage() {
  const {
    mapSnapshot,
    activeMiningOperations,
    mapError,
    isMapLoading,
    playerStation: ownStation,
    drift,
    inventory,
    setCourse,
    selectedElementRef,
    setSelectedElementRef,
    clearSelectedElement,
    refreshMapSnapshot,
    refreshStationSnapshot,
  } = useStation()
  // For the hub panel, and the player's trips for the freighters.
  const market = useMarketFeed()
  const trips = market.snapshot?.trips ?? NO_TRIPS

  // The map may be older than what became of the player's own request.
  const { state: help } = useHelp()
  const { ships, stationPlaces, refreshMapShips } = useMapShips({
    mapSnapshot,
    isMapLoading,
    refreshMapSnapshot,
  })

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const dragStartRef = useRef({ x: 0, y: 0, offsetX: 0, offsetY: 0 })
  const didDragRef = useRef(false)
  /** How far from its centre the pointer that holds the station counts as on it, at least. */
  const stationReachPxRef = useRef(0)
  const lastTapRef = useRef<{ at: MapCoordinates; selected: MapElementRef } | null>(null)
  const dragThresholdRef = useRef(MOUSE_SLIP_PX)
  /** What a click selects, wherever a trembling hand ends it. Null while no press began here. */
  const pressedAtRef = useRef<MapCoordinates | null>(null)

  // The station of a link to the map (`mapStationPath`). When this snapshot is older than the
  // station, the map loads again once before the camera is placed.
  const [searchParams] = useSearchParams()
  const linkedStationId = searchParams.get(MAP_STATION_PARAM)
  const linkedStation =
    mapSnapshot.stations.find((station) => station.id === linkedStationId) ?? null
  const isLinkMissing = !isMapLoading && linkedStationId !== null && linkedStation === null
  const [hasLookedForLink, setHasLookedForLink] = useState(false)
  useEffect(() => {
    if (!isLinkMissing || hasLookedForLink) {
      return
    }
    refreshMapSnapshot()
      .catch(() => {})
      .finally(() => setHasLookedForLink(true))
  }, [hasLookedForLink, isLinkMissing, refreshMapSnapshot])
  const foundStationId = linkedStation?.id ?? null
  useEffect(() => {
    if (foundStationId !== null) {
      setSelectedElementRef({ type: 'station', id: foundStationId })
    }
  }, [foundStationId, setSelectedElementRef])

  // The asteroids and the stations move on a clock of their own, with no request.
  const driftNowMs = useNowMs(true, DRIFT_TICK_MS)
  const playerStation = useMemo(
    () => ownStation && placeStation(ownStation, driftNowMs),
    [ownStation, driftNowMs],
  )
  // The other courses come with the ships, so an open map follows them.
  const otherStations = useMemo(() => {
    const placeById = new Map(stationPlaces.map((place) => [place.id, place]))
    return mapSnapshot.stations
      .filter(({ id }) => id !== ownStation?.id)
      .map((station) => {
        const placed = placeStation({ ...station, ...placeById.get(station.id) }, driftNowMs)
        return { ...placed, helpRequest: openRequest(placed.helpRequest, driftNowMs) }
      })
  }, [driftNowMs, mapSnapshot.stations, ownStation?.id, stationPlaces])
  // The player's own is drawn last, so it lies on top.
  const placedMap = useMemo(() => {
    const own = mapSnapshot.stations.find(({ id }) => id === playerStation?.id)
    const { scanArea } = mapSnapshot
    return {
      ...mapSnapshot,
      stations:
        own === undefined || playerStation === null
          ? otherStations
          : [
              ...otherStations,
              {
                ...own,
                helpRequest: openRequest(
                  help === null ? own.helpRequest : help.request,
                  driftNowMs,
                ),
                x: playerStation.x,
                y: playerStation.y,
                course: playerStation.course,
                arrivesAtMs: playerStation.arrivesAtMs,
              },
            ],
      scanArea:
        scanArea === null || playerStation === null
          ? scanArea
          : { ...scanArea, x: playerStation.x, y: playerStation.y },
    }
  }, [driftNowMs, help, mapSnapshot, otherStations, playerStation])
  const stationsInNeed = useMemo(
    () =>
      stationsCallingForHelp(
        placedMap.stations,
        playerStation && { id: playerStation.id, tier: playerStation.tier.tier },
      ),
    [placedMap.stations, playerStation],
  )

  // Centre on the linked station, else on the player station, framing its scan area, once the
  // canvas size, the player position and the map snapshot are known.
  const {
    containerRef,
    canvasSize,
    view: { scale, offset },
    isViewReady,
    setView,
  } = useCanvasCamera({
    scene: mapSnapshot.worldBounds,
    getInitialView: (size) =>
      playerStation && !isMapLoading && (!isLinkMissing || hasLookedForLink)
        ? initialMapView(
            size,
            linkedStation === null ? playerStation : placeStation(linkedStation, driftNowMs),
            mapSnapshot.scanArea?.rangeUnits ?? null,
          )
        : null,
    clampOffset: clampToWorld,
  })
  const [isDragging, setIsDragging] = useState(false)
  const [hoveredElementRef, setHoveredElementRef] = useState<MapElementRef | null>(null)
  const [hoverPosition, setHoverPosition] = useState<{ x: number; y: number } | null>(null)
  const { revision: imageVersion, redraw } = useRedraw()

  // The cycler moves on a timer of its own, computed from its week's path with no request.
  const cyclerNowMs = useNowMs(mapSnapshot.cycler !== null, CYCLER_TICK_MS)
  const asteroids = useMemo(() => driftAsteroids(placedMap, driftNowMs), [placedMap, driftNowMs])
  const placedCycler = useMemo(
    () => (mapSnapshot.cycler === null ? null : placeCycler(mapSnapshot.cycler, cyclerNowMs)),
    [mapSnapshot.cycler, cyclerNowMs],
  )
  const elements = useMemo(
    () => withPlacedCycler(toMapElements({ ...placedMap, asteroids }), placedCycler),
    [asteroids, placedMap, placedCycler],
  )
  const selectedElement = useMemo<MapElement | null>(
    () => findMapElement(elements, selectedElementRef),
    [elements, selectedElementRef],
  )
  const playerElement = useMemo(
    () => placedMap.stations.find(({ id }) => id === playerStation?.id) ?? null,
    [placedMap.stations, playerStation?.id],
  )
  const stationIconSize = playerElement && stationRenderer.getIconSize(playerElement, scale)

  /** Dropped, until the API has answered. */
  const [dropped, setDropped] = useState<MapCoordinates | null>(null)
  const [isCourseRefused, setIsCourseRefused] = useState(false)
  useEffect(() => {
    if (!isCourseRefused) {
      return
    }
    const timer = window.setTimeout(() => setIsCourseRefused(false), COURSE_NOTICE_MS)
    return () => window.clearTimeout(timer)
  }, [isCourseRefused])
  const courseDrag = useCourseDrag((at) => {
    if (playerStation === null || (at === null && playerStation.course === null)) {
      return
    }
    setDropped(at)
    setCourse(at ?? playerStation)
      .catch(() => setIsCourseRefused(true))
      .finally(() => setDropped(null))
  })
  const courseTarget = courseDrag.target?.at ?? dropped
  const preview = useMemo(
    () =>
      courseTarget === null || playerStation === null || drift === null
        ? null
        : previewCourse({
            from: playerStation,
            target: courseTarget,
            drift,
            inventory,
            map: placedMap,
            others: otherStations,
            marketHubs: market.snapshot?.hubs ?? NO_HUBS,
          }),
    [
      courseTarget,
      drift,
      inventory,
      market.snapshot?.hubs,
      otherStations,
      placedMap,
      playerStation,
    ],
  )
  const shownCourse = useMemo(() => {
    if (playerStation === null) {
      return null
    }
    if (preview !== null) {
      return { from: playerStation, to: preview.to, label: '', isWaiting: false }
    }
    const { course, arrivesAtMs } = playerStation
    const text = courseText(playerStation, driftNowMs)
    return course === null || text === null
      ? null
      : { from: playerStation, to: course.to, label: text, isWaiting: arrivesAtMs === null }
  }, [driftNowMs, playerStation, preview])
  const listItems = useMemo(() => mapElementListItems(elements), [elements])
  const hoveredElement = useMemo<MapElement | null>(
    () => findMapElement(elements, hoveredElementRef),
    [elements, hoveredElementRef],
  )

  // When the cycler's week ends, load the map again for the next week's. When this clock is ahead
  // of the API's, or a load failed, try again a little later.
  const loadedCycler = mapSnapshot.cycler
  useEffect(() => {
    if (loadedCycler === null) {
      return
    }
    let timer: ReturnType<typeof setTimeout>
    const reloadIn = (delayMs: number) => {
      timer = setTimeout(() => {
        refreshMapSnapshot().catch(() => {
          reloadIn(CYCLER_RELOAD_RETRY_MS)
        })
      }, delayMs)
    }
    const untilClosesMs = loadedCycler.closesAtMs - Date.now()
    reloadIn(untilClosesMs > 0 ? untilClosesMs : CYCLER_RELOAD_RETRY_MS)
    return () => {
      clearTimeout(timer)
    }
  }, [loadedCycler, refreshMapSnapshot])

  const hubById = useMemo(
    () => new Map(mapSnapshot.hubs.map((hub) => [hub.id, { x: hub.x, y: hub.y }])),
    [mapSnapshot.hubs],
  )
  // The clock of the rigs and the freighters, which stops while none is out.
  const craftNowMs = useNowMs(
    activeMiningOperations.length > 0 || hasActiveFreighterTrip(trips),
    LIVE_PROGRESS_TICK_MS,
  )

  const rigTargets = useMemo(() => {
    const asteroidById = new Map(asteroids.map((asteroid) => [asteroid.id, asteroid]))
    return new Map(
      activeMiningOperations.flatMap((operation) => {
        const asteroid = asteroidById.get(operation.asteroidId)
        return asteroid === undefined
          ? []
          : [
              [
                operation.id,
                rigTarget(
                  asteroid,
                  Date.parse(operation.startedAt),
                  driftNowMs,
                  mapSnapshot.worldBounds,
                ),
              ] as const,
            ]
      }),
    )
  }, [activeMiningOperations, asteroids, driftNowMs, mapSnapshot.worldBounds])

  const moments = useMapMoments({
    containerRef,
    camera: { scale, offsetX: offset.x, offsetY: offset.y },
    playerStation,
    operations: activeMiningOperations,
    targetByOperationId: rigTargets,
    asteroids,
    trips: market.snapshot?.trips ?? null,
    hubById,
    nowMs: craftNowMs,
    selectedElement,
  })

  // The panel opens over the right side of the canvas, so the view makes room for what it is about.
  const { glide, stopGlide } = useViewGlide(setView)
  const revealSelection = useEffectEvent(() => {
    const container = containerRef.current?.getBoundingClientRect()
    if (selectedElement === null || !canvasSize || container === undefined) {
      return
    }
    const point = withMapEntityRenderer(selectedElement, (renderer, data) =>
      renderer.getCoordinates(data),
    )
    const panelLeft = window.innerWidth - sidePanelWidth(window.innerWidth) - container.left
    const free = { width: Math.min(canvasSize.width, panelLeft), height: canvasSize.height }
    const target = clampToWorld(
      revealOffset({ scale, offset }, point, free),
      scale,
      canvasSize,
      mapSnapshot.worldBounds,
    )
    if (target.x !== offset.x || target.y !== offset.y) {
      glide({ scale, offset }, target)
    }
  })
  const revealedKey =
    isViewReady && selectedElement ? mapElementKey(mapElementRef(selectedElement)) : null
  useEffect(() => {
    if (revealedKey !== null) {
      revealSelection()
    }
  }, [revealedKey])

  // Before the paint, like the layers over and under this canvas: they show the same camera.
  useLayoutEffect(() => {
    if (!canvasSize) {
      return
    }

    const canvas = canvasRef.current
    if (!canvas) {
      return
    }

    canvas.width = canvasSize.width
    canvas.height = canvasSize.height
    const context = canvas.getContext('2d')
    if (!context) {
      return
    }

    const camera: CameraState = {
      scale,
      offsetX: offset.x,
      offsetY: offset.y,
    }

    drawBackgroundAndWorldBorder(
      context,
      canvas.width,
      canvas.height,
      camera,
      mapSnapshot.worldBounds,
    )
    drawScanArea(context, camera, placedMap.scanArea)
    drawScanRangeMarkers(context, camera, asteroids)
    if (placedCycler !== null) {
      drawCyclerPath(context, camera, placedCycler)
    }

    if (shownCourse !== null && stationIconSize !== null) {
      drawStationCourse(context, camera, { ...shownCourse, iconSize: stationIconSize })
    }

    for (const entity of elements) {
      drawEntity(
        context,
        entity,
        withMapEntityRenderer,
        camera,
        sharedImages,
        redraw,
        selectedElementRef,
        hoveredElementRef,
      )
    }

    if (selectedElement?.type === 'asteroid') {
      drawDriftArrow(context, camera, selectedElement.data)
    }
    const heading = selectedElement?.type === 'station' ? selectedElement.data : null
    for (const station of new Set([heading, playerElement])) {
      if (station !== null && preview === null) {
        drawDriftArrow(
          context,
          camera,
          { x: station.x, y: station.y, drift: stationVelocity(station) },
          stationRenderer.getIconSize(station, scale),
        )
      }
    }

    drawMiningOperationOverlays(context, camera, {
      playerStation,
      operations: activeMiningOperations,
      targetByOperationId: rigTargets,
      nowMs: craftNowMs,
    })

    drawFreighterTripOverlays(context, camera, {
      playerStation,
      trips,
      hubById,
      nowMs: craftNowMs,
    })
  }, [
    activeMiningOperations,
    rigTargets,
    canvasSize,
    craftNowMs,
    elements,
    hubById,
    hoveredElementRef,
    imageVersion,
    asteroids,
    selectedElement,
    mapSnapshot.worldBounds,
    offset,
    placedMap.scanArea,
    playerElement,
    preview,
    shownCourse,
    stationIconSize,
    placedCycler,
    playerStation,
    scale,
    selectedElementRef,
    trips,
    redraw,
  ])

  /** The goods have left, a trade ship is away and the station no longer waits. */
  function handleHelpSent() {
    refreshStationSnapshot().catch(() => {})
    market.refresh()
    refreshMapShips()
  }

  function toWorldCoordinates(clientX: number, clientY: number) {
    const rect = canvasRef.current?.getBoundingClientRect()
    if (!rect) {
      return null
    }

    const screenX = clientX - rect.left
    const screenY = clientY - rect.top
    return {
      x: (screenX - offset.x) / scale,
      y: (screenY - offset.y) / scale,
      screenX,
      screenY,
    }
  }

  function findHits(worldX: number, worldY: number): MapElementRef[] {
    return findEntityHits(worldX, worldY, elements, scale, withMapEntityRenderer)
  }

  function isOnPlayerStation(world: MapCoordinates, minimumPx = 0): boolean {
    return (
      playerElement !== null &&
      Math.hypot(world.x - playerElement.x, world.y - playerElement.y) <=
        Math.max(stationRenderer.getHitRadius(playerElement, scale), minimumPx / scale)
    )
  }

  function handlePointerDown(event: PointerEvent<HTMLCanvasElement>) {
    if (courseDrag.claimsPress(event.pointerId, event.isPrimary)) {
      setIsDragging(false)
      return
    }
    dragThresholdRef.current = pointerSlipPx(event.pointerType)
    dragStartRef.current = {
      x: event.clientX,
      y: event.clientY,
      offsetX: offset.x,
      offsetY: offset.y,
    }
    didDragRef.current = false
    stopGlide()
    setIsDragging(true)
    const world = toWorldCoordinates(event.clientX, event.clientY)
    pressedAtRef.current = world
    // So a release outside the canvas still ends the press.
    event.currentTarget.setPointerCapture(event.pointerId)
    const fingerPx = event.pointerType === 'touch' ? STATION_TOUCH_RADIUS_PX : 0
    if (
      event.isPrimary &&
      event.button === 0 &&
      drift !== null &&
      dropped === null &&
      world &&
      isOnPlayerStation(world, fingerPx)
    ) {
      courseDrag.hold(event.pointerId)
      stationReachPxRef.current = fingerPx
    }
  }

  function handlePointerMove(event: PointerEvent<HTMLCanvasElement>) {
    if (courseDrag.isIgnored(event.pointerId)) {
      return
    }
    const world = toWorldCoordinates(event.clientX, event.clientY)
    if (world) {
      setHoverPosition({ x: world.screenX, y: world.screenY })
      setHoveredElementRef(
        courseDrag.target === null
          ? pickHit(findHits(world.x, world.y), null, playerElement?.id ?? null)
          : null,
      )
    }

    if (!isDragging || !canvasSize) {
      return
    }

    const deltaX = event.clientX - dragStartRef.current.x
    const deltaY = event.clientY - dragStartRef.current.y
    if (!didDragRef.current && Math.hypot(deltaX, deltaY) > dragThresholdRef.current) {
      didDragRef.current = true
    }

    if (courseDrag.isHolding(event.pointerId)) {
      if (didDragRef.current && world) {
        setIsCourseRefused(false)
        courseDrag.moveTo(
          isOnPlayerStation(world, stationReachPxRef.current) ? null : { x: world.x, y: world.y },
        )
      }
      return
    }

    setView({
      scale,
      offset: {
        x: dragStartRef.current.offsetX + deltaX,
        y: dragStartRef.current.offsetY + deltaY,
      },
    })
  }

  function handlePointerUp(event: PointerEvent<HTMLCanvasElement>) {
    if (courseDrag.release(event.pointerId)) {
      setIsDragging(false)
      return
    }
    const world = pressedAtRef.current
    pressedAtRef.current = null
    const didDrag = courseDrag.isHolding(event.pointerId) ? courseDrag.drop() : didDragRef.current
    setIsDragging(false)
    didDragRef.current = false

    if (!world || didDrag) {
      return
    }

    // The panel of the first selection covers the page, so it is closed before the next tap.
    const lastTap = lastTapRef.current
    const isSamePlace =
      lastTap !== null &&
      Math.hypot(world.x - lastTap.at.x, world.y - lastTap.at.y) * scale <= SAME_PLACE_PX
    const hit = pickHit(
      findHits(world.x, world.y),
      isSamePlace ? lastTap.selected : null,
      playerElement?.id ?? null,
    )
    lastTapRef.current = hit && { at: world, selected: hit }
    if (!hit) {
      clearSelectedElement()
      return
    }

    setSelectedElementRef(hit)
  }

  function handleWheel(event: WheelEvent) {
    if (!canvasSize) {
      return
    }

    stopGlide()
    const pointer = toWorldCoordinates(event.clientX, event.clientY)
    // The world point under the pointer stays under it.
    const anchor = pointer ? { x: pointer.screenX, y: pointer.screenY } : offset
    setView(zoomMapViewAt({ scale, offset }, anchor, event.deltaY))
  }

  useCanvasWheel(canvasRef, canvasSize !== null, handleWheel)

  const tooltipStyle =
    canvasSize && hoverPosition
      ? {
          left: Math.min(Math.max(10, hoverPosition.x + 12), Math.max(10, canvasSize.width - 230)),
          top: Math.min(Math.max(10, hoverPosition.y + 12), Math.max(10, canvasSize.height - 96)),
        }
      : undefined

  const ambientFocus: AmbientFocus[] = []
  for (const [element, selected] of [
    [selectedElement, true],
    [hoveredElement, false],
  ] as const) {
    if (element === null || (!selected && element === selectedElement)) {
      continue
    }
    const { coordinates, iconSize } = withMapEntityRenderer(element, (renderer, data) => ({
      coordinates: renderer.getCoordinates(data),
      iconSize: renderer.getIconSize(data, scale),
    }))
    ambientFocus.push({
      x: coordinates.x * scale + offset.x,
      y: coordinates.y * scale + offset.y,
      radius: iconSize / 2,
      selected,
    })
  }

  // The first goal is a rig at an asteroid, and the nearest one is reached soonest.
  const goal = useNextGoal()
  const guidedAsteroid =
    goal?.goal_kind === 'rig_reaches_asteroid' && selectedElement?.type !== 'asteroid'
      ? nearestFreeAsteroid(asteroids, playerStation)
      : null

  const selectedLabel = selectedElement
    ? withMapEntityRenderer(selectedElement, (renderer, data) => renderer.getLabel(data))
    : null

  return (
    <section aria-label={t`Map page canvas`} className={canvasPageClassName}>
      <div ref={containerRef} className={canvasViewportClassName}>
        <div className={canvasOverlayClassName}>
          {isMapLoading ? (
            <span
              role="status"
              className="rounded-full border border-slate-300/12 bg-slate-950/70 px-2.5 py-1 backdrop-blur-md text-xs text-slate-200"
            >
              <Trans>Loading map...</Trans>
            </span>
          ) : null}
          {mapError ? (
            <span
              role="alert"
              className="rounded-md bg-rose-900/70 px-2 py-1 text-xs text-rose-100"
            >
              <Trans>Map unavailable.</Trans>
            </span>
          ) : null}
          {isCourseRefused ? (
            <span
              role="alert"
              className="animate-notice-in rounded-md bg-rose-900/70 px-2 py-1 text-xs text-rose-100"
            >
              <Trans>The course could not be set. Try again.</Trans>
            </span>
          ) : null}
          {selectedLabel ? (
            <span className="rounded-full border border-slate-300/12 bg-slate-950/70 px-2.5 py-1 backdrop-blur-md text-xs text-slate-200">
              <Trans>Selected: {selectedLabel}</Trans>
            </span>
          ) : null}
          {/* The keyboard's way to the elements: out of sight until the focus is in it. */}
          <div className="sr-only focus-within:not-sr-only">
            <CanvasElementList
              title={t`Map elements`}
              items={listItems}
              selectedKey={selectedElementRef ? mapElementKey(selectedElementRef) : null}
              onSelect={(key) => {
                const element = elements.find(
                  (candidate) => mapElementKey(mapElementRef(candidate)) === key,
                )
                if (element) {
                  setSelectedElementRef(mapElementRef(element))
                }
              }}
            />
          </div>
        </div>

        {courseDrag.target ? (
          <CoursePreviewLabel
            preview={preview}
            isDrifting={playerStation?.course != null}
            style={tooltipStyle}
          />
        ) : null}

        {hoveredElement && hoverPosition && !selectedElementRef && courseDrag.target === null ? (
          <div
            className="bw-glass pointer-events-none absolute z-20 animate-fade-in rounded-xl px-3 py-2 text-xs text-slate-100"
            style={tooltipStyle}
          >
            {withMapEntityRenderer(hoveredElement, (renderer, data) =>
              renderer.renderTooltip(data),
            )}
          </div>
        ) : null}

        {canvasSize ? (
          <canvas
            ref={canvasRef}
            // The tests follow the zoom.
            data-zoom-percent={(scale * 100).toFixed(0)}
            className={`relative block h-full w-full touch-none ${hoveredElement ? 'cursor-pointer' : isDragging ? 'cursor-grabbing' : 'cursor-grab'}`}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onTouchEnd={keepTapOnCanvas}
            onPointerLeave={() => {
              setHoveredElementRef(null)
              setHoverPosition(null)
            }}
            onPointerCancel={() => {
              courseDrag.abort()
              setIsDragging(false)
              pressedAtRef.current = null
              didDragRef.current = false
            }}
          />
        ) : (
          <div className="h-full w-full" />
        )}

        {/*
         * After the main canvas in the document, so queries find that one first; it paints under it all the
         * same (`-z-10`).
         */}
        {canvasSize ? (
          <MapAmbientCanvas
            frame={{
              width: canvasSize.width,
              height: canvasSize.height,
              camera: { scale, offsetX: offset.x, offsetY: offset.y },
              scanArea: placedMap.scanArea,
              focus: ambientFocus,
            }}
          />
        ) : null}

        {/* After the ambient canvas, so it paints over the sky and under the entities. */}
        {canvasSize ? (
          <MapShipsCanvas
            width={canvasSize.width}
            height={canvasSize.height}
            camera={{ scale, offsetX: offset.x, offsetY: offset.y }}
            ships={ships}
            mapSnapshot={placedMap}
          />
        ) : null}

        {canvasSize ? (
          <MapFxLayer
            width={canvasSize.width}
            height={canvasSize.height}
            camera={{ scale, offsetX: offset.x, offsetY: offset.y }}
            playerStation={playerStation}
            operations={activeMiningOperations}
            targetByOperationId={rigTargets}
            moments={moments}
            stationsInNeed={stationsInNeed}
          />
        ) : null}

        {canvasSize && guidedAsteroid ? (
          <GuideSpot
            x={guidedAsteroid.x * scale + offset.x}
            y={guidedAsteroid.y * scale + offset.y}
            width={GUIDE_SPOT_PX}
            height={GUIDE_SPOT_PX}
          />
        ) : null}

        <AbstractPanel
          selectedElement={selectedElement}
          onClose={clearSelectedElement}
          market={market}
          onHelpSent={handleHelpSent}
        />
      </div>
    </section>
  )
}
