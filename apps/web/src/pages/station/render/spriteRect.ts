import { STATION_UNIT_PX } from '../slotLayout'
import type { StationSprite } from '../stationArt'
import type { StationCameraState } from './stationScene'

/** In canvas pixels, so that the sprite's anchor stands on a point of the scene. */
export function spriteRect(
  sprite: StationSprite,
  ground: { x: number; y: number },
  image: { naturalWidth: number; naturalHeight: number },
  camera: StationCameraState,
): { x: number; y: number; width: number; height: number } {
  const width = sprite.widthUnits * STATION_UNIT_PX * camera.scale
  const height = (width * image.naturalHeight) / image.naturalWidth
  return {
    x: ground.x * camera.scale + camera.offsetX - sprite.anchor.x * width,
    y: ground.y * camera.scale + camera.offsetY - sprite.anchor.y * height,
    width,
    height,
  }
}
