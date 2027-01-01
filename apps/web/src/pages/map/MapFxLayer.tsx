import { AnimatedLayer } from '../../components/canvas/AnimatedLayer'
import type { ActiveMiningOperationRow, MapCoordinates, MapStation } from '../../types/app'
import type { CameraState } from './render/mapCanvas'
import { entityRenderers } from './panels/entityRenderers'
import { drawHelpSignals } from './render/helpSignals'
import { drawMapMoment, isMapMomentOver, type MapMoment } from './render/mapMoments'
import { drawMiningWork } from './render/miningWork'

/** A rig and its beam reach this far from the middle of the asteroid. */
const MARGIN_PX = 60

type MapFxLayerProps = {
  width: number
  height: number
  camera: CameraState
  playerStation: MapCoordinates | null
  operations: readonly ActiveMiningOperationRow[]
  /** Where each rig flies to (`rigTarget`). */
  targetByOperationId: ReadonlyMap<string, MapCoordinates>
  moments: Iterable<MapMoment>
  /** Of the other players who wait for a help crate. */
  stationsInNeed: readonly MapStation[]
}

/** Over the map's canvas: the player's rigs at work, the calls for help and what happens once. */
export function MapFxLayer({
  width,
  height,
  camera,
  playerStation,
  operations,
  targetByOperationId,
  moments,
  stationsInNeed,
}: MapFxLayerProps) {
  const rigsAtWork = operations.flatMap(({ id, status }) => {
    const asteroid = targetByOperationId.get(id)
    return status === 'mining' && asteroid !== undefined && isInView(asteroid) ? [asteroid] : []
  })

  const callsForHelp = stationsInNeed.filter(isInView)

  function isInView({ x, y }: MapCoordinates): boolean {
    const left = x * camera.scale + camera.offsetX
    const top = y * camera.scale + camera.offsetY
    return (
      left > -MARGIN_PX && top > -MARGIN_PX && left < width + MARGIN_PX && top < height + MARGIN_PX
    )
  }

  return (
    <AnimatedLayer
      width={width}
      height={height}
      camera={camera}
      hasContent={() => {
        const nowMs = performance.now()
        return (
          rigsAtWork.length > 0 ||
          callsForHelp.length > 0 ||
          [...moments].some((moment) => !isMapMomentOver(moment, nowMs))
        )
      }}
      draw={(context, timeMs) => {
        drawHelpSignals(
          context,
          camera,
          callsForHelp,
          (station) => entityRenderers.station.getIconSize(station, camera.scale),
          timeMs,
        )
        if (playerStation !== null) {
          for (const asteroid of rigsAtWork) {
            drawMiningWork(context, camera, { station: playerStation, asteroid }, timeMs)
          }
        }
        const nowMs = performance.now()
        for (const moment of moments) {
          drawMapMoment(context, moment, camera, nowMs, timeMs === 0)
        }
      }}
    />
  )
}
