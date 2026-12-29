import { useCallback, useLayoutEffect, useMemo, useRef } from 'react'
import { useAnimationLoop } from '../../components/canvas/useAnimationLoop'
import type { MapShip, MapSnapshot } from '../../types/app'
import type { CameraState } from './render/mapCanvas'
import { drawShips, indexShipPlaces, placeShips } from './render/otherShips'

/** A ship crosses a few pixels a second at the usual zoom. */
const SHIPS_MAX_FPS = 10

type MapShipsCanvasProps = {
  width: number
  height: number
  camera: CameraState
  ships: readonly MapShip[]
  mapSnapshot: MapSnapshot
}

/**
 * The other players' ships, between the sky and the entities. They have a canvas and a clock of
 * their own, so hundreds of them move without a render of the page or a redraw of the main canvas.
 */
export function MapShipsCanvas({
  width,
  height,
  camera: { scale, offsetX, offsetY },
  ships,
  mapSnapshot,
}: MapShipsCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const contextRef = useRef<CanvasRenderingContext2D | null>(null)
  useLayoutEffect(() => {
    contextRef.current = canvasRef.current?.getContext('2d') ?? null
  }, [])
  const places = useMemo(() => indexShipPlaces(mapSnapshot), [mapSnapshot])

  const draw = useCallback(() => {
    const canvas = canvasRef.current
    const context = contextRef.current
    if (!canvas || !context) {
      return
    }
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
    }
    context.clearRect(0, 0, width, height)
    const camera = { scale, offsetX, offsetY }
    drawShips(context, camera, { width, height }, placeShips(ships, places, Date.now()))
  }, [height, offsetX, offsetY, places, scale, ships, width])

  // At once when the view changes, so the ships do not trail the entities while the player pans.
  useLayoutEffect(draw, [draw])

  // The loop's own clock stops under `prefers-reduced-motion`. Where the ships are is information,
  // like the player's own, so they keep to the time of day.
  useAnimationLoop(draw, { maxFps: SHIPS_MAX_FPS })

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 -z-10 block h-full w-full"
    />
  )
}
