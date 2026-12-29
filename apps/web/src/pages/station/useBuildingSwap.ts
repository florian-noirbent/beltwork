import { useEffect, useEffectEvent, useState } from 'react'
import type { StationSlotEntity } from './panels/types'

export type ScenePoint = { x: number; y: number }

/** Where a building will stand once the API answers. */
export type PendingMove = { buildingId: string; slotIndex: number }

type HeldBuilding = {
  buildingId: string
  /** The pointer that drags it, in scene pixels. `null` for one picked with a tap or the list. */
  at: ScenePoint | null
}

type BuildingSwapOptions = {
  entities: readonly StationSlotEntity[]
  moveBuilding: (buildingId: string, slotIndex: number) => Promise<void>
  /** Escape was pressed, so a drag that goes on must not move the building any more. */
  onEscape: () => void
}

/**
 * The swap mode of the station: a building is dragged to its new slot, or picked and then placed by
 * two taps or two choices in the slot list, for the keyboard. What stands in that slot takes the
 * old one. Escape puts a picked building back, then leaves the mode.
 */
export function useBuildingSwap({ entities, moveBuilding, onEscape }: BuildingSwapOptions) {
  const [isOn, setIsOn] = useState(false)
  const [held, setHeld] = useState<HeldBuilding | null>(null)

  const heldEntity =
    entities.find(
      (entity) => entity.kind === 'building_slot' && entity.building.id === held?.buildingId,
    ) ?? null

  const handleEscape = useEffectEvent(onEscape)
  useEffect(() => {
    if (!isOn) {
      return
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') {
        return
      }
      if (held === null) {
        setIsOn(false)
      }
      setHeld(null)
      handleEscape()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOn, held])

  function buildingIdAt(slotIndex: number | null): string | null {
    const entity = entities.find((candidate) => candidate.slot.slotIndex === slotIndex)
    return entity?.kind === 'building_slot' ? entity.building.id : null
  }

  function place(buildingId: string, slotIndex: number | null) {
    setHeld(null)
    if (slotIndex !== null && buildingIdAt(slotIndex) !== buildingId) {
      void moveBuilding(buildingId, slotIndex)
    }
  }

  return {
    isOn,
    toggle: () => {
      setHeld(null)
      setIsOn((wasOn) => !wasOn)
    },
    buildingIdAt,
    heldEntity,
    heldAt: heldEntity === null ? null : (held?.at ?? null),
    drag: (buildingId: string, at: ScenePoint) => setHeld({ buildingId, at }),
    release: () => setHeld(null),
    /** Off every slot, the building goes back. */
    place,
    /** Picks the building of the slot, or places the one that is held. */
    choose: (slotIndex: number | null) => {
      if (heldEntity?.kind === 'building_slot') {
        place(heldEntity.building.id, slotIndex)
        return
      }
      const buildingId = buildingIdAt(slotIndex)
      if (buildingId !== null) {
        setHeld({ buildingId, at: null })
      }
    },
  }
}

/** The buildings as the API will answer them: the one in the slot takes the old slot. */
export function withPendingMove<Building extends { id: string; slotIndex: number }>(
  buildings: readonly Building[],
  move: PendingMove | null,
): readonly Building[] {
  const moved = buildings.find((building) => building.id === move?.buildingId)
  if (move === null || moved === undefined) {
    return buildings
  }
  return buildings.map((building) => {
    if (building === moved) {
      return { ...building, slotIndex: move.slotIndex }
    }
    return building.slotIndex === move.slotIndex
      ? { ...building, slotIndex: moved.slotIndex }
      : building
  })
}
