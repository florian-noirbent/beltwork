import { useState } from 'react'
import { AnimatedLayer } from '../../components/canvas/AnimatedLayer'
import { sharedImages } from '../render/loadImage'
import { drawStationFxFrame, type StationFxFrame } from './render/stationFx'
import { createStationSky, drawStationSpace } from './render/stationSpace'
import { berthVisits, type StationTraffic } from './stationShips'

type LayerSize = { width: number; height: number }

/** Under the scene's canvas. */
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

/** Over the scene's canvas. */
export function StationFxLayer({ width, height, frame, traffic }: StationFxLayerProps) {
  return (
    <AnimatedLayer
      width={width}
      height={height}
      camera={frame.camera}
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
          sharedImages,
        )
      }}
    />
  )
}
