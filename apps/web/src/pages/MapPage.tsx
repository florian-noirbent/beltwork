import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import type { MarketTrip } from '../features/market/marketModels'
import { useMarketFeed } from '../features/market/useMarketFeed'
import { findMapElement, placeCycler, withPlacedCycler } from '../features/station/mapElements'
import { useStation } from '../features/station/useStation'
import { useNowMs } from '../hooks/useNowMs'
import type { MapElement, MapElementRef, MapWorldBounds } from '../types/app'
import { CanvasElementList } from '../components/CanvasElementList'
import { mapElementKey, mapElementListItems, mapElementRef } from './map/mapElementList'
import { AbstractPanel } from './map/panels/AbstractPanel'
import { withMapEntityRenderer } from './map/panels/entityRenderers'
import {
  drawBackgroundAndWorldBorder,
  drawEntity,
  drawMiningOperationOverlays,
  findNearestEntityHit,
  type CameraState,
} from './map/render/mapCanvas'
import { CYCLER_RELOAD_RETRY_MS, CYCLER_TICK_MS, drawCyclerPath } from './map/render/cyclerPath'
import { drawFreighterTripOverlays, hasActiveFreighterTrip } from './map/render/freighterTrips'
import { clampMapCameraOffset, initialMapView, zoomMapViewAt } from './map/render/mapCamera'
import { drawScanArea, drawScanRangeMarkers } from './map/render/scanArea'
import { useCanvasCamera, type CameraOffset, type CanvasSize } from './render/useCanvasCamera'
import { useCanvasWheel } from './render/useCanvasWheel'
import { canvasOverlayClassName, canvasPageClassName, canvasViewportClassName } from './styles'
import { MapAmbientCanvas } from './map/MapAmbientCanvas'
import type { AmbientFocus } from './map/render/ambient'

const DRAG_THRESHOLD_MOUSE_PX = 4
const DRAG_THRESHOLD_TOUCH_PX = 12
const NO_TRIPS: readonly MarketTrip[] = []
/** Milliseconds between two moves of the freighters on the map, as for the rigs. */
const FREIGHTER_TICK_MS = 250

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

