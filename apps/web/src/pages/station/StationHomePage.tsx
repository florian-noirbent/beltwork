import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { MOUSE_SLIP_PX, pointerSlipPx } from '../../features/input/pointerSlip'
import { STATION_BUILDING_PARAM } from '../../features/station/stationLinks'
import { useStation } from '../../features/station/useStation'
import { useNowMs } from '../../hooks/useNowMs'
import { useRedraw } from '../../hooks/useRedraw'
import { CanvasElementList } from '../../components/CanvasElementList'
import { withStationEntityRenderer } from './panels/entityRenderers'
import { CONTROL_TOWER_KEY, controlTowerLabel, stationSlotListItems } from './stationSlotList'
import { ControlTowerPanel } from './panels/ControlTowerPanel'
import { StationPanel } from './panels/StationPanel'
import { findRunningConstructionJob } from './panels/construction/constructionOrder'
import { canvasPixelRatio } from '../../components/canvas/canvasPixelRatio'
import { activeTripCount } from '../../features/market/tripEstimate'
import { useHelp } from '../../features/help/useHelp'
import { useStationTrips } from '../../features/market/useStationTrips'
import {
  clampCameraOffset,
  drawStationScene,
  findDropSlotAt,
  findStationSlotAt,
  type StationSceneFrame,
} from './render/stationScene'
import { isOnControlTower } from './render/controlTower'
import {
  getCoverScale,
  getFitScale,
  getFittingView,
  stationImageSize,
  type StationImageSize,
} from './slotLayout'
import { sharedImages } from '../render/loadImage'
import { useCanvasCamera, type CameraOffset, type CanvasSize } from '../render/useCanvasCamera'
import { keepTapOnCanvas } from '../render/keepTapOnCanvas'
import { useCanvasWheel } from '../render/useCanvasWheel'
import {
  canvasOverlayClassName,
  canvasPageClassName,
  canvasViewportClassName,
} from '../../components/styles'
import { SceneAlertGlow } from '../../components/station/SceneAlertGlow'
import { prefersReducedMotion } from '../../features/effects/motionPreference'
import { createBuildingMotion } from './render/buildingMotion'
import { useSceneMoments } from './useSceneMoments'
import { StationCourseNote } from './StationCourseNote'
import { StationFxLayer, StationSpaceLayer } from './StationLayers'
import { freeFreighterCount, waitingRigCount } from './stationShips'
import { SwapModeOverlay } from './SwapModeOverlay'
import { useBuildingSwap, type PendingMove } from './useBuildingSwap'
import { useStationPanelContext } from './panels/useStationPanelContext'
import { findSlotOfBuildingType, useStationEntities } from './useStationEntities'
import { WaitingShipNote } from './WaitingShipNote'
import { GuideSpot } from '../../components/station/GuideSpot'
import { useNextGoal } from '../../features/objectives/useStationGuide'
import { useCatalog } from '../../features/catalog/useCatalog'

/** Against the scale that fits the whole station in the canvas. */
const MIN_SCALE_FACTOR = 0.8
/** Against the scale at which the station covers the canvas. */
const MAX_SCALE_FACTOR = 2.1
const CONSTRUCTION_PROGRESS_TICK_MS = 250
const FREIGHTER_RETURN_TICK_MS = 1000
/** The ring of the guide lies inside the diamond of the pad. */
const GUIDE_SPOT_SHARE = 0.72

function clampToStationImage(
  offset: CameraOffset,
  scale: number,
  canvasSize: CanvasSize,
  imageSize: StationImageSize,
): CameraOffset {
  return clampCameraOffset(
    offset.x,
    offset.y,
    scale,
    canvasSize.width,
    canvasSize.height,
    imageSize,
  )
}

