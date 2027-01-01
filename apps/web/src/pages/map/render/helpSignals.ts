import type { MapStation } from '../../../types/app'
import type { CameraState } from './mapCanvas'

/** Below the three flashes a second that can harm (WCAG 2.3.1), and the pace of the control tower. */
const BLINK_MS = 1200

/** Between a station's icon and the ring around it. */
const RING_GAP_PX = 3

/** Lit while the clock stands at 0, under reduced motion. */
export function isHelpSignalLit(timeMs: number): boolean {
  return (timeMs / BLINK_MS) % 1 < 0.5
}

/** A green light over every station whose player waits for a help crate. */
export function drawHelpSignals(
  context: CanvasRenderingContext2D,
  camera: CameraState,
  stations: readonly MapStation[],
  iconSizeOf: (station: MapStation) => number,
  timeMs: number,
): void {
  if (!isHelpSignalLit(timeMs)) {
    return
  }
  context.save()
  context.strokeStyle = 'rgba(84, 227, 154, 0.95)'
  context.lineWidth = 2
  for (const station of stations) {
    const x = station.x * camera.scale + camera.offsetX
    const y = station.y * camera.scale + camera.offsetY
    const radius = iconSizeOf(station) / 2 + RING_GAP_PX
    const glow = context.createRadialGradient(x, y, 0, x, y, radius * 1.7)
    glow.addColorStop(0, 'rgba(84, 227, 154, 0.6)')
    glow.addColorStop(0.6, 'rgba(84, 227, 154, 0.28)')
    glow.addColorStop(1, 'rgba(84, 227, 154, 0)')
    context.fillStyle = glow
    context.beginPath()
    context.arc(x, y, radius * 1.7, 0, Math.PI * 2)
    context.fill()
    context.beginPath()
    context.arc(x, y, radius, 0, Math.PI * 2)
    context.stroke()
  }
  context.restore()
}
