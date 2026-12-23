import { useState } from 'react'
import { AnimatedLayer } from '../../components/canvas/AnimatedLayer'
import { drawStationFxFrame, type StationFxFrame } from './render/stationFx'
import { createStationSky, drawStationSpace } from './render/stationSpace'
import { berthVisits, type StationTraffic } from './stationShips'

type LayerSize = { width: number; height: number }

/** Space behind the station (`render/stationSpace.ts`), under the scene's canvas. */
export function StationSpaceLayer({ width, height }: LayerSize) {
  const [sky] = useState(createStationSky)
  return (
    <AnimatedLayer
      width={width}
      height={height}
      className="-z-10"
      draw={(context, timeMs) => drawStationSpace(context, { width, height }, sky, timeMs)}
    />
  )
}

type StationFxLayerProps = LayerSize & {
  frame: Omit<StationFxFrame, 'timeMs' | 'visits'>
  traffic: StationTraffic
}

/** The ships and lights of the station (`render/stationFx.ts`), over the scene's canvas. */
export function StationFxLayer({ width, height, frame, traffic }: StationFxLayerProps) {
  const [images] = useState(() => new Map<string, HTMLImageElement>())
  return (
    <AnimatedLayer
      width={width}
      height={height}
      draw={(context, timeMs) => {
        const visits = berthVisits(traffic, Date.now())
        drawStationFxFrame(
          context,
          {
            ...frame,
            timeMs,
            // The clock stands at 0 under reduced motion: only the ships that stand still show.
            visits: timeMs === 0 ? visits.filter((visit) => visit.state === 'docked') : visits,
          },
          images,
        )
      }}
    />
  )
}