export function StationHomePage() {
  const {
    buildings,
    miningRigCapacity,
    activeMiningOperations,
    freighterCapacity,
    stationStatus,
    inventoryError,
  } = useStation()
  const help = useHelp()
  const isHelpReady = (help.state?.options.length ?? 0) > 0
  const trips = useStationTrips()
  const freighterTraffic = {
    trips: trips ?? [],
    freighterCapacity: trips === null ? 0 : freighterCapacity,
  }
  const nowMs = useNowMs(activeTripCount(freighterTraffic.trips) > 0, FREIGHTER_RETURN_TICK_MS)

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const dragStartRef = useRef({ x: 0, y: 0, offsetX: 0, offsetY: 0 })
  const didDragRef = useRef(false)
  const dragThresholdRef = useRef(MOUSE_SLIP_PX)
  /** What a click selects, wherever a trembling hand ends it. Null while no press began here. */
  const pressedAtRef = useRef<{ x: number; y: number } | null>(null)
  /** In swap mode, the building under the pointer that went down first. */
  const draggedRef = useRef<{ buildingId: string; pointerId: number } | null>(null)

  const {
    containerRef,
    canvasSize,
    view: { scale, offset },
    setView,
  } = useCanvasCamera({
    scene: stationImageSize,
    getInitialView: getFittingView,
    clampOffset: clampToStationImage,
  })
  const { revision: imageVersion, redraw } = useRedraw()
  const [isDragging, setIsDragging] = useState(false)
  const [chosenSlotIndex, setChosenSlotIndex] = useState<number | null>(null)
  const [hoveredSlotIndex, setHoveredSlotIndex] = useState<number | null>(null)
  const [isTowerSelected, setIsTowerSelected] = useState(false)
  const [isTowerHovered, setIsTowerHovered] = useState(false)
  const [hoverPosition, setHoverPosition] = useState<{ x: number; y: number } | null>(null)
  // Bumped while a building is constructing or upgrading, so the canvas redraws its progress bar.
  const [constructionProgressFrame, setConstructionProgressFrame] = useState(0)

  const hasRunningConstructionJob = useMemo(
    () => findRunningConstructionJob(buildings) !== undefined,
    [buildings],
  )

  const [pendingMove, setPendingMove] = useState<PendingMove | null>(null)
  const stationEntities = useStationEntities(pendingMove)

  // A link to the page may name a building type (`stationBuildingPath`): its slot is selected, or
  // the first empty one while the station has no such building. The next selection drops the link.
  const [searchParams, setSearchParams] = useSearchParams()
  const linkedType = stationStatus === null ? null : searchParams.get(STATION_BUILDING_PARAM)
  const linked = linkedType === null ? null : findSlotOfBuildingType(stationEntities, linkedType)
  const selectedSlotIndex = linked?.entity?.slot.slotIndex ?? chosenSlotIndex
  const missingBuildingType = linked?.isMissing ? linkedType : null

  function setSelectedSlotIndex(slotIndex: number | null) {
    setChosenSlotIndex(slotIndex)
    setIsTowerSelected(false)
    if (searchParams.has(STATION_BUILDING_PARAM)) {
      setSearchParams({}, { replace: true })
    }
  }

  function selectTower() {
    setSelectedSlotIndex(null)
    setIsTowerSelected(true)
  }

  const { panelContext, clearActionError, moveBuilding } = useStationPanelContext({
    onBuilt: setSelectedSlotIndex,
  })
  const { actionError } = panelContext

  const swap = useBuildingSwap({
    entities: stationEntities,
    // The building stands in its new slot at once, and goes back if the move is refused.
    moveBuilding: async (buildingId, slotIndex) => {
      setPendingMove({ buildingId, slotIndex })
      await moveBuilding(buildingId, slotIndex)
      setPendingMove(null)
    },
    onEscape: () => {
      draggedRef.current = null
      setIsDragging(false)
    },
  })
  const { heldAt } = swap
  // A link to a building opens its panel, and the mode waits until it is closed.
  const isSwapOn = swap.isOn && linkedType === null
  const heldSlotIndex = swap.heldEntity?.slot.slotIndex ?? null

  function handleToggleSwap() {
    setSelectedSlotIndex(null)
    clearActionError()
    swap.toggle()
  }

  // Where the next goal is reached: the building it names, or the slot to build it in.
  const catalog = useCatalog()
  const goal = useNextGoal()
  const guidedType =
    goal?.building_id ??
    (goal?.blueprint_id == null ? undefined : catalog.blueprints.get(goal.blueprint_id)?.buildingId)
  const guidedSlot =
    guidedType === undefined
      ? null
      : (findSlotOfBuildingType(stationEntities, guidedType).entity?.slot ?? null)

  const selectedEntity = useMemo(() => {
    if (selectedSlotIndex === null) {
      return null
    }
    return stationEntities.find((entity) => entity.slot.slotIndex === selectedSlotIndex) ?? null
  }, [selectedSlotIndex, stationEntities])

  const hoveredEntity = useMemo(() => {
    if (hoveredSlotIndex === null) {
      return null
    }
    return stationEntities.find((entity) => entity.slot.slotIndex === hoveredSlotIndex) ?? null
  }, [hoveredSlotIndex, stationEntities])

  const listItems = useMemo(
    () => stationSlotListItems(stationEntities, isSwapOn ? null : { isHelpReady }),
    [stationEntities, isSwapOn, isHelpReady],
  )

  const selectedLabel = selectedEntity
    ? withStationEntityRenderer(selectedEntity, (renderer, data) => renderer.getLabel(data))
    : isTowerSelected
      ? t`Control tower`
      : null

  const minimumScale = useMemo(() => {
    if (!canvasSize) {
      return 0.5
    }
    return getFitScale(canvasSize, stationImageSize) * MIN_SCALE_FACTOR
  }, [canvasSize])

  const maximumScale = useMemo(() => {
    if (!canvasSize) {
      return 2
    }
    return getCoverScale(canvasSize, stationImageSize) * MAX_SCALE_FACTOR
  }, [canvasSize])

  useEffect(() => {
    if (!hasRunningConstructionJob) {
      return
    }

    const timer = setInterval(() => {
      setConstructionProgressFrame((frame) => frame + 1)
    }, CONSTRUCTION_PROGRESS_TICK_MS)

    return () => {
      clearInterval(timer)
    }
  }, [hasRunningConstructionJob])

  const [motion] = useState(() => createBuildingMotion(prefersReducedMotion))
  const moments = useSceneMoments({
    containerRef,
    camera: { scale, offsetX: offset.x, offsetY: offset.y },
    motion,
    trips: freighterTraffic.trips,
  })
  const { heldEntity } = swap
  const isTowerPointedAt = isTowerHovered && !isSwapOn
  const towerLight: StationSceneFrame['towerLight'] = isTowerSelected
    ? 'selected'
    : isTowerPointedAt
      ? 'hovered'
      : null
  useLayoutEffect(() => {
    motion.place(stationEntities, { entity: heldEntity, at: heldAt })
  }, [motion, stationEntities, heldEntity, heldAt])

  // Before the paint, like the layers over and under this canvas: they show the same camera.
  useLayoutEffect(() => {
    if (!canvasSize) {
      return
    }

    const canvas = canvasRef.current
    if (!canvas) {
      return
    }

    const pixelRatio = canvasPixelRatio()
    canvas.width = Math.round(canvasSize.width * pixelRatio)
    canvas.height = Math.round(canvasSize.height * pixelRatio)
    const context = canvas.getContext('2d')
    if (!context) {
      return
    }
    if (pixelRatio !== 1) {
      context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0)
    }

    const targetSlotIndex =
      heldAt === null ? hoveredSlotIndex : findDropSlotAt(heldAt.x, heldAt.y, stationEntities)
    const raisedSlotIndex = heldSlotIndex ?? hoveredSlotIndex
    let animationFrame = 0
    const draw = () => {
      motion.advance(raisedSlotIndex, performance.now())
      drawStationScene(context, { ...frame, nowMs: Date.now() }, images)
      if (motion.isMoving()) {
        animationFrame = requestAnimationFrame(draw)
      }
    }
    const images = { cache: sharedImages, onImageReady: redraw }
    const frame = {
      width: canvasSize.width,
      height: canvasSize.height,
      camera: { scale, offsetX: offset.x, offsetY: offset.y },
      entities: stationEntities,
      selectedSlotIndex,
      hoveredSlotIndex: heldAt === null ? hoveredSlotIndex : null,
      towerLight,
      swap: isSwapOn
        ? {
            heldSlotIndex,
            heldAt,
            targetSlotIndex: heldSlotIndex === null ? null : targetSlotIndex,
          }
        : null,
      motion,
    }
    draw()
    return () => cancelAnimationFrame(animationFrame)
  }, [
    motion,
    canvasSize,
    heldAt,
    heldSlotIndex,
    hoveredSlotIndex,
    imageVersion,
    isSwapOn,
    offset.x,
    offset.y,
    scale,
    selectedSlotIndex,
    stationEntities,
    towerLight,
    constructionProgressFrame,
    redraw,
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

  /** A second finger does not disturb the one that drags a building. */
  function isOtherPointer(event: PointerEvent<HTMLCanvasElement>): boolean {
    return draggedRef.current !== null && draggedRef.current.pointerId !== event.pointerId
  }

  function handlePointerDown(event: PointerEvent<HTMLCanvasElement>) {
    if (isOtherPointer(event)) {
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
    setIsDragging(true)
    const world = toWorldCoordinates(event.clientX, event.clientY)
    pressedAtRef.current = world
    // So a release outside the canvas still ends the press.
    event.currentTarget.setPointerCapture(event.pointerId)
    const buildingId =
      isSwapOn && pendingMove === null && world !== null
        ? swap.buildingIdAt(findStationSlotAt(world.x, world.y, stationEntities))
        : null
    draggedRef.current = buildingId === null ? null : { buildingId, pointerId: event.pointerId }
  }

  function handlePointerMove(event: PointerEvent<HTMLCanvasElement>) {
    if (isOtherPointer(event)) {
      return
    }
    const world = toWorldCoordinates(event.clientX, event.clientY)
    if (world) {
      setHoverPosition({ x: world.screenX, y: world.screenY })
      const slotIndex = findStationSlotAt(world.x, world.y, stationEntities)
      setHoveredSlotIndex(slotIndex)
      setIsTowerHovered(slotIndex === null && isOnControlTower(world.x, world.y, scale))
    }

    if (!isDragging || !canvasSize) {
      return
    }

    const deltaX = event.clientX - dragStartRef.current.x
    const deltaY = event.clientY - dragStartRef.current.y
    if (!didDragRef.current && Math.hypot(deltaX, deltaY) > dragThresholdRef.current) {
      didDragRef.current = true
    }

    if (draggedRef.current !== null) {
      if (didDragRef.current && world) {
        swap.drag(draggedRef.current.buildingId, { x: world.x, y: world.y })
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
    if (isOtherPointer(event)) {
      return
    }
    const pressedAt = pressedAtRef.current
    const didDrag = didDragRef.current
    const dragged = draggedRef.current
    setIsDragging(false)
    didDragRef.current = false
    draggedRef.current = null
    pressedAtRef.current = null

    if (dragged !== null && didDrag) {
      const world = toWorldCoordinates(event.clientX, event.clientY)
      clearActionError()
      swap.place(dragged.buildingId, world && findDropSlotAt(world.x, world.y, stationEntities))
      return
    }

    if (!pressedAt || didDrag) {
      return
    }

    const hit = findStationSlotAt(pressedAt.x, pressedAt.y, stationEntities)
    if (isSwapOn) {
      handleChooseSwapSlot(hit)
      return
    }
    if (hit === null && isOnControlTower(pressedAt.x, pressedAt.y, scale)) {
      selectTower()
    } else {
      setSelectedSlotIndex(hit)
    }
    clearActionError()
  }

  /** One move at a time: the next one waits for the answer of the API. */
  function handleChooseSwapSlot(slotIndex: number | null) {
    if (pendingMove === null) {
      clearActionError()
      swap.choose(slotIndex)
    }
  }

  function handleWheel(event: WheelEvent) {
    if (!canvasSize) {
      return
    }

    const pointer = toWorldCoordinates(event.clientX, event.clientY)
    const nextScale = Math.min(
      maximumScale,
      Math.max(minimumScale, scale * (event.deltaY > 0 ? 0.9 : 1.1)),
    )

    if (!pointer) {
      setView({ scale: nextScale, offset })
      return
    }

    // The world point under the pointer stays under it.
    setView({
      scale: nextScale,
      offset: {
        x: pointer.screenX - pointer.x * nextScale,
        y: pointer.screenY - pointer.y * nextScale,
      },
    })
  }

  useCanvasWheel(canvasRef, canvasSize !== null, handleWheel)

  const markedSlotIndex = isSwapOn ? heldSlotIndex : selectedSlotIndex
  const selectedKey = isTowerSelected
    ? CONTROL_TOWER_KEY
    : markedSlotIndex === null
      ? null
      : String(markedSlotIndex)

  function handleListSelect(key: string) {
    if (key === CONTROL_TOWER_KEY) {
      selectTower()
    } else if (isSwapOn) {
      handleChooseSwapSlot(Number(key))
    } else {
      setSelectedSlotIndex(Number(key))
    }
  }

  const tooltipStyle =
    canvasSize && hoverPosition
      ? {
          left: Math.min(Math.max(10, hoverPosition.x + 12), Math.max(10, canvasSize.width - 230)),
          top: Math.min(Math.max(10, hoverPosition.y + 12), Math.max(10, canvasSize.height - 86)),
        }
      : undefined

  return (
    <section aria-label={t`Station page canvas`} className={canvasPageClassName}>
      <div ref={containerRef} className={canvasViewportClassName}>
        <div className={`${canvasOverlayClassName} max-w-[calc(100%-5rem)]`}>
          <StationCourseNote />
          {selectedLabel ? (
            <span className="rounded-full border border-slate-300/12 bg-slate-950/70 px-2.5 py-1 backdrop-blur-md text-xs text-slate-200">
              <Trans>Selected: {selectedLabel}</Trans>
            </span>
          ) : null}
          {/* The keyboard's way to the slots: out of sight until the focus is in it. */}
          <div className="sr-only focus-within:not-sr-only">
            <CanvasElementList
              title={t`Station slots`}
              items={listItems}
              selectedKey={selectedKey}
              onSelect={handleListSelect}
            />
          </div>
          {inventoryError ? (
            <span
              role="alert"
              className="animate-notice-in rounded-md bg-rose-900/70 px-2 py-1 text-xs text-rose-100"
            >
              <Trans>Station unavailable.</Trans>
            </span>
          ) : null}
          {actionError ? (
            <span
              role="alert"
              className="animate-notice-in rounded-md bg-rose-900/70 px-2 py-1 text-xs text-rose-100"
            >
              {actionError}
            </span>
          ) : null}
        </div>

        {hoveredEntity && hoverPosition && selectedSlotIndex === null && !isSwapOn ? (
          <div
            className="bw-glass pointer-events-none absolute z-20 animate-fade-in rounded-xl px-3 py-2 text-xs text-slate-100"
            style={tooltipStyle}
          >
            {withStationEntityRenderer(hoveredEntity, (renderer, data) =>
              renderer.getTooltip(data),
            )}
          </div>
        ) : null}

        {isTowerPointedAt && hoverPosition && selectedKey === null ? (
          <div
            className="bw-glass pointer-events-none absolute z-20 animate-fade-in rounded-xl px-3 py-2 text-xs text-slate-100"
            style={tooltipStyle}
          >
            {controlTowerLabel(isHelpReady)}
          </div>
        ) : null}

        {canvasSize ? (
          <canvas
            ref={canvasRef}
            // The tests wait for the view to fit before they click a slot.
            data-zoom-percent={(scale * 100).toFixed(0)}
            className={`block h-full w-full touch-none ${(hoveredSlotIndex !== null && !isSwapOn) || isTowerPointedAt ? 'cursor-pointer' : isDragging ? 'cursor-grabbing' : 'cursor-grab'}`}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onTouchEnd={keepTapOnCanvas}
            onPointerLeave={() => {
              setHoveredSlotIndex(null)
              setIsTowerHovered(false)
              setHoverPosition(null)
            }}
            onPointerCancel={(event) => {
              if (isOtherPointer(event)) {
                return
              }
              setIsDragging(false)
              pressedAtRef.current = null
              didDragRef.current = false
              draggedRef.current = null
              swap.release()
            }}
          />
        ) : (
          <div className="h-full w-full" />
        )}

        {canvasSize ? (
          <StationSpaceLayer width={canvasSize.width} height={canvasSize.height} />
        ) : null}

        {canvasSize ? (
          <StationFxLayer
            width={canvasSize.width}
            height={canvasSize.height}
            frame={{
              camera: { scale, offsetX: offset.x, offsetY: offset.y },
              // A dragged building has left its pad, and its lamp with it.
              entities:
                heldAt === null
                  ? stationEntities
                  : stationEntities.filter((entity) => entity !== swap.heldEntity),
              moments,
              isHelpReady,
              motion,
              hoveredSlotIndex: isSwapOn ? null : hoveredSlotIndex,
              selectedSlotIndex,
            }}
            traffic={{
              miningOperations: activeMiningOperations,
              miningRigCapacity,
              ...freighterTraffic,
            }}
          />
        ) : null}

        {canvasSize && guidedSlot && guidedSlot.slotIndex !== selectedSlotIndex && !isSwapOn ? (
          <GuideSpot
            x={guidedSlot.x * scale + offset.x}
            y={guidedSlot.y * scale + offset.y}
            width={guidedSlot.width * scale * GUIDE_SPOT_SHARE}
            height={guidedSlot.height * scale * GUIDE_SPOT_SHARE}
          />
        ) : null}

        {canvasSize && stationStatus !== null ? (
          <>
            <WaitingShipNote
              ship="rig"
              count={waitingRigCount({
                miningOperations: activeMiningOperations,
                miningRigCapacity,
              })}
              camera={{ scale, offsetX: offset.x, offsetY: offset.y }}
            />
            <WaitingShipNote
              ship="freighter"
              count={freeFreighterCount(freighterTraffic, nowMs)}
              camera={{ scale, offsetX: offset.x, offsetY: offset.y }}
            />
          </>
        ) : null}

        {stationStatus === null ? null : <SceneAlertGlow status={stationStatus} />}
        {stationStatus !== null ? (
          <SwapModeOverlay
            isOn={isSwapOn}
            heldName={
              swap.heldEntity?.kind === 'building_slot' ? swap.heldEntity.presentation.name : null
            }
            onToggle={handleToggleSwap}
          />
        ) : null}

        <ControlTowerPanel
          isOpen={isTowerSelected}
          help={help}
          onClose={() => setIsTowerSelected(false)}
        />
        <StationPanel
          selectedEntity={selectedEntity}
          onClose={() => setSelectedSlotIndex(null)}
          context={{ ...panelContext, missingBuildingType }}
        />
      </div>
    </section>
  )
}
