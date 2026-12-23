import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { buildingLevelIcon } from '../../features/catalog/catalog'
import { useCatalog } from '../../features/catalog/useCatalog'
import { apiErrorCodeOf } from '../../api/errors'
import { useStation } from '../../features/station/useStation'
import { CanvasElementList } from '../../components/CanvasElementList'
import { withStationEntityRenderer } from './panels/entityRenderers'
import { stationSlotListItems } from './stationSlotList'
import { StationPanel } from './panels/StationPanel'
import {
  constructionErrorMessage,
  isConstructionRefusal,
  type ConstructionCommand,
} from './panels/construction/constructionErrors'
import { findRunningConstructionJob } from './panels/construction/constructionOrder'
import type { StationSlotEntity } from './panels/types'
import type { ProductionOrder } from '../../types/app'
import { loadImage } from '../render/loadImage'
import {
  clampCameraOffset,
  drawStationScene,
  findNearestStationSlotHit,
} from './render/stationScene'
import {
  getCoverScale,
  getCoveringView,
  stationImageSize,
  stationSlotLayout,
  type StationImageSize,
} from './slotLayout'
import { useCanvasCamera, type CameraOffset, type CanvasSize } from '../render/useCanvasCamera'
import { useCanvasWheel } from '../render/useCanvasWheel'
import { canvasOverlayClassName, canvasPageClassName, canvasViewportClassName } from '../styles'
import { StationFxCanvas } from './StationFxCanvas'