export function MapPage() {
  const {
    mapSnapshot,
    mapEntities,
    activeMiningOperations,
    mapError,
    isMapLoading,
    playerAnchor,
    uiNowMs,
    selectedElementRef,
    setSelectedElementRef,
    clearSelectedElement,
    refreshMapSnapshot,
  } = useStation()
  // The hubs' prices for the hub panel and the player's trips for the freighters, loaded when the
  // page opens (ADR-0014).
  const market = useMarketFeed()
  const trips = market.snapshot?.trips ?? NO_TRIPS

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const imageCacheRef = useRef<Map<string, HTMLImageElement>>(new Map())
  const dragStartRef = useRef({ x: 0, y: 0, offsetX: 0, offsetY: 0 })
  const didDragRef = useRef(false)
  const dragThresholdRef = useRef(DRAG_THRESHOLD_MOUSE_PX)
  const suppressNextSelectionRef = useRef(false)

  // Centre on the player station, framing its scan area, once the canvas size, the player
  // position and the map snapshot are known.
  const {
    containerRef,
    canvasSize,
    view: { scale, offset },
    setView,
  } = useCanvasCamera({
    scene: mapSnapshot.worldBounds,
    getInitialView: (size) =>
      playerAnchor && !isMapLoading
        ? initialMapView(size, playerAnchor, mapSnapshot.scanArea?.rangeUnits ?? null)
        : null,
    clampOffset: clampToWorld,
  })
  const [isDragging, setIsDragging] = useState(false)
  const [hoveredElementRef, setHoveredElementRef] = useState<MapElementRef | null>(null)
  const [hoverPosition, setHoverPosition] = useState<{ x: number; y: number } | null>(null)
  const [imageVersion, setImageVersion] = useState(0)

  // The cycler moves on a timer of its own, computed in the browser from its week's path with no
  // request (`placeCycler`), and is drawn and selected like any other element.
  const cyclerNowMs = useNowMs(mapSnapshot.cycler !== null, CYCLER_TICK_MS)
  const placedCycler = useMemo(
    () => (mapSnapshot.cycler === null ? null : placeCycler(mapSnapshot.cycler, cyclerNowMs)),
    [mapSnapshot.cycler, cyclerNowMs],
  )
  const elements = useMemo(
    () => withPlacedCycler(mapEntities, placedCycler),
    [mapEntities, placedCycler],
  )
  const selectedElement = useMemo<MapElement | null>(
    () => findMapElement(elements, selectedElementRef),
    [elements, selectedElementRef],
  )
  const listItems = useMemo(() => mapElementListItems(elements), [elements])
  const hoveredElement = useMemo<MapElement | null>(
    () => findMapElement(elements, hoveredElementRef),
    [elements, hoveredElementRef],
  )

  // When the cycler's week ends, it leaves the map: load the map again for the next week's. The
  // effect runs again for each cycler loaded. One whose week is already over here (this clock is
  // ahead of the API's) and a load that failed are tried again a little later.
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
  // The freighters move on a timer of their own while a trip is not completed.
  const freighterNowMs = useNowMs(hasActiveFreighterTrip(trips), FREIGHTER_TICK_MS)

  const asteroidById = useMemo(
    () =>
      new Map(
        mapSnapshot.asteroids.map((asteroid) => [asteroid.id, { x: asteroid.x, y: asteroid.y }]),
      ),
    [mapSnapshot.asteroids],
  )

  useEffect(() => {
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
    drawScanArea(context, camera, mapSnapshot.scanArea)
    drawScanRangeMarkers(context, camera, mapSnapshot.asteroids)
    if (placedCycler !== null) {
      drawCyclerPath(context, camera, placedCycler)
    }

    for (const entity of elements) {
      drawEntity(
        context,
        entity,
        withMapEntityRenderer,
        camera,
        imageCacheRef.current,
        () => {
          setImageVersion((previous) => previous + 1)
        },
        selectedElementRef,
        hoveredElementRef,
      )
    }

    drawMiningOperationOverlays(context, camera, {
      playerStation: playerAnchor,
      operations: activeMiningOperations,
      asteroidById,
      nowMs: uiNowMs,
    })

    drawFreighterTripOverlays(context, camera, {
      playerStation: playerAnchor,
      trips,
      hubById,
      nowMs: freighterNowMs,
    })
  }, [
    activeMiningOperations,
    asteroidById,
    canvasSize,
    elements,
    freighterNowMs,
    hubById,
    hoveredElementRef,
    imageVersion,
    mapSnapshot.asteroids,
    mapSnapshot.scanArea,
    mapSnapshot.worldBounds,
    offset,
    placedCycler,
    playerAnchor,
    scale,
    selectedElementRef,
    trips,
    uiNowMs,
  ])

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

  function findNearestHit(worldX: number, worldY: number): MapElementRef | null {
    return findNearestEntityHit(worldX, worldY, elements, scale, withMapEntityRenderer)
  }

  function handlePointerDown(event: PointerEvent<HTMLCanvasElement>) {
    dragThresholdRef.current =
      event.pointerType === 'touch' ? DRAG_THRESHOLD_TOUCH_PX : DRAG_THRESHOLD_MOUSE_PX
    dragStartRef.current = {
      x: event.clientX,
      y: event.clientY,
      offsetX: offset.x,
      offsetY: offset.y,
    }
    didDragRef.current = false
    setIsDragging(true)
  }

  function handlePointerMove(event: PointerEvent<HTMLCanvasElement>) {
    const world = toWorldCoordinates(event.clientX, event.clientY)
    if (world) {
      setHoverPosition({ x: world.screenX, y: world.screenY })
      setHoveredElementRef(findNearestHit(world.x, world.y))
    }

    if (!isDragging || !canvasSize) {
      return
    }

    const deltaX = event.clientX - dragStartRef.current.x
    const deltaY = event.clientY - dragStartRef.current.y
    if (!didDragRef.current && Math.hypot(deltaX, deltaY) > dragThresholdRef.current) {
      didDragRef.current = true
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
    const world = toWorldCoordinates(event.clientX, event.clientY)
    const didDrag = didDragRef.current
    setIsDragging(false)
    didDragRef.current = false

    if (suppressNextSelectionRef.current) {
      suppressNextSelectionRef.current = false
      return
    }

    if (!world || didDrag) {
      return
    }

    const hit = findNearestHit(world.x, world.y)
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

    const pointer = toWorldCoordinates(event.clientX, event.clientY)
    // Zoom around the pointer: the world point under it stays under it. Without a pointer
    // position, around the world origin, so the offset stays as it is.
    const anchor = pointer ? { x: pointer.screenX, y: pointer.screenY } : offset
    setView(zoomMapViewAt({ scale, offset }, anchor, event.deltaY))
  }

  useCanvasWheel(canvasRef, canvasSize !== null, handleWheel)

  const tooltipStyle =
    canvasSize && hoverPosition
      ? {
          left: Math.min(Math.max(10, hoverPosition.x + 12), Math.max(10, canvasSize.width - 230)),
          top: Math.min(Math.max(10, hoverPosition.y + 12), Math.max(10, canvasSize.height - 72)),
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
      iconSize: renderer.getIconSize(data),
    }))
    ambientFocus.push({
      x: coordinates.x * scale + offset.x,
      y: coordinates.y * scale + offset.y,
      radius: iconSize / 2,
      selected,
    })
  }

  const selectedLabel = selectedElement
    ? withMapEntityRenderer(selectedElement, (renderer, data) => renderer.getLabel(data))
    : null

  return (
    <section aria-label="Map page canvas" className={canvasPageClassName}>
      <div ref={containerRef} className={canvasViewportClassName}>
        <div className={canvasOverlayClassName}>
          <span className="rounded-full border border-slate-300/12 bg-slate-950/70 px-2.5 py-1 backdrop-blur-md text-xs text-slate-200">
            Entities: {elements.length}
          </span>
          <span className="rounded-full border border-slate-300/12 bg-slate-950/70 px-2.5 py-1 backdrop-blur-md text-xs text-slate-200">
            Zoom: {(scale * 100).toFixed(0)}%
          </span>
          {isMapLoading ? (
            <span
              role="status"
              className="rounded-full border border-slate-300/12 bg-slate-950/70 px-2.5 py-1 backdrop-blur-md text-xs text-slate-200"
            >
              Loading map...
            </span>
          ) : null}
          {mapError ? (
            <span
              role="alert"
              className="rounded-md bg-rose-900/70 px-2 py-1 text-xs text-rose-100"
            >
              Map unavailable.
            </span>
          ) : null}
          {selectedLabel ? (
            <span className="rounded-full border border-slate-300/12 bg-slate-950/70 px-2.5 py-1 backdrop-blur-md text-xs text-slate-200">
              Selected: {selectedLabel}
            </span>
          ) : null}
          <CanvasElementList
            title="Map elements"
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

        {hoveredElement && hoverPosition && !selectedElementRef ? (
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
            className={`relative block h-full w-full touch-none ${hoveredElement ? 'cursor-pointer' : isDragging ? 'cursor-grabbing' : 'cursor-grab'}`}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerLeave={() => {
              setHoveredElementRef(null)
              setHoverPosition(null)
            }}
            onPointerCancel={() => {
              setIsDragging(false)
              didDragRef.current = false
            }}
          />
        ) : (
          <div className="h-full w-full" />
        )}

        {/* After the main canvas in the document, so queries find that one first; it paints
            under it all the same (`-z-10`). */}
        {canvasSize ? (
          <MapAmbientCanvas
            frame={{
              width: canvasSize.width,
              height: canvasSize.height,
              camera: { scale, offsetX: offset.x, offsetY: offset.y },
              scanArea: mapSnapshot.scanArea,
              focus: ambientFocus,
            }}
          />
        ) : null}

        <AbstractPanel
          selectedElement={selectedElement}
          onClose={clearSelectedElement}
          onBackdropPointerDown={() => {
            suppressNextSelectionRef.current = true
          }}
          market={market}
        />
      </div>
    </section>
  )
}
