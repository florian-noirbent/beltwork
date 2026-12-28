import { useEffect, useRef, useState } from 'react'
import { AnimatedLayer } from '../../components/canvas/AnimatedLayer'
import { useIsOnScreen } from '../../hooks/useIsOnScreen'
import { MapAmbientCanvas } from '../map/MapAmbientCanvas'
import { drawCraftOnRoute } from '../map/render/mapCanvas'
import { beltBodies, beltRoutes, craftPosition, HOME, type BeltBody } from './showcaseBelt'

const bodySizeClassName: Record<BeltBody['size'], string> = {
  small: 'w-9 sm:w-14',
  medium: 'w-12 sm:w-18',
  large: 'w-18 sm:w-28',
}

/** Against the height of the view. */
const SCAN_RANGE_SHARE = 0.4

/** The map of the game in small: hubs, stations, asteroids and the craft that fly between them. */
export function BeltShowcase() {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const isOnScreen = useIsOnScreen(containerRef)
  const [size, setSize] = useState<{ width: number; height: number } | null>(null)

  useEffect(() => {
    const container = containerRef.current
    if (!container) {
      return
    }
    const measure = () => {
      const { width, height } = container.getBoundingClientRect()
      setSize({ width: Math.round(width), height: Math.round(height) })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(container)
    return () => observer.disconnect()
  }, [])

  return (
    <div
      ref={containerRef}
      role="img"
      aria-label="A map of the belt: your station, two trading hubs, other stations and asteroids, with rigs and freighters flying between them."
      className="relative isolate mt-10 h-[30rem] overflow-hidden md:h-[36rem]"
    >
      {size && isOnScreen ? (
        <MapAmbientCanvas
          frame={{
            ...size,
            camera: { scale: 1, offsetX: 0, offsetY: 0 },
            scanArea: {
              x: HOME.x * size.width,
              y: HOME.y * size.height,
              rangeUnits: size.height * SCAN_RANGE_SHARE,
            },
            focus: [],
          }}
        />
      ) : null}
      {size && isOnScreen ? (
        <AnimatedLayer
          {...size}
          draw={(context, timeMs) => {
            const toView = (point: { x: number; y: number }) => ({
              x: point.x * size.width,
              y: point.y * size.height,
            })
            for (const route of beltRoutes) {
              drawCraftOnRoute(
                context,
                toView(route.from),
                toView(route.to),
                toView(craftPosition(route, timeMs)),
                route.colors,
              )
            }
          }}
        />
      ) : null}
      {beltBodies.map((body) => (
        <div
          key={body.id}
          style={{ left: `${body.x * 100}%`, top: `${body.y * 100}%` }}
          className={`absolute -translate-x-1/2 -translate-y-1/2 ${bodySizeClassName[body.size]}`}
        >
          <img src={body.iconPath} alt="" loading="lazy" className="block w-full" />
          {body.label ? (
            <span className="absolute top-full left-1/2 -translate-x-1/2 rounded-full bg-slate-950/80 px-2.5 py-0.5 text-sm whitespace-nowrap text-slate-100">
              {body.label}
            </span>
          ) : null}
        </div>
      ))}
    </div>
  )
}