const DRAG_THRESHOLD_MOUSE_PX = 4
const DRAG_THRESHOLD_TOUCH_PX = 12
const MIN_SCALE_FACTOR = 0.7
const MAX_SCALE_FACTOR = 3
const STATION_BACKGROUND_PATH = '/img/page/station_map.webp'
const CONSTRUCTION_PROGRESS_TICK_MS = 250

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
  const navigate = useNavigate()
  const {
    inventory,
    buildings,
    buildableBuildings,
    miningRigCapacity,
    activeMiningOperations,
    stationStatus,
    uiNowMs,
    buildBuildingInSlot,
    upgradeBuildingById,
    cancelConstructionById,
    discardInventoryGoods,
    startProductionInBuilding,
    stopProductionInBuilding,
    recallMiningOperationById,
    refreshStationSnapshot,
    inventoryError,
    isStationActionPending,
  } = useStation()
  const catalog = useCatalog()

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const imageCacheRef = useRef<Map<string, HTMLImageElement>>(new Map())
  const dragStartRef = useRef({ x: 0, y: 0, offsetX: 0, offsetY: 0 })
  const didDragRef = useRef(false)
  const dragThresholdRef = useRef(DRAG_THRESHOLD_MOUSE_PX)
  const suppressNextSelectionRef = useRef(false)

  const {
    containerRef,
    canvasSize,
    view: { scale, offset },
    setView,
  } = useCanvasCamera({
    scene: stationImageSize,
    getInitialView: getCoveringView,
    clampOffset: clampToStationImage,
  })
  const [imageVersion, setImageVersion] = useState(0)
  const [isDragging, setIsDragging] = useState(false)
  const [selectedSlotIndex, setSelectedSlotIndex] = useState<number | null>(null)
  const [hoveredSlotIndex, setHoveredSlotIndex] = useState<number | null>(null)
  const [hoverPosition, setHoverPosition] = useState<{ x: number; y: number } | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  // Bumped while a building is constructing or upgrading, so the canvas redraws its progress bar.
  const [constructionProgressFrame, setConstructionProgressFrame] = useState(0)

  const hasRunningConstructionJob = useMemo(
    () => findRunningConstructionJob(buildings) !== undefined,
    [buildings],
  )

  const stationEntities = useMemo<StationSlotEntity[]>(() => {
    const buildingBySlotIndex = new Map(buildings.map((building) => [building.slotIndex, building]))
    return stationSlotLayout.map((slot) => {
      const building = buildingBySlotIndex.get(slot.slotIndex)
      if (!building) {
        return {
          kind: 'empty_slot',
          slot,
        }
      }

      return {
        kind: 'building_slot',
        slot,
        building,
        presentation: {
          name: catalog.buildings.name(building.type),
          ...buildingLevelIcon(catalog, building.type, building.level),
        },
      }
    })
  }, [buildings, catalog])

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

  const listItems = useMemo(() => stationSlotListItems(stationEntities), [stationEntities])

  const selectedLabel = selectedEntity
    ? withStationEntityRenderer(selectedEntity, (renderer, data) => renderer.getLabel(data))
    : null

  const minimumScale = useMemo(() => {
    if (!canvasSize) {
      return 0.5
    }
    return getCoverScale(canvasSize, stationImageSize) * MIN_SCALE_FACTOR
  }, [canvasSize])

  const maximumScale = useMemo(() => minimumScale * MAX_SCALE_FACTOR, [minimumScale])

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

    const background = loadImage(STATION_BACKGROUND_PATH, imageCacheRef.current, () => {
      setImageVersion((previous) => previous + 1)
    })

    if (!background.complete || background.naturalWidth <= 0) {
      context.clearRect(0, 0, canvasSize.width, canvasSize.height)
      context.fillStyle = '#030712'
      context.fillRect(0, 0, canvasSize.width, canvasSize.height)
      return
    }

    drawStationScene(
      context,
      canvasSize.width,
      canvasSize.height,
      {
        scale,
        offsetX: offset.x,
        offsetY: offset.y,
      },
      background,
      stationEntities,
      selectedSlotIndex,
      hoveredSlotIndex,
      imageCacheRef.current,
      () => {
        setImageVersion((previous) => previous + 1)
      },
      Date.now(),
    )
  }, [
    canvasSize,
    hoveredSlotIndex,
    imageVersion,
    offset.x,
    offset.y,
    scale,
    selectedSlotIndex,
    stationEntities,
    constructionProgressFrame,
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

  function findNearestHit(worldX: number, worldY: number) {
    return findNearestStationSlotHit(worldX, worldY, stationEntities, scale)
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
      setHoveredSlotIndex(findNearestHit(world.x, world.y))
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
    setSelectedSlotIndex(hit)
    setActionError(null)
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

    // Zoom around the pointer: the world point under it stays under it.
    setView({
      scale: nextScale,
      offset: {
        x: pointer.screenX - pointer.x * nextScale,
        y: pointer.screenY - pointer.y * nextScale,
      },
    })
  }

  useCanvasWheel(canvasRef, canvasSize !== null, handleWheel)

  /**
   * Shows why a build, an upgrade or a cancel failed. A refusal carries only its code, so the
   * station snapshot is reloaded for the panel to show the current cost, prerequisites, queue and
   * slots.
   */
  async function reportConstructionFailure(command: ConstructionCommand, error: unknown) {
    setActionError(constructionErrorMessage(command, error))
    if (!isConstructionRefusal(error)) {
      return
    }

    try {
      await refreshStationSnapshot()
    } catch {
      // The message stays; the next refresh brings the snapshot up to date.
    }
  }

  async function handleBuildBuilding(slotIndex: number, buildingType: string) {
    try {
      setActionError(null)
      await buildBuildingInSlot(slotIndex, buildingType)
      setSelectedSlotIndex(slotIndex)
    } catch (error) {
      await reportConstructionFailure('build', error)
    }
  }

  async function handleUpgradeBuilding(buildingId: string) {
    try {
      setActionError(null)
      await upgradeBuildingById(buildingId)
    } catch (error) {
      await reportConstructionFailure('upgrade', error)
    }
  }

  /**
   * Cancels a running construction or upgrade. The slot stays selected: the snapshot the API
   * answers no longer holds a cancelled construction, so the panel becomes the empty slot's.
   */
  async function handleCancelConstruction(buildingId: string) {
    try {
      setActionError(null)
      await cancelConstructionById(buildingId)
    } catch (error) {
      await reportConstructionFailure('cancel', error)
    }
  }

  /**
   * Discards goods of the inventory. A refusal means the station holds none any more, so its
   * snapshot is reloaded for the storage panel to show it.
   */
  async function handleDiscardGoods(resourceKey: string, amount: number) {
    try {
      setActionError(null)
      await discardInventoryGoods(resourceKey, amount)
    } catch (error) {
      if (apiErrorCodeOf(error) !== 'insufficient_inventory') {
        setActionError('Discard failed. Please try again.')
        return
      }
      setActionError('The station no longer holds these goods.')
      try {
        await refreshStationSnapshot()
      } catch {
        // The message stays; the next refresh brings the snapshot up to date.
      }
    }
  }

  async function handleStartProduction(buildingId: string, order: ProductionOrder) {
    try {
      setActionError(null)
      await startProductionInBuilding(buildingId, order)
    } catch {
      setActionError('Production start failed. Please try again.')
    }
  }

  async function handleStopProduction(buildingId: string) {
    try {
      setActionError(null)
      await stopProductionInBuilding(buildingId)
    } catch {
      setActionError('Production stop failed. Please try again.')
    }
  }

  async function handleRecallMiningOperation(operationId: string) {
    try {
      setActionError(null)
      await recallMiningOperationById(operationId)
    } catch {
      setActionError('Recall failed. Please try again.')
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
    <section aria-label="Station page canvas" className={canvasPageClassName}>
      <div ref={containerRef} className={canvasViewportClassName}>
        <div className={canvasOverlayClassName}>
          <span className="rounded-full border border-slate-300/12 bg-slate-950/70 px-2.5 py-1 backdrop-blur-md text-xs text-slate-200">
            Slots: {stationEntities.length}
          </span>
          <span className="rounded-full border border-slate-300/12 bg-slate-950/70 px-2.5 py-1 backdrop-blur-md text-xs text-slate-200">
            Zoom: {(scale * 100).toFixed(0)}%
          </span>
          {selectedLabel ? (
            <span className="rounded-full border border-slate-300/12 bg-slate-950/70 px-2.5 py-1 backdrop-blur-md text-xs text-slate-200">
              Selected: {selectedLabel}
            </span>
          ) : null}
          <CanvasElementList
            title="Station slots"
            items={listItems}
            selectedKey={selectedSlotIndex === null ? null : String(selectedSlotIndex)}
            onSelect={(key) => setSelectedSlotIndex(Number(key))}
          />
          {inventoryError ? (
            <span
              role="alert"
              className="rounded-md bg-rose-900/70 px-2 py-1 text-xs text-rose-100"
            >
              Station unavailable.
            </span>
          ) : null}
          {actionError ? (
            <span
              role="alert"
              className="rounded-md bg-rose-900/70 px-2 py-1 text-xs text-rose-100"
            >
              {actionError}
            </span>
          ) : null}
        </div>

        {hoveredEntity && hoverPosition && selectedSlotIndex === null ? (
          <div
            className="bw-glass pointer-events-none absolute z-20 animate-fade-in rounded-xl px-3 py-2 text-xs text-slate-100"
            style={tooltipStyle}
          >
            {withStationEntityRenderer(hoveredEntity, (renderer, data) =>
              renderer.getTooltip(data),
            )}
          </div>
        ) : null}

        {canvasSize ? (
          <canvas
            ref={canvasRef}
            className={`block h-full w-full touch-none ${hoveredSlotIndex !== null ? 'cursor-pointer' : isDragging ? 'cursor-grabbing' : 'cursor-grab'}`}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerLeave={() => {
              setHoveredSlotIndex(null)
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

        {canvasSize ? (
          <StationFxCanvas
            frame={{
              width: canvasSize.width,
              height: canvasSize.height,
              camera: { scale, offsetX: offset.x, offsetY: offset.y },
              entities: stationEntities,
              hoveredSlotIndex,
              selectedSlotIndex,
            }}
          />
        ) : null}

        <StationPanel
          selectedEntity={selectedEntity}
          onClose={() => setSelectedSlotIndex(null)}
          onBackdropPointerDown={() => {
            suppressNextSelectionRef.current = true
          }}
          context={{
            inventory,
            buildings,
            buildableBuildings,
            miningRigCapacity,
            activeMiningOperations,
            stationStatus,
            uiNowMs,
            isActionPending: isStationActionPending,
            actionError,
            onBuildBuilding: handleBuildBuilding,
            onUpgradeBuilding: handleUpgradeBuilding,
            onCancelConstruction: handleCancelConstruction,
            onDiscardGoods: handleDiscardGoods,
            onStartProduction: handleStartProduction,
            onStopProduction: handleStopProduction,
            onRecallMiningOperation: handleRecallMiningOperation,
            onGoToMap: () => navigate('/map'),
          }}
        />
      </div>
    </section>
  )
}
