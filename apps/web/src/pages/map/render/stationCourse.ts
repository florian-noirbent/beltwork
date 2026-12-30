import type { MapCoordinates, MapStation } from '../../../types/app'
import type { CameraState } from './mapCanvas'

const COURSE_COLOR = '#38bdf8'
/** The amber of a station that lacks something. */
const WAITING_COLOR = '#fcd34d'
const LINE_ALPHA = 0.7
/** Between the edge of the parking spot and its label. */
const LABEL_GAP_PX = 6

/** In map units per hour, 0 while it stands still. */
export function stationVelocity({
  x,
  y,
  course,
  arrivesAtMs,
}: Pick<MapStation, 'x' | 'y' | 'course' | 'arrivesAtMs'>): MapCoordinates {
  if (course === null || arrivesAtMs === null) {
    return { x: 0, y: 0 }
  }
  const way = { x: course.to.x - x, y: course.to.y - y }
  const length = Math.hypot(way.x, way.y)
  return length === 0
    ? { x: 0, y: 0 }
    : {
        x: (way.x / length) * course.speedUnitsPerHour,
        y: (way.y / length) * course.speedUnitsPerHour,
      }
}

/** The way that is left and the parking spot at its end, as large as the station, with its label. */
export function drawStationCourse(
  context: CanvasRenderingContext2D,
  camera: CameraState,
  {
    from,
    to,
    iconSize,
    label,
    isWaiting,
  }: {
    from: MapCoordinates
    to: MapCoordinates
    /** Of the station, in screen pixels. */
    iconSize: number
    label: string
    isWaiting: boolean
  },
): void {
  const toScreen = (point: MapCoordinates) => ({
    x: point.x * camera.scale + camera.offsetX,
    y: point.y * camera.scale + camera.offsetY,
  })
  const start = toScreen(from)
  const end = toScreen(to)
  const radius = iconSize / 2
  const length = Math.hypot(end.x - start.x, end.y - start.y)

  context.save()
  context.strokeStyle = isWaiting ? WAITING_COLOR : COURSE_COLOR
  context.fillStyle = context.strokeStyle
  context.globalAlpha = LINE_ALPHA
  context.lineWidth = 2
  if (length > radius) {
    context.setLineDash([2, 6])
    context.lineCap = 'round'
    context.beginPath()
    context.moveTo(start.x, start.y)
    context.lineTo(
      end.x - ((end.x - start.x) / length) * radius,
      end.y - ((end.y - start.y) / length) * radius,
    )
    context.stroke()
  }
  context.setLineDash([5, 4])
  context.beginPath()
  context.arc(end.x, end.y, radius, 0, Math.PI * 2)
  context.stroke()
  context.globalAlpha = 1
  context.font = '600 12px system-ui, sans-serif'
  context.textAlign = 'center'
  // On the side away from the station, clear of the arrow of a short course.
  const isAbove = end.y < start.y
  context.textBaseline = isAbove ? 'bottom' : 'top'
  context.fillText(label, end.x, end.y + (radius + LABEL_GAP_PX) * (isAbove ? -1 : 1))
  context.restore()
}
