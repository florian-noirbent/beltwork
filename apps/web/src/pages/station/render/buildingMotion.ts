import type { StationSlotEntity } from '../panels/types'

/**
 * How the buildings move on the scene for a moment: a new one drops in, an upgraded one hops, a
 * moved one glides to its pad, and the one under the pointer rises. Times are of `performance.now()`.
 */

/** In scene pixels. */
export type BuildingOffset = { x: number; y: number; alpha: number }

type Motion =
  | { kind: 'drop' | 'hop'; startedAtMs: number }
  | { kind: 'glide'; startedAtMs: number; x: number; y: number }

type Point = { x: number; y: number }

/** How far a building under the pointer rises, in scene pixels. */
const HOVER_LIFT_PX = 6
/** After this time about two thirds of a lift are done. */
const LIFT_EASE_MS = 45

const DROP_HEIGHT_PX = 130
const DURATION_MS: Record<Motion['kind'], number> = { drop: 560, hop: 420, glide: 300 }

/** Share of a drop after which the building touches its pad. */
const TOUCHDOWN = 0.6

/** When a dropping building touches its pad. */
export const TOUCHDOWN_MS = DURATION_MS.drop * TOUCHDOWN

const AT_REST: BuildingOffset = { x: 0, y: 0, alpha: 1 }

function offsetAt(motion: Motion, nowMs: number): BuildingOffset {
  const share = Math.max(0, (nowMs - motion.startedAtMs) / DURATION_MS[motion.kind])
  if (share >= 1) {
    return AT_REST
  }
  if (motion.kind === 'glide') {
    const left = (1 - share) ** 3
    return { x: motion.x * left, y: motion.y * left, alpha: 1 }
  }
  if (motion.kind === 'hop') {
    return { x: 0, y: -16 * Math.sin(share * Math.PI), alpha: 1 }
  }
  const fall = share / TOUCHDOWN
  return {
    x: 0,
    y:
      fall < 1
        ? -DROP_HEIGHT_PX * (1 - fall ** 2)
        : -9 * Math.sin(((share - TOUCHDOWN) / (1 - TOUCHDOWN)) * Math.PI),
    alpha: Math.min(1, fall * 2.5),
  }
}

export type BuildingMotion = {
  start: (buildingId: string, kind: 'drop' | 'hop') => void
  /**
   * Compares where the buildings stand with the call before. One that stands elsewhere glides there;
   * `held` is the one that the player drags, which is where the pointer is.
   */
  place: (
    entities: readonly StationSlotEntity[],
    held: { entity: StationSlotEntity | null; at: Point | null },
  ) => void
  /** Moves every lift on by the time since the last call. */
  advance: (raisedSlotIndex: number | null, nowMs: number) => void
  offsetOf: (entity: StationSlotEntity) => BuildingOffset
  isMoving: () => boolean
}

/** `isStill` is asked for every new motion, so that nothing moves with reduced motion. */
export function createBuildingMotion(isStill: () => boolean): BuildingMotion {
  const motions = new Map<string, Motion>()
  const places = new Map<string, Point>()
  /** From 0 to 1, by slot. */
  const lifts = new Map<number, number>()
  let raisedIndex: number | null = null
  let nowMs = 0

  function begin(buildingId: string, motion: Motion) {
    if (!isStill()) {
      motions.set(buildingId, motion)
    }
  }

  const isLifting = () =>
    [...lifts].some(([slotIndex, lift]) => lift !== (slotIndex === raisedIndex ? 1 : 0))

  return {
    start: (buildingId, kind) => begin(buildingId, { kind, startedAtMs: performance.now() }),

    place: (entities, held) => {
      for (const entity of entities) {
        if (entity.kind !== 'building_slot') {
          continue
        }
        const { id } = entity.building
        const before = places.get(id)
        const isHeld = entity === held.entity && held.at !== null
        const { x, y } = isHeld && held.at !== null ? held.at : entity.slot
        places.set(id, { x, y })
        if (before !== undefined && !isHeld && (before.x !== x || before.y !== y)) {
          const startedAtMs = performance.now()
          begin(id, { kind: 'glide', startedAtMs, x: before.x - x, y: before.y - y })
        }
      }
    },

    advance: (raisedSlotIndex, atMs) => {
      // Between two lifts no time counts, so that each starts from rest.
      const elapsedMs = isLifting() ? Math.min(50, atMs - nowMs) : 0
      const step = isStill() ? 1 : 1 - Math.exp(-elapsedMs / LIFT_EASE_MS)
      nowMs = atMs
      raisedIndex = raisedSlotIndex
      if (raisedSlotIndex !== null && !lifts.has(raisedSlotIndex)) {
        lifts.set(raisedSlotIndex, 0)
      }
      for (const [slotIndex, lift] of lifts) {
        const target = slotIndex === raisedSlotIndex ? 1 : 0
        const next = lift + (target - lift) * step
        const isDone = Math.abs(target - next) < 0.02
        if (isDone && target === 0) {
          lifts.delete(slotIndex)
        } else {
          lifts.set(slotIndex, isDone ? target : next)
        }
      }
      for (const [buildingId, motion] of motions) {
        if (nowMs - motion.startedAtMs >= DURATION_MS[motion.kind]) {
          motions.delete(buildingId)
        }
      }
    },

    offsetOf: (entity) => {
      const motion = entity.kind === 'building_slot' ? motions.get(entity.building.id) : undefined
      const offset = motion === undefined ? AT_REST : offsetAt(motion, nowMs)
      const lift = (lifts.get(entity.slot.slotIndex) ?? 0) * HOVER_LIFT_PX
      return { ...offset, y: offset.y - lift }
    },

    isMoving: () => motions.size > 0 || isLifting(),
  }
}
