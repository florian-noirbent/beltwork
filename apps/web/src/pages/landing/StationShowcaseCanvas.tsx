import { useEffect, useMemo, useRef } from 'react'
import { useRedraw } from '../../hooks/useRedraw'
import { canvasPixelRatio } from '../../components/canvas/canvasPixelRatio'
import { sharedImages } from '../render/loadImage'
import { drawStationScene, type StationCameraState } from '../station/render/stationScene'
import { StationFxLayer, StationSpaceLayer } from '../station/StationLayers'
import { showcaseEntities, showcaseTraffic, type ShowcaseStage } from './showcaseStation'

type StationShowcaseCanvasProps = {
  width: number
  height: number
  camera: StationCameraState
  stage: ShowcaseStage
  isAnimated: boolean
}

/**
 * An example station, drawn by the same renderers as the station page
 * (`station/StationHomePage.tsx`), without the interaction.
 */
export function StationShowcaseCanvas({
  width,
  height,
  camera,
  stage,
  isAnimated,
}: StationShowcaseCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const { revision: imageVersion, redraw } = useRedraw()
  const entities = useMemo(() => showcaseEntities(stage), [stage])
  const traffic = useMemo(() => showcaseTraffic(stage), [stage])

  useEffect(() => {
    const canvas = canvasRef.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context) {
      return
    }
    const pixelRatio = canvasPixelRatio()
    canvas.width = Math.round(width * pixelRatio)
    canvas.height = Math.round(height * pixelRatio)
    if (pixelRatio !== 1) {
      context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0)
    }
    drawStationScene(
      context,
      {
        width,
        height,
        camera,
        entities,
        selectedSlotIndex: null,
        hoveredSlotIndex: null,
        towerLight: null,
        swap: null,
        motion: null,
        nowMs: Date.now(),
      },
      {
        cache: sharedImages,
        onImageReady: redraw,
      },
    )
  }, [camera, entities, height, imageVersion, redraw, width])

  return (
    <div aria-hidden="true" className="absolute inset-0 isolate">
      {isAnimated ? <StationSpaceLayer width={width} height={height} /> : null}
      <canvas ref={canvasRef} className="absolute inset-0 block h-full w-full" />
      {isAnimated ? (
        <StationFxLayer
          width={width}
          height={height}
          frame={{
            camera,
            entities,
            moments: [],
            isHelpReady: false,
            hoveredSlotIndex: null,
            selectedSlotIndex: null,
          }}
          traffic={traffic}
        />
      ) : null}
    </div>
  )
}
