import type { MapStation } from '../../../types/app'
import { helpPulse } from '../../render/helpPulse'
import type { CameraState } from './mapCanvas'

/** Between a station's icon and the ring around it. */
const RING_GAP_PX = 3

/**
 * The stations to light: those of other players whose rank is not above the player's, since the
 * crates grow with the rank. The panel of any station that waits still offers to send its crate.
 */
export function stationsCallingForHelp(
  stations: readonly MapStation[],
  own: { id: string; tier: number } | null,
): MapStation[] {
  return own === null
    ? []
    : stations.filter(
        ({ id, tier, helpRequest }) => helpRequest !== null && id !== own.id && tier <= own.tier,
      )
}

/** A green light over each of the stations. */
export function drawHelpSignals(
  context: CanvasRenderingContext2D,
  camera: CameraState,
  stations: readonly MapStation[],
  iconSizeOf: (station: MapStation) => number,
  timeMs: number,
): void {
  context.save()
  context.globalAlpha = helpPulse(timeMs)
  context.strokeStyle = 'rgba(84, 227, 154, 0.45)'
  context.lineWidth = 1.5
  for (const station of stations) {
    const x = station.x * camera.scale + camera.offsetX
    const y = station.y * camera.scale + camera.offsetY
    const radius = iconSizeOf(station) / 2 + RING_GAP_PX
    const glow = context.createRadialGradient(x, y, 0, x, y, radius * 1.7)
    glow.addColorStop(0, 'rgba(84, 227, 154, 0.25)')
    glow.addColorStop(0.6, 'rgba(84, 227, 154, 0.12)')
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
