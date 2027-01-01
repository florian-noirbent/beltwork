import { RING_HEIGHT, stationPoint } from '../slotLayout'
import { controlTower } from '../stationArt'
import { spriteRect } from './spriteRect'

/** Of its image, which may still load when the player taps the tower. */
const TOWER_IMAGE = { naturalWidth: 447, naturalHeight: 929 }

/** A finger needs this much, however small the tower is drawn. */
const MIN_TARGET_PX = 40

/** Whether a point of the scene is on the control tower. `scale` is the camera's. */
export function isOnControlTower(sceneX: number, sceneY: number, scale: number): boolean {
  const { x, y } = controlTower.position
  const rect = spriteRect(controlTower, stationPoint(x, y, RING_HEIGHT), TOWER_IMAGE, {
    scale: 1,
    offsetX: 0,
    offsetY: 0,
  })
  const halfWidth = Math.max(rect.width, MIN_TARGET_PX / scale) / 2
  return (
    Math.abs(sceneX - (rect.x + rect.width / 2)) <= halfWidth &&
    sceneY >= rect.y &&
    sceneY <= rect.y + rect.height
  )
}
