import { AnimatedLayer } from '../../components/canvas/AnimatedLayer'
import type { ActiveMiningOperationRow, MapCoordinates } from '../../types/app'
import type { CameraState } from './render/mapCanvas'
import { drawMapMoment, type MapMoment } from './render/mapMoments'
import { drawMiningWork } from './render/miningWork'

type MapFxLayerProps = {
  width: number
  height: number
  camera: CameraState
  playerStation: MapCoordinates | null
  operations: readonly ActiveMiningOperationRow[]
  /** Where each rig flies to (`rigTarget`). */
  targetByOperationId: ReadonlyMap<string, MapCoordinates>
  moments: Iterable<MapMoment>
}

/** Over the map's canvas: the player's rigs at work and what happens once. */
export function MapFxLayer({
  width,
  height,
  camera,
  playerStation,
  operations,
  targetByOperationId,
  moments,
}: MapFxLayerProps) {
  return (
    <AnimatedLayer
      width={width}
      height={height}
      camera={camera}
      draw={(context, timeMs) => {
        for (const { id, status } of operations) {
          const asteroid = targetByOperationId.get(id)
          if (status === 'mining' && asteroid !== undefined && playerStation !== null) {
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
